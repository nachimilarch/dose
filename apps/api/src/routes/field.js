import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole, requireWritableSubscription, teamUserIds } from '../middleware/auth.js';
import { requireAddon } from '../middleware/addons.js';
import { notify } from '../notify/notify.js';
import { geofenceRadius, haversineMetres } from '../lib/geo.js';
import { callableDoctors } from '../lib/access.js';
import { giveItems } from './items.js';
import { gradeFor, limitProblem, needsBill } from '../lib/expensePolicy.js';

// Field-force endpoints: visits (DCR), attendance + GPS, targets, expenses, leaves, holidays.
// Everything runs on req.db, the signed-in company's own database.
const router = Router();
router.use(requireAuth, requireWritableSubscription);

const TZ = 'Asia/Kolkata'; // India-only product
const todayIST = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ });
const nowTimeIST = () => new Date().toLocaleTimeString('en-GB', { timeZone: TZ, hour12: false });

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => !Number.isNaN(Date.parse(s)), 'Invalid date');
const monthStr = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Month must be YYYY-MM');
const lat = z.number().min(-90).max(90);
const lng = z.number().min(-180).max(180);
const bad = (res, parsed) => res.status(400).json({ error: parsed.error.issues[0].message });

/** null = unrestricted (admin); otherwise the user ids this person may see: themselves + their team. */
async function visibleIds(req) {
  if (req.user.role === 'admin') return null;
  return [req.user.id, ...(await teamUserIds(req.db, req.user.id))];
}
/** True when `ownerId` is in the signed-in user's team (never themselves), or the user is admin. */
async function canDecideFor(req, ownerId) {
  if (ownerId === req.user.id) return false;
  if (req.user.role === 'admin') return true;
  return (await teamUserIds(req.db, req.user.id)).includes(ownerId);
}
/** Resolves the optional ?userId= filter against what the caller may see. Returns {ids} or {error}. */
async function scope(req) {
  const vis = await visibleIds(req);
  const asked = req.query.userId ? Number(req.query.userId) : null;
  if (asked) {
    if (vis && !vis.includes(asked)) return { error: 'Not allowed to view that user' };
    return { ids: [asked] };
  }
  // Without a filter, regular reps see only their own rows; managers/admin see their whole scope.
  if (req.user.role === 'L1') return { ids: [req.user.id] };
  return { ids: vis }; // null for admin = all
}
const inClause = (ids, col) => (ids ? { sql: ` AND ${col} IN (?)`, args: [ids] } : { sql: '', args: [] });
const range = (q, col) => {
  let sql = '';
  const args = [];
  if (q.from && dateStr.safeParse(q.from).success) { sql += ` AND ${col} >= ?`; args.push(q.from); }
  if (q.to && dateStr.safeParse(q.to).success) { sql += ` AND ${col} <= ?`; args.push(q.to); }
  return { sql, args };
};

// ---------- holidays ----------
router.get('/holidays', async (req, res) => {
  const [rows] = await req.db.query('SELECT id, holiday_date, title FROM holidays ORDER BY holiday_date');
  res.json(rows);
});
router.post('/holidays', requireRole('admin'), async (req, res) => {
  const p = z.object({ date: dateStr, title: z.string().trim().min(2).max(100) }).safeParse(req.body);
  if (!p.success) return bad(res, p);
  await req.db.query('INSERT INTO holidays (holiday_date, title) VALUES (?,?) ON DUPLICATE KEY UPDATE title = VALUES(title)', [p.data.date, p.data.title]);
  res.status(201).json({ ok: true });
});
router.delete('/holidays/:id', requireRole('admin'), async (req, res) => {
  await req.db.query('DELETE FROM holidays WHERE id = ?', [Number(req.params.id)]);
  res.json({ ok: true });
});

// ---------- attendance ----------
// Visit work types (DCR rows) — unchanged.
const WORK_TYPES = ['Field Work', 'Joint Work', 'Office', 'Meeting', 'Training', 'Other'];
// Clock-in work types, the same six as Cipher2.0's "What's today's work type?" dialog.
export const FIELD_DAY = ['Doctor Calls', 'POB Visits', 'Payments Collection'];
export const NON_FIELD_DAY = ['Meeting Day', 'Doctor Conference Day', 'Camp Setup'];
const clockInSchema = z.object({ lat: lat.optional(), lng: lng.optional(), workType: z.enum([...FIELD_DAY, ...NON_FIELD_DAY]).default('Doctor Calls') });

function haversineKm(a, b) {
  const R = 6371, rad = (x) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
/** Distance = path through the day's GPS pings (jitter under 20 m is ignored). */
export async function travelledKm(db, attendanceId) {
  const [pings] = await db.query('SELECT latitude, longitude FROM location_pings WHERE attendance_id = ? ORDER BY recorded_at', [attendanceId]);
  let km = 0;
  for (let i = 1; i < pings.length; i++) {
    const seg = haversineKm({ lat: +pings[i - 1].latitude, lng: +pings[i - 1].longitude }, { lat: +pings[i].latitude, lng: +pings[i].longitude });
    if (seg >= 0.02) km += seg;
  }
  return Math.round(km * 100) / 100;
}
/**
 * Cipher2.0 clocks people out automatically at 11 PM. Anyone still clocked in from an earlier day,
 * or today after 11 PM (India time), is closed at 23:00 of that day. Runs whenever attendance is read.
 */
export async function autoClockOut(db, userId = null) {
  const late = nowTimeIST() >= '23:00:00';
  const [open] = await db.query(
    `SELECT id, work_date FROM attendance WHERE clock_in_at IS NOT NULL AND clock_out_at IS NULL
        AND (work_date < ? ${late ? 'OR work_date = ?' : ''}) ${userId ? 'AND user_id = ?' : ''}`,
    [todayIST(), ...(late ? [todayIST()] : []), ...(userId ? [userId] : [])]
  );
  for (const a of open) {
    const day = a.work_date instanceof Date ? a.work_date.toLocaleDateString('en-CA', { timeZone: TZ }) : String(a.work_date).slice(0, 10);
    await db.query("UPDATE attendance SET clock_out_at = ?, total_distance_km = ?, auto_clocked_out = 1 WHERE id = ? AND clock_out_at IS NULL", [`${day} 23:00:00`, await travelledKm(db, a.id), a.id]);
  }
  return open.length;
}

router.get('/attendance/today', async (req, res) => {
  await autoClockOut(req.db, req.user.id);
  const [[row]] = await req.db.query('SELECT * FROM attendance WHERE user_id = ? AND work_date = ?', [req.user.id, todayIST()]);
  res.json(row ? { ...row, field_day: FIELD_DAY.includes(row.work_type) } : null);
});

router.get('/attendance/work-types', (req, res) => res.json({ field: FIELD_DAY, nonField: NON_FIELD_DAY }));

router.post('/attendance/clock-in', async (req, res) => {
  const p = clockInSchema.safeParse(req.body ?? {});
  if (!p.success) return bad(res, p);
  const d = p.data;
  await autoClockOut(req.db, req.user.id);
  if (nowTimeIST() >= '23:00:00') return res.status(409).json({ error: 'Clock-in closes at 11 PM. Clock in tomorrow.' });
  const [r] = await req.db.query(
    `INSERT IGNORE INTO attendance (user_id, work_date, work_type, clock_in_at, clock_in_lat, clock_in_lng, status)
     VALUES (?, ?, ?, NOW(), ?, ?, 'Present')`,
    [req.user.id, todayIST(), d.workType, d.lat ?? null, d.lng ?? null]
  );
  if (!r.affectedRows) return res.status(409).json({ error: 'Already clocked in today' });
  res.status(201).json({ id: r.insertId });
});

router.post('/attendance/clock-out', async (req, res) => {
  const p = z.object({ lat: lat.optional(), lng: lng.optional() }).safeParse(req.body ?? {});
  if (!p.success) return bad(res, p);
  const [[att]] = await req.db.query('SELECT * FROM attendance WHERE user_id = ? AND work_date = ?', [req.user.id, todayIST()]);
  if (!att) return res.status(409).json({ error: 'You have not clocked in today' });
  if (att.clock_out_at) return res.status(409).json({ error: 'Already clocked out' });
  const km = await travelledKm(req.db, att.id);
  await req.db.query(
    'UPDATE attendance SET clock_out_at = NOW(), clock_out_lat = ?, clock_out_lng = ?, total_distance_km = ? WHERE id = ?',
    [p.data.lat ?? null, p.data.lng ?? null, km, att.id]
  );
  res.json({ totalDistanceKm: km });
});

// Batched so the app can upload a backlog after being offline.
router.post('/attendance/pings', async (req, res) => {
  const p = z.object({
    pings: z.array(z.object({
      lat, lng,
      accuracy: z.number().min(0).max(100000).optional(),
      battery: z.number().int().min(0).max(100).optional(),
      recordedAt: z.string().datetime().optional(),
    })).min(1).max(200),
  }).safeParse(req.body);
  if (!p.success) return bad(res, p);
  const [[att]] = await req.db.query('SELECT id, clock_out_at FROM attendance WHERE user_id = ? AND work_date = ?', [req.user.id, todayIST()]);
  // Location is collected only for a working day: points from someone who has not clocked in today are not stored
  // (the privacy notice says tracking runs from clock-in to clock-out). A backlog sent after clock-out is still kept.
  if (!att) return res.status(201).json({ saved: 0 });
  const attId = att.clock_out_at ? null : att.id;
  const rows = p.data.pings.map((x) => [
    req.user.id, attId, x.lat, x.lng, x.accuracy ?? null, x.battery ?? null,
    x.recordedAt ? new Date(x.recordedAt) : new Date(),
  ]);
  await req.db.query('INSERT INTO location_pings (user_id, attendance_id, latitude, longitude, accuracy_m, battery_pct, recorded_at) VALUES ?', [rows]);
  res.status(201).json({ saved: rows.length });
});

router.get('/attendance', async (req, res) => {
  await autoClockOut(req.db);
  const s = await scope(req);
  if (s.error) return res.status(403).json({ error: s.error });
  const a = inClause(s.ids, 'a.user_id'), r = range(req.query, 'a.work_date');
  const [rows] = await req.db.query(
    `SELECT a.*, u.full_name FROM attendance a JOIN users u ON u.id = a.user_id WHERE 1=1${a.sql}${r.sql}
      ORDER BY a.work_date DESC, u.full_name LIMIT 500`,
    [...a.args, ...r.args]
  );
  res.json(rows);
});

// ---------- visits (DCR) ----------
// A doctor call is reported at the end of the Cipher2.0 flow (plan -> detail -> geofence -> report).
// The server repeats the geofence check: the rep must be within the company's radius of the clinic pin.
const visitSchema = z.object({
  doctorId: z.number().int().positive(),
  visitDate: dateStr.optional(),
  visitTime: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/).optional(),
  workType: z.enum(WORK_TYPES).default('Field Work'),
  jointWorkUserId: z.number().int().positive().optional(),
  outcome: z.string().trim().max(255).optional(),
  lat: lat,
  lng: lng,
  accuracy: z.number().min(0).max(100000).optional(),
  productIds: z.array(z.number().int().positive()).max(50).default([]),
  // The products the rep ticked for this doctor (productIds is what was actually shown). Remembered per doctor and
  // ticked again on the next call. Older apps do not send it: then what was shown is remembered.
  detailPick: z.array(z.number().int().positive()).max(50).optional(),
  clientRef: z.string().trim().min(8).max(40).optional(),
  // Samples, gifts and literature handed over in this call; taken out of the rep's stock.
  items: z.array(z.object({ itemId: z.number().int().positive(), qty: z.number().int().min(1).max(10000) })).max(30).default([]),
});

/** Replace the products remembered for a doctor (see db/tenant/021_doctor_detail_picks.sql). */
export async function rememberDetailPick(conn, doctorId, productIds, userId) {
  await conn.query('DELETE FROM doctor_detail_picks WHERE doctor_id = ?', [doctorId]);
  await conn.query('INSERT INTO doctor_detail_picks (doctor_id, product_id, position, updated_by) VALUES ?', [productIds.map((pid, i) => [doctorId, pid, i, userId])]);
}

router.post('/visits', async (req, res) => {
  const p = visitSchema.safeParse(req.body);
  if (!p.success) {
    const missingGps = p.error.issues.some((i) => i.path[0] === 'lat' || i.path[0] === 'lng');
    return missingGps ? res.status(400).json({ code: 'LOCATION_REQUIRED', error: 'Your current location is needed to report a visit' }) : bad(res, p);
  }
  const d = p.data;
  const today = todayIST();
  const date = d.visitDate ?? today;
  if (date > today) return res.status(400).json({ error: 'Visit date cannot be in the future' });

  // A retried upload (same clientRef) answers with the original row, never a duplicate.
  if (d.clientRef) {
    const [[prev]] = await req.db.query('SELECT id FROM dcr_visits WHERE user_id = ? AND client_ref = ?', [req.user.id, d.clientRef]);
    if (prev) return res.status(200).json({ id: prev.id, duplicate: true });
  }

  // The doctor must be on the caller's own list; managers may also call on their team's doctors
  // (Cipher2.0 joint working: reported under the manager's own name); admins on any doctor.
  const callable = await callableDoctors(req, req.user.id, [d.doctorId]);
  if (!callable.has(d.doctorId)) {
    const [[exists]] = await req.db.query('SELECT 1 AS ok FROM doctors WHERE id = ? AND is_active = 1', [d.doctorId]);
    return exists ? res.status(403).json({ error: 'That doctor is not assigned to you' }) : res.status(404).json({ error: 'Doctor not found' });
  }
  const teamRep = callable.get(d.doctorId); // set when a manager calls on a rep's doctor
  if (teamRep) { d.workType = 'Joint Work'; d.jointWorkUserId ??= teamRep; }
  const [[doc]] = await req.db.query('SELECT id, latitude, longitude FROM doctors WHERE id = ?', [d.doctorId]);

  // Geofence: the clinic must be pinned (first visit pins it), and the rep must be inside the radius.
  if (doc.latitude == null || doc.longitude == null) {
    return res.status(409).json({ code: 'LOCATION_NOT_SET', error: "Set the doctor's clinic location before reporting" });
  }
  const radiusM = await geofenceRadius(req.db);
  const distanceM = Math.round(haversineMetres(d.lat, d.lng, Number(doc.latitude), Number(doc.longitude)));
  if (distanceM > radiusM) {
    return res.status(422).json({ code: 'OUT_OF_RANGE', distanceM, radiusM, error: `You are ${distanceM} m from the clinic. Move within ${radiusM} m to report.` });
  }

  const [[already]] = await req.db.query('SELECT id FROM dcr_visits WHERE user_id = ? AND doctor_id = ? AND visit_date = ?', [req.user.id, d.doctorId, date]);
  if (already) return res.status(409).json({ code: 'ALREADY_REPORTED', id: already.id, error: 'This doctor is already reported for that day' });

  if (d.jointWorkUserId) {
    const [[j]] = await req.db.query("SELECT 1 AS ok FROM users WHERE id = ? AND status = 'active'", [d.jointWorkUserId]);
    if (!j) return res.status(400).json({ error: 'Joint-work user not found' });
  }
  const productIds = [...new Set(d.productIds)];
  const pick = [...new Set(d.detailPick ?? productIds)];
  const allIds = [...new Set([...productIds, ...pick])];
  if (allIds.length) {
    const [found] = await req.db.query('SELECT id FROM products WHERE id IN (?)', [allIds]);
    if (found.length !== allIds.length) return res.status(400).json({ error: 'Unknown product in the detailing list' });
  }
  const [[plan]] = await req.db.query('SELECT id FROM call_plans WHERE user_id = ? AND doctor_id = ? AND plan_date = ?', [req.user.id, d.doctorId, date]);

  const conn = await req.db.getConnection();
  let id, warnings = [];
  try {
    await conn.beginTransaction();
    const [r] = await conn.query(
      `INSERT INTO dcr_visits (user_id, doctor_id, plan_id, visit_date, visit_time, work_type, joint_work_user_id, outcome, client_ref, latitude, longitude, distance_m, accuracy_m)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [req.user.id, d.doctorId, plan?.id ?? null, date, d.visitTime ?? nowTimeIST(), d.workType, d.jointWorkUserId ?? null, d.outcome ?? null, d.clientRef ?? null,
        d.lat, d.lng, distanceM, d.accuracy == null ? null : Math.round(d.accuracy)]
    );
    id = r.insertId;
    if (productIds.length) await conn.query('INSERT INTO dcr_visit_products (visit_id, product_id, position) VALUES ?', [productIds.map((pid, i) => [id, pid, i])]);
    // Remember this doctor's products for the next call. An empty pick (nothing to detail) keeps the last one.
    if (pick.length) await rememberDetailPick(conn, d.doctorId, pick, req.user.id);
    warnings = await giveItems(conn, req.user.id, id, d.items, { doctorId: d.doctorId, date });
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    if (e.code === 'ER_DUP_ENTRY') {
      const [[prev]] = await req.db.query('SELECT id FROM dcr_visits WHERE user_id = ? AND client_ref = ?', [req.user.id, d.clientRef ?? '']);
      if (prev) return res.status(200).json({ id: prev.id, duplicate: true });
    }
    throw e;
  } finally { conn.release(); }
  res.status(201).json({ id, distanceM, radiusM, planned: !!plan, ...(warnings.length && { warnings }) });
});

router.get('/visits', async (req, res) => {
  const s = await scope(req);
  if (s.error) return res.status(403).json({ error: s.error });
  const a = inClause(s.ids, 'v.user_id'), r = range(req.query, 'v.visit_date');
  const doc = req.query.doctorId ? { sql: ' AND v.doctor_id = ?', args: [Number(req.query.doctorId)] } : { sql: '', args: [] };
  const [rows] = await req.db.query(
    `SELECT v.id, v.user_id, u.full_name AS user_name, v.doctor_id, d.name AS doctor_name, v.visit_date, v.visit_time,
            v.work_type, v.joint_work_user_id, v.outcome, v.latitude, v.longitude, v.distance_m, (v.plan_id IS NOT NULL) AS planned,
            (SELECT GROUP_CONCAT(pr.name ORDER BY vp.position SEPARATOR ', ') FROM dcr_visit_products vp JOIN products pr ON pr.id = vp.product_id WHERE vp.visit_id = v.id) AS products,
            (SELECT GROUP_CONCAT(CONCAT(it.name, ' ×', vi.qty) ORDER BY it.kind, it.name SEPARATOR ', ') FROM dcr_visit_items vi JOIN items it ON it.id = vi.item_id WHERE vi.visit_id = v.id) AS items_given
       FROM dcr_visits v JOIN users u ON u.id = v.user_id JOIN doctors d ON d.id = v.doctor_id
      WHERE 1=1${a.sql}${r.sql}${doc.sql} ORDER BY v.visit_date DESC, v.visit_time DESC LIMIT 500`,
    [...a.args, ...r.args, ...doc.args]
  );
  res.json(rows.map((x) => ({ ...x, planned: !!x.planned })));
});

// ---------- targets ----------
const targetSchema = z.object({
  userId: z.number().int().positive(),
  productId: z.number().int().positive(),
  month: monthStr,
  targetQty: z.number().int().min(0).max(10_000_000).default(0),
  targetValue: z.number().min(0).max(1e10).default(0),
  achievedQty: z.number().int().min(0).max(10_000_000).optional(),
  achievedValue: z.number().min(0).max(1e10).optional(),
});

router.put('/targets', requireAddon('insights'), requireRole('admin', 'L3', 'L2'), async (req, res) => {
  const p = targetSchema.safeParse(req.body);
  if (!p.success) return bad(res, p);
  const d = p.data;
  if (!(await canDecideFor(req, d.userId))) return res.status(403).json({ error: 'You can only set targets for people on your team' });
  const [[prod]] = await req.db.query('SELECT 1 AS ok FROM products WHERE id = ?', [d.productId]);
  if (!prod) return res.status(404).json({ error: 'Product not found' });
  await req.db.query(
    `INSERT INTO targets (user_id, product_id, month, target_qty, target_value, achieved_qty, achieved_value)
     VALUES (?,?,?,?,?,?,?)
     ON DUPLICATE KEY UPDATE target_qty = VALUES(target_qty), target_value = VALUES(target_value),
       achieved_qty = COALESCE(?, achieved_qty), achieved_value = COALESCE(?, achieved_value)`,
    [d.userId, d.productId, `${d.month}-01`, d.targetQty, d.targetValue, d.achievedQty ?? 0, d.achievedValue ?? 0, d.achievedQty ?? null, d.achievedValue ?? null]
  );
  res.json({ ok: true });
});

router.get('/targets', requireAddon('insights'), async (req, res) => {
  const m = monthStr.safeParse(req.query.month ?? todayIST().slice(0, 7));
  if (!m.success) return bad(res, m);
  const s = await scope(req);
  if (s.error) return res.status(403).json({ error: s.error });
  const a = inClause(s.ids, 't.user_id');
  const [rows] = await req.db.query(
    `SELECT t.id, t.user_id, u.full_name AS user_name, t.product_id, p.name AS product_name, t.month,
            t.target_qty, t.target_value, t.achieved_qty, t.achieved_value
       FROM targets t JOIN users u ON u.id = t.user_id JOIN products p ON p.id = t.product_id
      WHERE t.month = ?${a.sql} ORDER BY u.full_name, p.name`,
    [`${m.data}-01`, ...a.args]
  );
  res.json(rows);
});

// ---------- expenses ----------
const expenseSchema = z.object({
  date: dateStr,
  category: z.string().trim().min(2).max(80),
  amount: z.number().positive().max(10_000_000),
  description: z.string().trim().max(255).optional(),
});
const decisionSchema = z.object({ status: z.enum(['Approved', 'Rejected']) });

router.post('/expenses', async (req, res) => {
  const p = expenseSchema.safeParse(req.body);
  if (!p.success) return bad(res, p);
  if (p.data.date > todayIST()) return res.status(400).json({ error: 'Expense date cannot be in the future' });
  const problem = await limitProblem(req.db, req.user, p.data.date, p.data.category, p.data.amount);
  if (problem) return res.status(422).json({ code: 'OVER_LIMIT', error: problem });
  const [r] = await req.db.query(
    'INSERT INTO expenses (user_id, expense_date, category, amount, description) VALUES (?,?,?,?,?)',
    [req.user.id, p.data.date, p.data.category, p.data.amount.toFixed(2), p.data.description ?? null]
  );
  res.status(201).json({ id: r.insertId });
});

router.get('/expenses', async (req, res) => {
  const s = await scope(req);
  if (s.error) return res.status(403).json({ error: s.error });
  const a = inClause(s.ids, 'e.user_id'), r = range(req.query, 'e.expense_date');
  const st = ['Pending', 'Approved', 'Rejected'].includes(req.query.status) ? { sql: ' AND e.status = ?', args: [req.query.status] } : { sql: '', args: [] };
  const [rows] = await req.db.query(
    `SELECT e.*, u.full_name AS user_name FROM expenses e JOIN users u ON u.id = e.user_id
      WHERE 1=1${a.sql}${r.sql}${st.sql} ORDER BY e.expense_date DESC, e.id DESC LIMIT 500`,
    [...a.args, ...r.args, ...st.args]
  );
  // Which of these still need a bill photo (per the grade of whoever claimed).
  const [people] = rows.length ? await req.db.query('SELECT id, role FROM users WHERE id IN (?)', [[...new Set(rows.map((x) => x.user_id))]]) : [[]];
  const roleOf = new Map(people.map((u) => [u.id, u.role]));
  const grades = new Map();
  for (const role of new Set(roleOf.values())) grades.set(role, await gradeFor(req.db, role));
  res.json(rows.map((e) => ({ ...e, has_bill: !!e.attachment_path, needs_bill: needsBill(grades.get(roleOf.get(e.user_id)), e), attachment_path: undefined, attachment_mime: undefined })));
});

router.patch('/expenses/:id/decision', requireRole('admin', 'L3', 'L2'), async (req, res) => {
  const p = decisionSchema.safeParse(req.body);
  if (!p.success) return bad(res, p);
  const [[e]] = await req.db.query('SELECT id, user_id, status, amount, auto_kind, attachment_path FROM expenses WHERE id = ?', [Number(req.params.id)]);
  if (!e) return res.status(404).json({ error: 'Expense not found' });
  if (!(await canDecideFor(req, e.user_id))) return res.status(403).json({ error: 'You cannot decide this expense' });
  if (e.status !== 'Pending') return res.status(409).json({ error: `Already ${e.status.toLowerCase()}` });
  if (p.data.status === 'Approved') {
    const [[who]] = await req.db.query('SELECT role FROM users WHERE id = ?', [e.user_id]);
    if (needsBill(await gradeFor(req.db, who.role), e)) return res.status(409).json({ code: 'BILL_REQUIRED', error: 'This claim needs a bill photo before it can be approved. Ask them to attach one.' });
  }
  await req.db.query('UPDATE expenses SET status = ?, decided_by = ?, decided_at = NOW() WHERE id = ?', [p.data.status, req.user.id, e.id]);
  await notify(req.db, e.user_id, { kind: 'decision', title: `Expense ${p.data.status.toLowerCase()}`, body: `Your expense claim was ${p.data.status.toLowerCase()}.`, link: '/expenses' });
  res.json({ ok: true });
});

// ---------- leaves ----------
const leaveSchema = z.object({
  fromDate: dateStr,
  toDate: dateStr,
  leaveType: z.enum(['Casual', 'Sick', 'Earned', 'Unpaid', 'Other']),
  reason: z.string().trim().max(255).optional(),
}).refine((v) => v.toDate >= v.fromDate, { message: 'End date is before start date' });

router.post('/leaves', async (req, res) => {
  const p = leaveSchema.safeParse(req.body);
  if (!p.success) return bad(res, p);
  const d = p.data;
  const days = (Date.parse(d.toDate) - Date.parse(d.fromDate)) / 86400000 + 1;
  if (days > 90) return res.status(400).json({ error: 'A single request cannot exceed 90 days' });
  const [[clash]] = await req.db.query(
    "SELECT 1 AS c FROM leaves WHERE user_id = ? AND status IN ('Pending','Approved') AND from_date <= ? AND to_date >= ?",
    [req.user.id, d.toDate, d.fromDate]
  );
  if (clash) return res.status(409).json({ error: 'You already have a leave request covering those dates' });
  const [r] = await req.db.query(
    'INSERT INTO leaves (user_id, from_date, to_date, leave_type, reason, days) VALUES (?,?,?,?,?,?)',
    [req.user.id, d.fromDate, d.toDate, d.leaveType, d.reason ?? null, days]
  );
  res.status(201).json({ id: r.insertId, days });
});

router.get('/leaves', async (req, res) => {
  const s = await scope(req);
  if (s.error) return res.status(403).json({ error: s.error });
  const a = inClause(s.ids, 'l.user_id');
  const st = ['Pending', 'Approved', 'Rejected'].includes(req.query.status) ? { sql: ' AND l.status = ?', args: [req.query.status] } : { sql: '', args: [] };
  const [rows] = await req.db.query(
    `SELECT l.*, u.full_name AS user_name FROM leaves l JOIN users u ON u.id = l.user_id
      WHERE 1=1${a.sql}${st.sql} ORDER BY l.from_date DESC LIMIT 500`,
    [...a.args, ...st.args]
  );
  res.json(rows);
});

router.patch('/leaves/:id/decision', requireRole('admin', 'L3', 'L2'), async (req, res) => {
  const p = decisionSchema.safeParse(req.body);
  if (!p.success) return bad(res, p);
  const [[l]] = await req.db.query('SELECT id, user_id, status FROM leaves WHERE id = ?', [Number(req.params.id)]);
  if (!l) return res.status(404).json({ error: 'Leave request not found' });
  if (!(await canDecideFor(req, l.user_id))) return res.status(403).json({ error: 'You cannot decide this request' });
  if (l.status !== 'Pending') return res.status(409).json({ error: `Already ${l.status.toLowerCase()}` });
  await req.db.query('UPDATE leaves SET status = ?, decided_by = ?, decided_at = NOW() WHERE id = ?', [p.data.status, req.user.id, l.id]);
  await notify(req.db, l.user_id, { kind: 'decision', title: `Leave ${p.data.status.toLowerCase()}`, body: `Your leave request was ${p.data.status.toLowerCase()}.`, link: '/leaves' });
  res.json({ ok: true });
});

export default router;
