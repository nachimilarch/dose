import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { todayIST, monthStr, bad, scope, inClause, range, sendCsv } from '../lib/access.js';
import { requireAddon } from '../middleware/addons.js';

/** Reports for managers/admins. Every report is limited to the caller's team and downloads as CSV with ?format=csv. */
const router = Router();
router.use('/reports', requireAuth, requireRole('admin', 'L3', 'L2'), requireAddon('insights')); // Growth feature

const out = (req, res, name, columns, rows) => (req.query.format === 'csv' ? sendCsv(res, `${name}-${todayIST()}.csv`, columns, rows) : res.json(rows));
const defaultRange = (q) => ({ from: q.from || `${todayIST().slice(0, 7)}-01`, to: q.to || todayIST() });

router.get('/reports/visits', async (req, res) => {
  const s = await scope(req); if (s.error) return res.status(403).json({ error: s.error });
  const u = inClause(s.ids, 'v.user_id'), r = range(defaultRange(req.query), 'v.visit_date');
  const [rows] = await req.db.query(
    `SELECT v.visit_date AS date, v.visit_time AS time, us.full_name AS rep, d.name AS doctor, d.category, d.area, v.work_type, j.full_name AS joint_with, v.outcome
       FROM dcr_visits v JOIN users us ON us.id = v.user_id JOIN doctors d ON d.id = v.doctor_id LEFT JOIN users j ON j.id = v.joint_work_user_id
      WHERE 1=1 ${u.sql} ${r.sql} ORDER BY v.visit_date DESC, v.visit_time DESC LIMIT 20000`, [...u.args, ...r.args]);
  out(req, res, 'visits', [['date', 'Date'], ['time', 'Time'], ['rep', 'Rep'], ['doctor', 'Doctor'], ['category', 'Category'], ['area', 'Area'], ['work_type', 'Work type'], ['joint_with', 'Joint work with'], ['outcome', 'Outcome']].map(([key, label]) => ({ key, label })), rows);
});

router.get('/reports/attendance', async (req, res) => {
  const s = await scope(req); if (s.error) return res.status(403).json({ error: s.error });
  const u = inClause(s.ids, 'a.user_id'), r = range(defaultRange(req.query), 'a.work_date');
  const [rows] = await req.db.query(
    `SELECT a.work_date AS date, us.full_name AS person, a.work_type, a.status, TIME(a.clock_in_at) AS clock_in, TIME(a.clock_out_at) AS clock_out, a.total_distance_km AS distance_km
       FROM attendance a JOIN users us ON us.id = a.user_id WHERE 1=1 ${u.sql} ${r.sql} ORDER BY a.work_date DESC, us.full_name LIMIT 20000`, [...u.args, ...r.args]);
  out(req, res, 'attendance', [['date', 'Date'], ['person', 'Person'], ['work_type', 'Work type'], ['status', 'Status'], ['clock_in', 'Clock in'], ['clock_out', 'Clock out'], ['distance_km', 'Distance (km)']].map(([key, label]) => ({ key, label })), rows);
});

router.get('/reports/expenses', async (req, res) => {
  const s = await scope(req); if (s.error) return res.status(403).json({ error: s.error });
  const u = inClause(s.ids, 'e.user_id'), r = range(defaultRange(req.query), 'e.expense_date');
  const [rows] = await req.db.query(
    `SELECT e.expense_date AS date, us.full_name AS person, e.category, e.amount, e.description, e.status, dd.full_name AS decided_by
       FROM expenses e JOIN users us ON us.id = e.user_id LEFT JOIN users dd ON dd.id = e.decided_by WHERE 1=1 ${u.sql} ${r.sql} ORDER BY e.expense_date DESC LIMIT 20000`, [...u.args, ...r.args]);
  out(req, res, 'expenses', [['date', 'Date'], ['person', 'Person'], ['category', 'Category'], ['amount', 'Amount (INR)'], ['description', 'Note'], ['status', 'Status'], ['decided_by', 'Decided by']].map(([key, label]) => ({ key, label })), rows);
});

router.get('/reports/rcpa', async (req, res) => {
  const s = await scope(req); if (s.error) return res.status(403).json({ error: s.error });
  const u = inClause(s.ids, 'r.user_id'), rg = range(defaultRange(req.query), 'r.entry_date');
  const [rows] = await req.db.query(
    `SELECT r.entry_date AS date, us.full_name AS rep, d.name AS doctor, c.name AS chemist, p.name AS product, r.own_rx, r.comp1_name, r.comp1_company, r.comp1_rx, r.comp2_name, r.comp2_rx, r.comp3_name, r.comp3_rx, r.market_share_pct AS share_pct, r.scheme_given
       FROM rcpa_entries r JOIN users us ON us.id = r.user_id JOIN doctors d ON d.id = r.doctor_id JOIN chemists c ON c.id = r.chemist_id JOIN products p ON p.id = r.product_id
      WHERE 1=1 ${u.sql} ${rg.sql} ORDER BY r.entry_date DESC LIMIT 20000`, [...u.args, ...rg.args]);
  out(req, res, 'rcpa', ['date', 'rep', 'doctor', 'chemist', 'product', 'own_rx', 'comp1_name', 'comp1_company', 'comp1_rx', 'comp2_name', 'comp2_rx', 'comp3_name', 'comp3_rx', 'share_pct', 'scheme_given'].map((key) => ({ key, label: key.replace(/_/g, ' ') })), rows);
});

// Planned calls vs calls actually made, per person.
router.get('/reports/compliance', async (req, res) => {
  const s = await scope(req); if (s.error) return res.status(403).json({ error: s.error });
  const { from, to } = defaultRange(req.query);
  const u = inClause(s.ids, 'us.id');
  const [rows] = await req.db.query(
    `SELECT us.id AS user_id, us.full_name AS person,
       (SELECT COUNT(*) FROM call_plans p WHERE p.user_id = us.id AND p.plan_date BETWEEN ? AND ?) AS planned,
       (SELECT COUNT(*) FROM call_plans p WHERE p.user_id = us.id AND p.plan_date BETWEEN ? AND ?
          AND EXISTS (SELECT 1 FROM dcr_visits v WHERE v.user_id = p.user_id AND v.doctor_id = p.doctor_id AND v.visit_date = p.plan_date)) AS planned_done,
       (SELECT COUNT(*) FROM dcr_visits v WHERE v.user_id = us.id AND v.visit_date BETWEEN ? AND ?) AS total_visits,
       (SELECT COUNT(*) FROM attendance a WHERE a.user_id = us.id AND a.work_date BETWEEN ? AND ? AND a.status IN ('Present','Half Day')) AS days_worked
     FROM users us WHERE us.status = 'active' AND us.role <> 'admin' ${u.sql} ORDER BY us.full_name`,
    [from, to, from, to, from, to, from, to, ...u.args]);
  const data = rows.map((r) => ({ ...r, planned: +r.planned, planned_done: +r.planned_done, total_visits: +r.total_visits, days_worked: +r.days_worked,
    unplanned: Math.max(0, +r.total_visits - +r.planned_done), compliance_pct: +r.planned ? Math.round((+r.planned_done / +r.planned) * 100) : null }));
  out(req, res, 'compliance', ['person', 'planned', 'planned_done', 'compliance_pct', 'unplanned', 'total_visits', 'days_worked'].map((key) => ({ key, label: key.replace(/_/g, ' ') })), data);
});

// One row per person for a month: the manager's overview.
router.get('/reports/team-summary', async (req, res) => {
  const m = monthStr.safeParse(req.query.month || todayIST().slice(0, 7));
  if (!m.success) return bad(res, m);
  const s = await scope(req); if (s.error) return res.status(403).json({ error: s.error });
  const u = inClause(s.ids, 'us.id');
  const mo = m.data;
  const [rows] = await req.db.query(
    `SELECT us.id AS user_id, us.full_name AS person, us.role,
       (SELECT COUNT(*) FROM dcr_visits v WHERE v.user_id = us.id AND DATE_FORMAT(v.visit_date,'%Y-%m') = ?) AS visits,
       (SELECT COUNT(DISTINCT v.doctor_id) FROM dcr_visits v WHERE v.user_id = us.id AND DATE_FORMAT(v.visit_date,'%Y-%m') = ?) AS doctors_covered,
       (SELECT COUNT(*) FROM attendance a WHERE a.user_id = us.id AND DATE_FORMAT(a.work_date,'%Y-%m') = ? AND a.status IN ('Present','Half Day')) AS days_worked,
       (SELECT COALESCE(SUM(e.amount),0) FROM expenses e WHERE e.user_id = us.id AND e.status = 'Approved' AND DATE_FORMAT(e.expense_date,'%Y-%m') = ?) AS expenses_approved,
       (SELECT COUNT(*) FROM rcpa_entries r WHERE r.user_id = us.id AND DATE_FORMAT(r.entry_date,'%Y-%m') = ?) AS rcpa_entries,
       (SELECT COALESCE(SUM(t.target_value),0) FROM targets t WHERE t.user_id = us.id AND DATE_FORMAT(t.month,'%Y-%m') = ?) AS target_value,
       (SELECT COALESCE(SUM(t.achieved_value),0) FROM targets t WHERE t.user_id = us.id AND DATE_FORMAT(t.month,'%Y-%m') = ?) AS achieved_value
     FROM users us WHERE us.status = 'active' AND us.role <> 'admin' ${u.sql} ORDER BY us.full_name`, [mo, mo, mo, mo, mo, mo, mo, ...u.args]);
  const data = rows.map((r) => ({ ...r, visits: +r.visits, doctors_covered: +r.doctors_covered, days_worked: +r.days_worked, rcpa_entries: +r.rcpa_entries,
    expenses_approved: +r.expenses_approved, target_value: +r.target_value, achieved_value: +r.achieved_value,
    achievement_pct: +r.target_value ? Math.round((+r.achieved_value / +r.target_value) * 100) : null }));
  out(req, res, `team-summary-${mo}`, ['person', 'visits', 'doctors_covered', 'days_worked', 'rcpa_entries', 'expenses_approved', 'target_value', 'achieved_value', 'achievement_pct'].map((key) => ({ key, label: key.replace(/_/g, ' ') })), data);
});

export default router;
