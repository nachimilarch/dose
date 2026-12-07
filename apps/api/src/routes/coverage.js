import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole, requireWritableSubscription } from '../middleware/auth.js';
import { requireAddon } from '../middleware/addons.js';
import { todayIST, monthStr, bad, scope, inClause, sendCsv } from '../lib/access.js';

/** Doctor call frequency by class (A/B/C) and the coverage reports built on it: who was missed, who is behind. */
const router = Router();
router.use(['/call-frequency', '/coverage', '/doctors/:id/frequency'], requireAuth, requireWritableSubscription);

router.get('/call-frequency', async (req, res) => {
  const [rows] = await req.db.query('SELECT category, visits_per_month FROM call_frequency ORDER BY category');
  res.json(rows.map((r) => ({ category: r.category, visitsPerMonth: r.visits_per_month })));
});

router.put('/call-frequency', requireRole('admin'), async (req, res) => {
  const p = z.object({ rows: z.array(z.object({ category: z.string().trim().min(1).max(40).transform((s) => s.toUpperCase()), visitsPerMonth: z.number().int().min(0).max(31) })).min(1).max(20) }).safeParse(req.body);
  if (!p.success) return bad(res, p);
  const map = new Map(p.data.rows.map((r) => [r.category, r.visitsPerMonth]));
  const conn = await req.db.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query('DELETE FROM call_frequency');
    await conn.query('INSERT INTO call_frequency (category, visits_per_month) VALUES ?', [[...map.entries()]]);
    await conn.commit();
  } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
  res.json({ ok: true });
});

// A doctor can need more or fewer calls than their class says. null goes back to the class rule.
router.patch('/doctors/:id/frequency', requireRole('admin', 'L3', 'L2'), async (req, res) => {
  const p = z.object({ visitsPerMonth: z.number().int().min(0).max(31).nullable() }).safeParse(req.body);
  if (!p.success) return bad(res, p);
  const [r] = await req.db.query('UPDATE doctors SET visits_per_month = ? WHERE id = ?', [p.data.visitsPerMonth, Number(req.params.id)]);
  if (!r.affectedRows) return res.status(404).json({ error: 'Doctor not found' });
  res.json({ ok: true });
});

const classOf = (c) => { const k = String(c ?? '').trim().toUpperCase(); return k || 'Unclassified'; };
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : 0);

/**
 * Coverage for a month. A doctor "needs" N calls (their own override, else their class's frequency). Per doctor:
 * met (N or more), behind (some, fewer than N), missed (none). Rep totals count at most N calls per doctor, so extra calls on one doctor don't hide another.
 */
router.get('/coverage', requireAddon('insights'), async (req, res) => {
  const m = monthStr.safeParse(req.query.month || todayIST().slice(0, 7));
  if (!m.success) return bad(res, m);
  const s = await scope(req);
  if (s.error) return res.status(403).json({ error: s.error });
  const u = inClause(s.ids, 'a.user_id');
  const [rows] = await req.db.query(
    `SELECT a.user_id, us.full_name AS user_name, d.id AS doctor_id, d.name AS doctor_name, d.category, d.speciality, d.area,
            COALESCE(d.visits_per_month, cf.visits_per_month) AS required,
            (SELECT COUNT(*) FROM dcr_visits v WHERE v.doctor_id = d.id AND DATE_FORMAT(v.visit_date, '%Y-%m') = ?) AS done,
            (SELECT MAX(v.visit_date) FROM dcr_visits v WHERE v.doctor_id = d.id) AS last_visit
       FROM doctor_assignments a JOIN doctors d ON d.id = a.doctor_id JOIN users us ON us.id = a.user_id
       LEFT JOIN call_frequency cf ON cf.category = UPPER(TRIM(d.category))
      WHERE d.is_active = 1 AND us.status = 'active' AND us.role <> 'admin' ${u.sql}
      ORDER BY us.full_name, d.name`, [m.data, ...u.args]);

  const [y, mo] = m.data.split('-').map(Number);
  const dim = new Date(y, mo, 0).getDate();
  const today = todayIST();
  const elapsed = today.slice(0, 7) === m.data ? Number(today.slice(8)) : m.data < today.slice(0, 7) ? dim : 0;
  const docs = rows.map((r) => {
    const required = r.required == null ? null : Number(r.required);
    const done = Number(r.done);
    const status = required == null || required === 0 ? 'no-target' : done >= required ? 'met' : done === 0 ? 'missed' : 'behind';
    // behind pace: fewer calls than the share of the month already gone would need
    const behindPace = required ? done < Math.floor((required * elapsed) / dim) : false;
    const last = r.last_visit ? (r.last_visit instanceof Date ? r.last_visit.toLocaleDateString('en-CA') : String(r.last_visit).slice(0, 10)) : null;
    return { userId: r.user_id, userName: r.user_name, doctorId: r.doctor_id, doctorName: r.doctor_name, class: classOf(r.category), speciality: r.speciality, area: r.area, required, done, status, behindPace, lastVisit: last };
  });

  const tally = (list) => {
    const withTarget = list.filter((d) => d.status !== 'no-target');
    const required = withTarget.reduce((s, d) => s + d.required, 0);
    const achieved = withTarget.reduce((s, d) => s + Math.min(d.done, d.required), 0);
    const covered = withTarget.filter((d) => d.done > 0).length;
    return { doctors: withTarget.length, covered, missed: withTarget.filter((d) => d.status === 'missed').length, behind: withTarget.filter((d) => d.status === 'behind').length, met: withTarget.filter((d) => d.status === 'met').length, requiredCalls: required, achievedCalls: achieved, coveragePct: pct(covered, withTarget.length), frequencyPct: pct(achieved, required) };
  };
  const group = (key, label) => [...new Set(docs.map(key))].map((k) => ({ ...label(k), ...tally(docs.filter((d) => key(d) === k)) }));
  const byRep = group((d) => d.userId, (k) => ({ userId: k, name: docs.find((d) => d.userId === k).userName })).sort((a, b) => a.name.localeCompare(b.name));
  const byClass = group((d) => d.class, (k) => ({ class: k })).sort((a, b) => a.class.localeCompare(b.class));

  const wantStatus = ['missed', 'behind', 'met'].includes(req.query.status) ? req.query.status : null;
  const wantClass = req.query.class ? classOf(req.query.class) : null;
  const list = docs.filter((d) => d.status !== 'no-target' && (!wantStatus || d.status === wantStatus) && (!wantClass || d.class === wantClass));
  if (req.query.format === 'csv') {
    return sendCsv(res, `coverage-${m.data}.csv`, [['userName', 'Rep'], ['doctorName', 'Doctor'], ['class', 'Class'], ['speciality', 'Speciality'], ['area', 'Area'], ['required', 'Calls needed'], ['done', 'Calls made'], ['status', 'Status'], ['lastVisit', 'Last call']].map(([key, label]) => ({ key, label })), list);
  }
  res.json({ month: m.data, summary: tally(docs), byClass, byRep, doctors: list.slice(0, 1000) });
});

export default router;
