import { Router } from 'express';
import { DRUG_KEY, SAMPLE_PACKS_PER_YEAR, sampleLimitMode, samplesThisYear } from '../lib/ucpmp.js';
import { z } from 'zod';
import { requireAuth, requireRole, requireWritableSubscription, teamUserIds } from '../middleware/auth.js';
import { todayIST, dateStr, bad, managesUser } from '../lib/access.js';
import { geofenceRadius, MAX_PIN_ACCURACY_M } from '../lib/geo.js';

/**
 * The Cipher2.0 doctor-call flow:
 *   1. plan the day's doctors      (call_plans, see planning.js)
 *   2. detail the products         (visit kit: slides for the doctor's speciality)
 *   3. geofence check              (clinic pin; the first visit sets it)
 *   4. report                      (POST /visits in field.js enforces the geofence again on the server)
 */
const router = Router();
router.use(['/field', '/doctors', '/products', '/doctor-specialities'], requireAuth, requireWritableSubscription);

const audit = (req, action, entityId, meta) =>
  req.db.query('INSERT INTO audit_log (user_id, action, entity, entity_id, meta) VALUES (?,?,?,?,?)', [req.user.id, action, 'doctor', String(entityId), JSON.stringify(meta)]);

/** Can the signed-in user work with this doctor? Their own assignment, an assignee in their team, or admin. */
async function doctorAccess(req, doctorId) {
  const [[doc]] = await req.db.query(
    `SELECT d.id, d.name, d.category, d.speciality, d.area, d.address, d.latitude, d.longitude, d.location_set_at,
            u.full_name AS location_set_by_name
       FROM doctors d LEFT JOIN users u ON u.id = d.location_set_by WHERE d.id = ? AND d.is_active = 1`,
    [doctorId]
  );
  if (!doc) return { status: 404, error: 'Doctor not found' };
  if (req.user.role === 'admin') return { doc, own: true };
  const [assignees] = await req.db.query('SELECT user_id FROM doctor_assignments WHERE doctor_id = ?', [doctorId]);
  const ids = assignees.map((a) => a.user_id);
  if (ids.includes(req.user.id)) return { doc, own: true };
  const team = await teamUserIds(req.db, req.user.id);
  // Managers call on their team's doctors too (joint working, reported under their own name).
  if (ids.some((i) => team.includes(i))) return { doc, own: req.user.role !== 'L1' };
  return { status: 403, error: 'That doctor is not assigned to you or your team' };
}

const hasPin = (d) => d.latitude != null && d.longitude != null;

// ---- 1. the day: planned doctors with Reported / Pending, like Cipher2.0's Doctors tab ----
router.get('/field/day', async (req, res) => {
  const date = req.query.date && dateStr.safeParse(req.query.date).success ? req.query.date : todayIST();
  const userId = req.query.userId ? Number(req.query.userId) : req.user.id;
  if (userId !== req.user.id && !(await managesUser(req, userId))) return res.status(403).json({ error: 'Not allowed to view that user' });
  const [planned] = await req.db.query(
    `SELECT p.id AS plan_id, d.id AS doctor_id, d.name, d.category, d.speciality, d.area,
            (d.latitude IS NOT NULL AND d.longitude IS NOT NULL) AS has_location,
            v.id AS visit_id, v.visit_time, v.distance_m
       FROM call_plans p JOIN doctors d ON d.id = p.doctor_id
       LEFT JOIN dcr_visits v ON v.id = (SELECT MIN(x.id) FROM dcr_visits x WHERE x.user_id = p.user_id AND x.doctor_id = p.doctor_id AND x.visit_date = p.plan_date)
      WHERE p.user_id = ? AND p.plan_date = ? ORDER BY (v.id IS NOT NULL), d.name`,
    [userId, date]
  );
  // Calls reported without being planned still count for the day.
  const [unplanned] = await req.db.query(
    `SELECT NULL AS plan_id, d.id AS doctor_id, d.name, d.category, d.speciality, d.area,
            (d.latitude IS NOT NULL AND d.longitude IS NOT NULL) AS has_location, v.id AS visit_id, v.visit_time, v.distance_m
       FROM dcr_visits v JOIN doctors d ON d.id = v.doctor_id
      WHERE v.user_id = ? AND v.visit_date = ?
        AND NOT EXISTS (SELECT 1 FROM call_plans p WHERE p.user_id = v.user_id AND p.doctor_id = v.doctor_id AND p.plan_date = v.visit_date)
      ORDER BY v.visit_time`,
    [userId, date]
  );
  const shape = (r) => ({ planId: r.plan_id, doctorId: r.doctor_id, name: r.name, category: r.category, speciality: r.speciality, area: r.area, hasLocation: !!r.has_location, reported: r.visit_id != null, visitId: r.visit_id, visitTime: r.visit_time, distanceM: r.distance_m });
  const p = planned.map(shape);
  res.json({
    date, userId, today: todayIST(), radiusM: await geofenceRadius(req.db),
    planned: p, unplanned: unplanned.map(shape),
    counts: { planned: p.length, reported: p.filter((x) => x.reported).length, pending: p.filter((x) => !x.reported).length, unplanned: unplanned.length },
  });
});

// ---- 2. visit kit: the doctor, the clinic pin and the detailing slides for their speciality ----
router.get('/doctors/:id/visit-kit', async (req, res) => {
  const a = await doctorAccess(req, Number(req.params.id));
  if (a.error) return res.status(a.status).json({ error: a.error });
  const d = a.doc;
  const [products] = await req.db.query(
    `SELECT p.id, p.name FROM products p
      WHERE p.is_active = 1 AND EXISTS (SELECT 1 FROM detailing_assets x WHERE x.product_id = p.id)
        AND (NOT EXISTS (SELECT 1 FROM detailing_specialities s WHERE s.product_id = p.id)
             OR EXISTS (SELECT 1 FROM detailing_specialities s WHERE s.product_id = p.id AND LOWER(TRIM(s.speciality)) IN (LOWER(TRIM(?)), LOWER(TRIM(?)))))
      ORDER BY p.detailing_order, p.name`,
    // Matched against the doctor's speciality or category: Cipher2.0 (and companies imported from it) keep Gyn/GP/... in category.
    [d.speciality ?? '', d.category ?? '']
  );
  let slides = [];
  if (products.length) {
    [slides] = await req.db.query('SELECT id, product_id FROM detailing_assets WHERE product_id IN (?) ORDER BY sort_order, id', [products.map((p) => p.id)]);
  }
  // The products ticked on the last reported call to this doctor, still in this doctor's kit. Empty on a first call.
  const [picks] = await req.db.query('SELECT product_id FROM doctor_detail_picks WHERE doctor_id = ? ORDER BY position, product_id', [d.id]);
  const inKit = new Set(products.map((p) => p.id));
  const detailPick = picks.map((r) => r.product_id).filter((pid) => inKit.has(pid));
  const [[done]] = await req.db.query('SELECT id, visit_time FROM dcr_visits WHERE user_id = ? AND doctor_id = ? AND visit_date = ?', [req.user.id, d.id, todayIST()]);
  // What the rep holds that can be handed over in this call.
  const [items] = await req.db.query(
    `SELECT i.id, i.kind, i.name, s.qty AS stock, ${DRUG_KEY} AS k FROM item_stock s JOIN items i ON i.id = s.item_id
      WHERE s.user_id = ? AND s.qty > 0 AND i.is_active = 1 ORDER BY FIELD(i.kind,'sample','gift','literature'), i.name`, [req.user.id]);
  // UCPMP: packs of the same drug this doctor already had this year, so the rep sees it before giving more.
  const had = (await sampleLimitMode(req.db)) === 'off' ? null : await samplesThisYear(req.db, d.id, todayIST());
  res.json({
    items: items.map(({ k, ...i }) => (i.kind === 'sample' && had ? { ...i, givenThisYear: had.get(k) || 0, yearlyLimit: SAMPLE_PACKS_PER_YEAR } : i)),
    doctor: { id: d.id, name: d.name, category: d.category, speciality: d.speciality, area: d.area, address: d.address,
      latitude: hasPin(d) ? Number(d.latitude) : null, longitude: hasPin(d) ? Number(d.longitude) : null,
      locationSetAt: d.location_set_at, locationSetBy: d.location_set_by_name },
    canReport: a.own,
    radiusM: await geofenceRadius(req.db),
    products: products.map((p) => ({ id: p.id, name: p.name, slides: slides.filter((s) => s.product_id === p.id).map((s) => ({ id: s.id, url: `/api/detailing/${s.id}/file` })) })),
    detailPick,
    reportedToday: done ? { visitId: done.id, time: done.visit_time } : null,
  });
});

// ---- 3a. pin the clinic: only when no pin exists yet (first visit), from where the rep is standing ----
const pinSchema = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), accuracy: z.number().min(0).max(100000).optional() });
router.put('/doctors/:id/location', async (req, res) => {
  const p = pinSchema.safeParse(req.body);
  if (!p.success) return bad(res, p);
  const a = await doctorAccess(req, Number(req.params.id));
  if (a.error) return res.status(a.status).json({ error: a.error });
  if (hasPin(a.doc)) return res.status(409).json({ code: 'LOCATION_SET', error: "This doctor's clinic location is already set. Reset it first if it is wrong." });
  if (p.data.accuracy != null && p.data.accuracy > MAX_PIN_ACCURACY_M) {
    return res.status(422).json({ code: 'POOR_ACCURACY', error: `Your GPS is only accurate to about ${Math.round(p.data.accuracy)} m. Step outside or wait a moment, then try again.` });
  }
  const [r] = await req.db.query(
    'UPDATE doctors SET latitude = ?, longitude = ?, location_set_by = ?, location_set_at = NOW() WHERE id = ? AND latitude IS NULL',
    [p.data.lat, p.data.lng, req.user.id, a.doc.id]
  );
  if (!r.affectedRows) return res.status(409).json({ code: 'LOCATION_SET', error: 'Someone set this location a moment ago. Reload and try again.' });
  await audit(req, 'doctor.location.set', a.doc.id, { lat: p.data.lat, lng: p.data.lng, accuracy: p.data.accuracy ?? null });
  res.json({ ok: true, latitude: p.data.lat, longitude: p.data.lng });
});

// ---- 3b. reset a wrong pin (Cipher2.0 lets the rep do this from the geofence screen). The next visit pins it again. ----
router.delete('/doctors/:id/location', async (req, res) => {
  const a = await doctorAccess(req, Number(req.params.id));
  if (a.error) return res.status(a.status).json({ error: a.error });
  if (!hasPin(a.doc)) return res.json({ ok: true, alreadyClear: true });
  await req.db.query('UPDATE doctors SET latitude = NULL, longitude = NULL, location_set_by = NULL, location_set_at = NULL WHERE id = ?', [a.doc.id]);
  await audit(req, 'doctor.location.reset', a.doc.id, { lat: Number(a.doc.latitude), lng: Number(a.doc.longitude) });
  res.json({ ok: true });
});

// ---- detailing setup per product: which specialities see it, and in what order ----
// Every speciality and category in use (one spelling per value, ignoring case), for the "who sees these slides" picker.
router.get('/doctor-specialities', async (req, res) => {
  const [rows] = await req.db.query(
    `SELECT MIN(v) AS v FROM (
       SELECT TRIM(speciality) AS v FROM doctors WHERE is_active = 1 AND TRIM(COALESCE(speciality, '')) <> ''
       UNION ALL SELECT TRIM(category) FROM doctors WHERE is_active = 1 AND TRIM(COALESCE(category, '')) <> ''
     ) x GROUP BY LOWER(v) ORDER BY LOWER(v)`);
  res.json(rows.map((r) => r.v));
});

router.get('/products/:id/detailing-setup', async (req, res) => {
  const [[p]] = await req.db.query('SELECT id, detailing_order FROM products WHERE id = ?', [Number(req.params.id)]);
  if (!p) return res.status(404).json({ error: 'Product not found' });
  const [rows] = await req.db.query('SELECT speciality FROM detailing_specialities WHERE product_id = ? ORDER BY speciality', [p.id]);
  res.json({ order: p.detailing_order, specialities: rows.map((r) => r.speciality) });
});

const setupSchema = z.object({ order: z.number().int().min(0).max(9999).default(0), specialities: z.array(z.string().trim().min(1).max(80)).max(50).default([]) });
router.put('/products/:id/detailing-setup', requireRole('admin'), async (req, res) => {
  const p = setupSchema.safeParse(req.body);
  if (!p.success) return bad(res, p);
  const id = Number(req.params.id);
  const [[prod]] = await req.db.query('SELECT id FROM products WHERE id = ?', [id]);
  if (!prod) return res.status(404).json({ error: 'Product not found' });
  const specs = [...new Map(p.data.specialities.map((s) => [s.toLowerCase(), s])).values()];
  const conn = await req.db.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query('UPDATE products SET detailing_order = ? WHERE id = ?', [p.data.order, id]);
    await conn.query('DELETE FROM detailing_specialities WHERE product_id = ?', [id]);
    if (specs.length) await conn.query('INSERT INTO detailing_specialities (product_id, speciality) VALUES ?', [specs.map((s) => [id, s])]);
    await conn.commit();
  } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
  res.json({ ok: true, order: p.data.order, specialities: specs });
});

export default router;
