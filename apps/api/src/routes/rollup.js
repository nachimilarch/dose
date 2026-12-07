import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole, requireWritableSubscription } from '../middleware/auth.js';
import { requireAddon } from '../middleware/addons.js';
import { todayIST, monthStr, bad, scope, inClause, sendCsv } from '../lib/access.js';
import { num, r2 } from '../lib/books.js';

/**
 * Roll-up dashboards (by area, region, zone or manager) with trend against the same days of last month,
 * and a simple incentive calculation from target achievement. Growth plan.
 */
const router = Router();
router.use(['/rollup', '/territories', '/incentives', '/incentive-slabs'], requireAuth, requireWritableSubscription, requireAddon('insights'));
const manager = requireRole('admin', 'L3', 'L2');
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);
const trend = (now, before) => (before ? Math.round(((now - before) / before) * 1000) / 10 : now ? 100 : 0);

// ---- who sits in which area / region / zone ----
router.get('/territories', manager, async (req, res) => {
  const s = await scope(req);
  if (s.error) return res.status(403).json({ error: s.error });
  const u = inClause(s.ids, 'u.id');
  const [rows] = await req.db.query(`SELECT u.id, u.full_name, u.role, u.area, u.region, u.zone FROM users u WHERE u.status = 'active' AND u.role <> 'admin' ${u.sql} ORDER BY u.full_name`, u.args);
  res.json(rows);
});
router.put('/territories', requireRole('admin'), async (req, res) => {
  const text = z.string().trim().max(80).nullable().transform((v) => v || null);
  const p = z.object({ rows: z.array(z.object({ userId: z.number().int().positive(), area: text, region: text, zone: text })).min(1).max(1000) }).safeParse(req.body);
  if (!p.success) return bad(res, p);
  for (const r of p.data.rows) await req.db.query("UPDATE users SET area = ?, region = ?, zone = ? WHERE id = ? AND role <> 'admin'", [r.area, r.region, r.zone, r.userId]);
  res.json({ ok: true, updated: p.data.rows.length });
});

/** Everything the dashboards need about each person for [from, to]. */
async function figures(db, ids, from, to, month) {
  const where = (col) => `${col} BETWEEN ? AND ?`;
  const [rows] = await db.query(
    `SELECT u.id, u.full_name, u.role, u.area, u.region, u.zone,
        (SELECT m.full_name FROM user_managers um JOIN users m ON m.id = um.manager_id WHERE um.user_id = u.id ORDER BY um.manager_id LIMIT 1) AS manager_name,
        (SELECT COUNT(*) FROM dcr_visits v WHERE v.user_id = u.id AND ${where('v.visit_date')}) AS calls,
        (SELECT COUNT(*) FROM chemist_visits v WHERE v.user_id = u.id AND ${where('v.visit_date')}) AS chemist_calls,
        (SELECT COUNT(*) FROM attendance a WHERE a.user_id = u.id AND ${where('a.work_date')} AND a.status IN ('Present','Half Day')) AS days_worked,
        (SELECT COALESCE(SUM(o.total_value),0) FROM chemist_orders o WHERE o.user_id = u.id AND o.status = 'Placed' AND ${where('o.order_date')}) AS order_value,
        (SELECT COALESCE(SUM(e.amount),0) FROM expenses e WHERE e.user_id = u.id AND e.status = 'Approved' AND ${where('e.expense_date')}) AS expenses,
        (SELECT COALESCE(SUM(t.target_value),0) FROM targets t WHERE t.user_id = u.id AND DATE_FORMAT(t.month,'%Y-%m') = ?) AS target_value,
        (SELECT COALESCE(SUM(t.achieved_value),0) FROM targets t WHERE t.user_id = u.id AND DATE_FORMAT(t.month,'%Y-%m') = ?) AS achieved_value
       FROM users u WHERE u.status = 'active' AND u.role <> 'admin' ${ids ? 'AND u.id IN (?)' : ''} ORDER BY u.full_name`,
    [from, to, from, to, from, to, from, to, from, to, month, month, ...(ids ? [ids] : [])]);
  const [cov] = await db.query(
    `SELECT a.user_id, COUNT(*) AS doctors,
            SUM(EXISTS(SELECT 1 FROM dcr_visits v WHERE v.doctor_id = d.id AND DATE_FORMAT(v.visit_date,'%Y-%m') = ?)) AS covered
       FROM doctor_assignments a JOIN doctors d ON d.id = a.doctor_id AND d.is_active = 1 LEFT JOIN call_frequency cf ON cf.category = UPPER(TRIM(d.category))
      WHERE COALESCE(d.visits_per_month, cf.visits_per_month) > 0 GROUP BY a.user_id`, [month]);
  const c = new Map(cov.map((r) => [r.user_id, r]));
  return rows.map((r) => ({
    userId: r.id, name: r.full_name, role: r.role, area: r.area, region: r.region, zone: r.zone, manager: r.manager_name,
    calls: num(r.calls), chemistCalls: num(r.chemist_calls), daysWorked: num(r.days_worked), orderValue: num(r.order_value), expenses: num(r.expenses),
    targetValue: num(r.target_value), achievedValue: num(r.achieved_value), doctors: num(c.get(r.id)?.doctors), covered: num(c.get(r.id)?.covered),
  }));
}

const GROUP_KEY = { area: (r) => r.area, region: (r) => r.region, zone: (r) => r.zone, manager: (r) => r.manager };
const sum = (list, k) => r2(list.reduce((s, r) => s + r[k], 0));

router.get('/rollup', manager, async (req, res) => {
  const q = z.object({ month: monthStr.default(todayIST().slice(0, 7)), level: z.enum(['area', 'region', 'zone', 'manager']).default('area') }).safeParse(req.query);
  if (!q.success) return bad(res, q);
  const s = await scope(req);
  if (s.error) return res.status(403).json({ error: s.error });
  const { month, level } = q.data;
  const [y, mo] = month.split('-').map(Number);
  const dim = new Date(y, mo, 0).getDate();
  const today = todayIST();
  // This month so far against the same days of last month (the whole month when looking at a past month).
  const upTo = today.slice(0, 7) === month ? Number(today.slice(8)) : month < today.slice(0, 7) ? dim : 0;
  const prevMonth = mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, '0')}`;
  const prevDim = new Date(mo === 1 ? y - 1 : y, mo === 1 ? 12 : mo - 1, 0).getDate();
  const pad = (n) => String(n).padStart(2, '0');
  const now = await figures(req.db, s.ids, `${month}-01`, `${month}-${pad(upTo || dim)}`, month);
  const before = await figures(req.db, s.ids, `${prevMonth}-01`, `${prevMonth}-${pad(Math.min(upTo || dim, prevDim))}`, prevMonth);
  const prev = new Map(before.map((r) => [r.userId, r]));

  const label = (r) => GROUP_KEY[level](r) || (level === 'manager' ? 'No manager' : `No ${level}`);
  const build = (list) => {
    const pv = list.map((r) => prev.get(r.userId)).filter(Boolean);
    const o = { reps: list.length, calls: sum(list, 'calls'), chemistCalls: sum(list, 'chemistCalls'), daysWorked: sum(list, 'daysWorked'), orderValue: sum(list, 'orderValue'), expenses: sum(list, 'expenses'),
      targetValue: sum(list, 'targetValue'), achievedValue: sum(list, 'achievedValue'), doctors: sum(list, 'doctors'), covered: sum(list, 'covered') };
    o.achievementPct = pct(o.achievedValue, o.targetValue);
    o.coveragePct = pct(o.covered, o.doctors);
    o.callsPerDay = o.daysWorked ? r2(o.calls / o.daysWorked) : 0;
    o.previous = { calls: sum(pv, 'calls'), chemistCalls: sum(pv, 'chemistCalls'), daysWorked: sum(pv, 'daysWorked'), orderValue: sum(pv, 'orderValue') };
    o.trend = { calls: trend(o.calls, o.previous.calls), orderValue: trend(o.orderValue, o.previous.orderValue), daysWorked: trend(o.daysWorked, o.previous.daysWorked) };
    return o;
  };
  const names = [...new Set(now.map(label))].sort((a, b) => a.localeCompare(b));
  const groups = names.map((n) => ({ name: n, ...build(now.filter((r) => label(r) === n)) }))
    .sort((a, b) => (b.achievementPct ?? -1) - (a.achievementPct ?? -1) || b.orderValue - a.orderValue)
    .map((g, i) => ({ ...g, rank: i + 1 }));
  const reps = now.map((r) => ({ ...r, group: label(r), ...(() => { const o = build([r]); return { achievementPct: o.achievementPct, coveragePct: o.coveragePct, callsPerDay: o.callsPerDay, trend: o.trend }; })() }))
    .sort((a, b) => (b.achievementPct ?? -1) - (a.achievementPct ?? -1) || b.calls - a.calls);
  const body = { month, level, throughDay: upTo || dim, total: build(now), groups, reps };
  if (req.query.format === 'csv') {
    const cols = [['name', 'Group'], ['reps', 'Reps'], ['calls', 'Doctor calls'], ['chemistCalls', 'Chemist calls'], ['daysWorked', 'Days worked'], ['orderValue', 'Order value'], ['targetValue', 'Target'], ['achievedValue', 'Achieved'], ['achievementPct', 'Achievement %'], ['coveragePct', 'Coverage %'], ['rank', 'Rank']];
    return sendCsv(res, `rollup-${level}-${month}.csv`, cols.map(([key, label2]) => ({ key, label: label2 })), groups);
  }
  res.json(body);
});

// ---- incentives ----
router.get('/incentive-slabs', async (req, res) => {
  const [rows] = await req.db.query('SELECT min_pct, rate_pct, fixed_amount FROM incentive_slabs ORDER BY min_pct');
  res.json(rows.map((r) => ({ minPct: num(r.min_pct), ratePct: num(r.rate_pct), fixedAmount: num(r.fixed_amount) })));
});
router.put('/incentive-slabs', requireRole('admin'), async (req, res) => {
  const p = z.object({ slabs: z.array(z.object({ minPct: z.number().min(0).max(1000), ratePct: z.number().min(0).max(100), fixedAmount: z.number().min(0).max(10_000_000).default(0) })).max(12) }).safeParse(req.body);
  if (!p.success) return bad(res, p);
  const keys = p.data.slabs.map((x) => x.minPct);
  if (new Set(keys).size !== keys.length) return res.status(400).json({ error: 'Two slabs start at the same achievement' });
  const conn = await req.db.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query('DELETE FROM incentive_slabs');
    if (p.data.slabs.length) await conn.query('INSERT INTO incentive_slabs (min_pct, rate_pct, fixed_amount) VALUES ?', [p.data.slabs.map((x) => [x.minPct, x.ratePct, x.fixedAmount])]);
    await conn.commit();
  } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
  res.json({ ok: true });
});

router.get('/incentives', async (req, res) => {
  const m = monthStr.safeParse(req.query.month || todayIST().slice(0, 7));
  if (!m.success) return bad(res, m);
  const s = await scope(req);
  if (s.error) return res.status(403).json({ error: s.error });
  const month = m.data;
  const [slabs] = await req.db.query('SELECT min_pct, rate_pct, fixed_amount FROM incentive_slabs ORDER BY min_pct DESC');
  const list = await figures(req.db, s.ids, `${month}-01`, `${month}-31`, month);
  const rows = list.filter((r) => r.targetValue > 0).map((r) => {
    const ach = pct(r.achievedValue, r.targetValue);
    const slab = slabs.find((x) => ach >= num(x.min_pct));
    const incentive = slab ? r2((r.achievedValue * num(slab.rate_pct)) / 100 + num(slab.fixed_amount)) : 0;
    return { userId: r.userId, name: r.name, targetValue: r.targetValue, achievedValue: r.achievedValue, achievementPct: ach, slab: slab ? { minPct: num(slab.min_pct), ratePct: num(slab.rate_pct), fixedAmount: num(slab.fixed_amount) } : null, incentive };
  });
  const out = { month, slabsSet: slabs.length > 0, total: r2(rows.reduce((t, r) => t + r.incentive, 0)), rows };
  if (req.query.format === 'csv') return sendCsv(res, `incentives-${month}.csv`, [['name', 'Rep'], ['targetValue', 'Target'], ['achievedValue', 'Achieved'], ['achievementPct', 'Achievement %'], ['incentive', 'Incentive (INR)']].map(([key, label]) => ({ key, label })), rows);
  res.json(out);
});

export default router;
