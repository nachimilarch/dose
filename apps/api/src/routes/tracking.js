import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { requireAddon } from '../middleware/addons.js';
import { todayIST, dateStr, bad, visibleIds } from '../lib/access.js';

/** Where the team is: latest position of each person today, and the route one person travelled on a day. */
const router = Router();
router.use('/tracking', requireAuth, requireRole('admin', 'L3', 'L2'), requireAddon('insights')); // Growth: live map and routes

router.get('/tracking/live', async (req, res) => {
  const vis = await visibleIds(req);
  const [rows] = await req.db.query(
    `SELECT u.id AS user_id, u.full_name AS name, a.clock_in_at, a.clock_out_at,
            lp.latitude, lp.longitude, lp.recorded_at, lp.battery_pct
       FROM users u JOIN attendance a ON a.user_id = u.id AND a.work_date = ?
       LEFT JOIN location_pings lp ON lp.id = (SELECT id FROM location_pings WHERE user_id = u.id AND recorded_at >= ? ORDER BY recorded_at DESC LIMIT 1)
      WHERE u.status = 'active' AND u.id <> ? ${vis ? 'AND u.id IN (?)' : ''} ORDER BY u.full_name`,
    vis ? [todayIST(), `${todayIST()} 00:00:00`, req.user.id, vis] : [todayIST(), `${todayIST()} 00:00:00`, req.user.id]);
  res.json(rows.map((r) => ({ ...r, latitude: r.latitude == null ? null : Number(r.latitude), longitude: r.longitude == null ? null : Number(r.longitude), onDuty: !r.clock_out_at })));
});

router.get('/tracking/route', async (req, res) => {
  const d = dateStr.safeParse(req.query.date || todayIST());
  if (!d.success) return bad(res, d);
  const userId = Number(req.query.userId);
  const vis = await visibleIds(req);
  if (!userId || (vis && !vis.includes(userId))) return res.status(403).json({ error: 'Not allowed to view that user' });
  const [[att]] = await req.db.query('SELECT clock_in_at, clock_out_at, total_distance_km FROM attendance WHERE user_id = ? AND work_date = ?', [userId, d.data]);
  const [pings] = await req.db.query('SELECT latitude, longitude, recorded_at FROM location_pings WHERE user_id = ? AND recorded_at >= ? AND recorded_at < DATE_ADD(?, INTERVAL 1 DAY) ORDER BY recorded_at LIMIT 5000', [userId, d.data, d.data]);
  const [visits] = await req.db.query(
    `SELECT v.visit_time, d.name AS doctor, COALESCE(v.latitude, d.latitude) AS latitude, COALESCE(v.longitude, d.longitude) AS longitude
       FROM dcr_visits v JOIN doctors d ON d.id = v.doctor_id WHERE v.user_id = ? AND v.visit_date = ? ORDER BY v.visit_time`, [userId, d.data]);
  const n = (v) => (v == null ? null : Number(v));
  res.json({ date: d.data, attendance: att || null,
    points: pings.map((p) => ({ lat: n(p.latitude), lng: n(p.longitude), at: p.recorded_at })),
    visits: visits.map((v) => ({ time: v.visit_time, doctor: v.doctor, lat: n(v.latitude), lng: n(v.longitude) })) });
});

export default router;
