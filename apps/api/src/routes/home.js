import { Router } from 'express';
import { requireAuth, teamUserIds } from '../middleware/auth.js';
import { requireAddon } from '../middleware/addons.js';
import { todayIST, monthStr, managesUser } from '../lib/access.js';
import { autoClockOut, FIELD_DAY } from './field.js';

/**
 * Cipher2.0's home screens and compliance report, computed the same way:
 *  - total calls = call reports in the month; doctors = doctors on the person's list
 *  - days worked = distinct days with at least one call report; call average = calls / days worked
 *  - working days = Monday to Saturday in the month, less holidays on those days
 */
const router = Router();
router.use(['/home', '/compliance'], requireAuth);

const ymd = (d) => (d instanceof Date ? d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) : String(d).slice(0, 10));

async function monthFigures(db, userIds, month) {
  if (!userIds.length) return new Map();
  const [rows] = await db.query(
    `SELECT u.id,
       (SELECT COUNT(*) FROM dcr_visits v WHERE v.user_id = u.id AND DATE_FORMAT(v.visit_date, '%Y-%m') = ?) AS calls,
       (SELECT COUNT(DISTINCT v.visit_date) FROM dcr_visits v WHERE v.user_id = u.id AND DATE_FORMAT(v.visit_date, '%Y-%m') = ?) AS days,
       (SELECT COUNT(*) FROM doctor_assignments a JOIN doctors d ON d.id = a.doctor_id AND d.is_active = 1 WHERE a.user_id = u.id) AS doctors,
       (SELECT COALESCE(SUM(t.target_value), 0) FROM targets t WHERE t.user_id = u.id AND DATE_FORMAT(t.month, '%Y-%m') = ?) AS target_value,
       (SELECT COALESCE(SUM(t.achieved_value), 0) FROM targets t WHERE t.user_id = u.id AND DATE_FORMAT(t.month, '%Y-%m') = ?) AS achieved_value
     FROM users u WHERE u.id IN (?)`, [month, month, month, month, userIds]);
  return new Map(rows.map((r) => [r.id, {
    totalCalls: Number(r.calls), daysWorked: Number(r.days), totalDoctors: Number(r.doctors),
    callAverage: Number(r.days) ? Math.round((Number(r.calls) / Number(r.days)) * 100) / 100 : 0,
    targetValue: Number(r.target_value), achievedValue: Number(r.achieved_value),
  }]));
}

async function workingDays(db, month) {
  const [y, m] = month.split('-').map(Number);
  const [hol] = await db.query("SELECT holiday_date, title FROM holidays WHERE DATE_FORMAT(holiday_date, '%Y-%m') = ? ORDER BY holiday_date", [month]);
  const holidays = hol.map((h) => ({ date: ymd(h.holiday_date), title: h.title }));
  const off = new Set(holidays.map((h) => h.date));
  let total = 0, effective = 0;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  for (let d = 1; d <= last; d++) {
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCDay() === 0) continue; // Sunday
    total++;
    if (!off.has(dt.toISOString().slice(0, 10))) effective++;
  }
  return { totalWorkingDays: total, effectiveWorkingDays: effective, holidays };
}

/** Whose figures: yourself, or (managers, admin) someone in your team via ?userId. */
async function subject(req) {
  const id = req.query.userId ? Number(req.query.userId) : req.user.id;
  if (id !== req.user.id && !(await managesUser(req, id))) return null;
  const [[u]] = await req.db.query('SELECT id, full_name, role, designation FROM users WHERE id = ?', [id]);
  return u ?? null;
}

// ---- home: one call for the role's dashboard ----
router.get('/home', async (req, res) => {
  const month = monthStr.safeParse(req.query.month || todayIST().slice(0, 7)).success ? (req.query.month || todayIST().slice(0, 7)) : todayIST().slice(0, 7);
  const today = todayIST();
  const db = req.db;
  await autoClockOut(db);
  const me = req.user;
  const [[att]] = await db.query('SELECT work_type, clock_in_at, clock_out_at, total_distance_km, auto_clocked_out FROM attendance WHERE user_id = ? AND work_date = ?', [me.id, today]);
  const mine = (await monthFigures(db, [me.id], month)).get(me.id);
  const wd = await workingDays(db, month);

  // Targets for the month, product by product (the Sales card).
  const [targets] = await db.query(
    `SELECT p.name AS product, t.target_qty, t.target_value, t.achieved_qty, t.achieved_value
       FROM targets t JOIN products p ON p.id = t.product_id WHERE t.user_id = ? AND DATE_FORMAT(t.month, '%Y-%m') = ? ORDER BY p.name`, [me.id, month]);

  // Missed calls today: planned, not reported (Cipher2.0's "Missed doctor visits" pop-up).
  const [gaps] = await db.query(
    `SELECT d.id AS doctor_id, d.name, d.category, d.area FROM call_plans p JOIN doctors d ON d.id = p.doctor_id
      WHERE p.user_id = ? AND p.plan_date = ?
        AND NOT EXISTS (SELECT 1 FROM dcr_visits v WHERE v.user_id = p.user_id AND v.doctor_id = p.doctor_id AND v.visit_date = p.plan_date)
      ORDER BY d.name`, [me.id, today]);

  // RCPA due today: planned doctors with no chemist linked, or a chemist but no RCPA yet (the RCPA reminder pop-up).
  const [rcpaRows] = await db.query(
    `SELECT d.id, d.name,
        EXISTS (SELECT 1 FROM doctor_chemists dc JOIN chemist_assignments ca ON ca.chemist_id = dc.chemist_id AND ca.user_id = p.user_id WHERE dc.doctor_id = d.id) AS has_chemist,
        EXISTS (SELECT 1 FROM rcpa_entries r WHERE r.user_id = p.user_id AND r.doctor_id = d.id AND r.entry_date = p.plan_date) AS has_rcpa
       FROM call_plans p JOIN doctors d ON d.id = p.doctor_id WHERE p.user_id = ? AND p.plan_date = ? ORDER BY d.name`, [me.id, today]);

  const out = {
    today, month, role: me.role,
    attendance: att ? { workType: att.work_type, fieldDay: FIELD_DAY.includes(att.work_type), clockInAt: att.clock_in_at, clockOutAt: att.clock_out_at, distanceKm: Number(att.total_distance_km || 0), autoClockedOut: !!att.auto_clocked_out } : null,
    kpis: mine,
    compliance: { daysWorked: mine.daysWorked, ...wd },
    targets: targets.map((t) => ({ product: t.product, targetQty: Number(t.target_qty), targetValue: Number(t.target_value), achievedQty: Number(t.achieved_qty), achievedValue: Number(t.achieved_value) })),
    dcrGaps: gaps.map((g) => ({ doctorId: g.doctor_id, name: g.name, category: g.category, area: g.area })),
    rcpa: { noChemist: rcpaRows.filter((r) => !r.has_chemist).map((r) => r.name), pending: rcpaRows.filter((r) => r.has_chemist && !r.has_rcpa).map((r) => r.name) },
  };

  // Managers and admin: the team (Cipher2.0's manager dashboard).
  if (me.role !== 'L1') {
    let ids;
    if (me.role === 'admin') ids = (await db.query("SELECT id FROM users WHERE status = 'active' AND role <> 'admin'"))[0].map((r) => r.id);
    else ids = await teamUserIds(db, me.id);
    if (ids.length) {
      const [people] = await db.query(
        `SELECT u.id, u.full_name, u.role, u.designation, a.work_type, a.clock_in_at, a.clock_out_at
           FROM users u LEFT JOIN attendance a ON a.user_id = u.id AND a.work_date = ?
          WHERE u.id IN (?) AND u.status = 'active' ORDER BY u.full_name`, [today, ids]);
      const figs = await monthFigures(db, people.map((p) => p.id), month);
      const [plans] = await db.query(
        `SELECT p.user_id, COUNT(*) AS planned,
            SUM(EXISTS (SELECT 1 FROM dcr_visits v WHERE v.user_id = p.user_id AND v.doctor_id = p.doctor_id AND v.visit_date = p.plan_date)) AS reported
           FROM call_plans p WHERE p.plan_date = ? AND p.user_id IN (?) GROUP BY p.user_id`, [today, ids]);
      const planOf = new Map(plans.map((p) => [p.user_id, { planned: Number(p.planned), reported: Number(p.reported) }]));
      out.team = people.map((p) => ({
        id: p.id, name: p.full_name, role: p.role, designation: p.designation,
        present: !!p.clock_in_at, workType: p.work_type, clockInAt: p.clock_in_at, clockOutAt: p.clock_out_at,
        today: planOf.get(p.id) ?? { planned: 0, reported: 0 },
        ...figs.get(p.id),
      }));
    } else out.team = [];
  }
  res.json(out);
});

// ---- compliance: Cipher2.0's compliance report for one person and month ----
router.get('/compliance', requireAddon('insights'), async (req, res) => {
  const month = req.query.month || todayIST().slice(0, 7);
  if (!monthStr.safeParse(month).success) return res.status(400).json({ error: 'Month must be YYYY-MM' });
  const who = await subject(req);
  if (!who) return res.status(403).json({ error: 'Not allowed to view that person' });
  const figs = (await monthFigures(req.db, [who.id], month)).get(who.id);
  const wd = await workingDays(req.db, month);
  const [docs] = await req.db.query(
    `SELECT d.id, d.name, d.category, d.speciality, d.area FROM doctor_assignments a JOIN doctors d ON d.id = a.doctor_id
      WHERE a.user_id = ? AND d.is_active = 1 ORDER BY d.name`, [who.id]);
  const [visits] = await req.db.query(
    "SELECT doctor_id, visit_date FROM dcr_visits WHERE user_id = ? AND DATE_FORMAT(visit_date, '%Y-%m') = ? ORDER BY visit_date", [who.id, month]);
  const byDoc = new Map();
  for (const v of visits) { const l = byDoc.get(v.doctor_id) ?? []; l.push(ymd(v.visit_date)); byDoc.set(v.doctor_id, l); }
  const met = [], neverMet = [];
  for (const d of docs) {
    const dates = byDoc.get(d.id);
    const row = { doctorId: d.id, name: d.name, category: d.category, speciality: d.speciality, area: d.area, visitCount: dates?.length ?? 0, dates: dates ?? [] };
    (dates ? met : neverMet).push(row);
  }
  res.json({
    person: { id: who.id, name: who.full_name, role: who.role, designation: who.designation }, month,
    ...figs, holidayCount: wd.holidays.length, ...wd,
    coveragePct: docs.length ? Math.round((met.length / docs.length) * 100) : null,
    metDoctors: met, neverMetDoctors: neverMet,
  });
});

export default router;
