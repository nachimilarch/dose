import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireWritableSubscription } from '../middleware/auth.js';
import { todayIST, monthStr, dateStr, bad, scope, inClause, visibleIds } from '../lib/access.js';
import { requireAddon } from '../middleware/addons.js';

/** RCPA (retail chemist prescription audit): per doctor + chemist + product, own vs competitor prescriptions. */
const router = Router();
router.use(requireAuth, requireWritableSubscription);
router.use('/rcpa', requireAddon('insights')); // Growth feature

// Doctors planned for today (or ?date=), each with linked chemists and whether an RCPA was already filed.
router.get('/rcpa/today-plan', async (req, res) => {
  const date = dateStr.safeParse(req.query.date || todayIST());
  if (!date.success) return bad(res, date);
  const [docs] = await req.db.query(
    `SELECT d.id, d.name, d.category, d.area FROM call_plans p JOIN doctors d ON d.id = p.doctor_id
      WHERE p.user_id = ? AND p.plan_date = ? ORDER BY d.name`, [req.user.id, date.data]);
  if (!docs.length) return res.json({ date: date.data, doctors: [] });
  const ids = docs.map((d) => d.id);
  const [links] = await req.db.query(
    `SELECT dc.doctor_id, c.id, c.name, c.address, c.phone FROM doctor_chemists dc JOIN chemists c ON c.id = dc.chemist_id
       JOIN chemist_assignments ca ON ca.chemist_id = c.id AND ca.user_id = ? WHERE dc.doctor_id IN (?) AND c.is_active = 1 ORDER BY c.name`, [req.user.id, ids]);
  const [done] = await req.db.query('SELECT DISTINCT doctor_id FROM rcpa_entries WHERE user_id = ? AND entry_date = ? AND doctor_id IN (?)', [req.user.id, date.data, ids]);
  const doneSet = new Set(done.map((x) => x.doctor_id));
  res.json({ date: date.data, doctors: docs.map((d) => ({ ...d, chemists: links.filter((l) => l.doctor_id === d.id).map(({ doctor_id, ...c }) => c), hasRcpa: doneSet.has(d.id) })) });
});

// Add a chemist on the spot: creates it, assigns it to the rep and links it to the doctor.
router.post('/rcpa/chemists', async (req, res) => {
  const p = z.object({ doctorId: z.number().int().positive(), name: z.string().trim().min(2).max(150), address: z.string().trim().max(255).optional(), phone: z.string().trim().max(20).optional() }).safeParse(req.body);
  if (!p.success) return bad(res, p);
  const [[a]] = await req.db.query('SELECT 1 AS ok FROM doctor_assignments WHERE doctor_id = ? AND user_id = ?', [p.data.doctorId, req.user.id]);
  if (!a) return res.status(403).json({ error: 'That doctor is not assigned to you' });
  const [[existing]] = await req.db.query(
    'SELECT c.id FROM chemists c JOIN chemist_assignments ca ON ca.chemist_id = c.id AND ca.user_id = ? WHERE c.name = ? LIMIT 1', [req.user.id, p.data.name]);
  let id = existing?.id;
  if (!id) {
    const [r] = await req.db.query('INSERT INTO chemists (name, address, phone) VALUES (?,?,?)', [p.data.name, p.data.address || null, p.data.phone || null]);
    id = r.insertId;
    await req.db.query('INSERT INTO chemist_assignments (chemist_id, user_id) VALUES (?,?)', [id, req.user.id]);
  }
  await req.db.query('INSERT IGNORE INTO doctor_chemists (doctor_id, chemist_id) VALUES (?,?)', [p.data.doctorId, id]);
  res.status(201).json({ id, name: p.data.name });
});

const comp = z.string().trim().max(150).optional();
const rx = z.number().int().min(0).max(100000).default(0);
const entrySchema = z.object({
  date: dateStr, doctorId: z.number().int().positive(), chemistId: z.number().int().positive(), productId: z.number().int().positive(),
  ownRx: rx, comp1Name: comp, comp1Company: comp, comp1Rx: rx, comp2Name: comp, comp2Rx: rx, comp3Name: comp, comp3Rx: rx,
  schemeGiven: z.string().trim().max(255).optional(), remarks: z.string().trim().max(500).optional(),
});

router.post('/rcpa', async (req, res) => {
  const p = entrySchema.safeParse(req.body);
  if (!p.success) return bad(res, p);
  const d = p.data;
  if (d.date > todayIST()) return res.status(400).json({ error: 'The date cannot be in the future' });
  const [[ok]] = await req.db.query(
    `SELECT (SELECT COUNT(*) FROM doctor_assignments WHERE doctor_id = ? AND user_id = ?) AS doc,
            (SELECT COUNT(*) FROM chemist_assignments WHERE chemist_id = ? AND user_id = ?) AS chem,
            (SELECT COUNT(*) FROM products WHERE id = ? AND is_active = 1) AS prod`, [d.doctorId, req.user.id, d.chemistId, req.user.id, d.productId]);
  if (!ok.doc) return res.status(403).json({ error: 'That doctor is not assigned to you' });
  if (!ok.chem) return res.status(403).json({ error: 'That chemist is not assigned to you' });
  if (!ok.prod) return res.status(400).json({ error: 'Choose an active product' });
  const total = d.ownRx + d.comp1Rx + d.comp2Rx + d.comp3Rx;
  const share = total > 0 ? Math.round((d.ownRx / total) * 100) : 0;
  const [r] = await req.db.query(
    `INSERT INTO rcpa_entries (user_id, entry_date, doctor_id, chemist_id, product_id, own_rx, comp1_name, comp1_company, comp1_rx, comp2_name, comp2_rx, comp3_name, comp3_rx, market_share_pct, scheme_given, remarks)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [req.user.id, d.date, d.doctorId, d.chemistId, d.productId, d.ownRx, d.comp1Name || null, d.comp1Company || null, d.comp1Rx, d.comp2Name || null, d.comp2Rx, d.comp3Name || null, d.comp3Rx, share, d.schemeGiven || null, d.remarks || null]);
  res.status(201).json({ id: r.insertId, marketSharePct: share });
});

router.get('/rcpa', async (req, res) => {
  const s = await scope(req);
  if (s.error) return res.status(403).json({ error: s.error });
  const u = inClause(s.ids, 'r.user_id');
  let sql = '', args = [];
  if (req.query.month) { const m = monthStr.safeParse(req.query.month); if (!m.success) return bad(res, m); sql = " AND DATE_FORMAT(r.entry_date, '%Y-%m') = ?"; args = [m.data]; }
  const [rows] = await req.db.query(
    `SELECT r.id, r.user_id, us.full_name AS user_name, r.entry_date, d.name AS doctor_name, c.name AS chemist_name, p.name AS product_name,
            r.own_rx, r.comp1_name, r.comp1_company, r.comp1_rx, r.comp2_name, r.comp2_rx, r.comp3_name, r.comp3_rx, r.market_share_pct, r.scheme_given, r.remarks
       FROM rcpa_entries r JOIN users us ON us.id = r.user_id JOIN doctors d ON d.id = r.doctor_id JOIN chemists c ON c.id = r.chemist_id JOIN products p ON p.id = r.product_id
      WHERE 1=1 ${u.sql} ${sql} ORDER BY r.entry_date DESC, r.id DESC LIMIT ?`,
    [...u.args, ...args, Math.min(Number(req.query.limit) || 100, 1000)]);
  res.json(rows);
});

// Product-wise totals, plus per-person totals for managers.
router.get('/rcpa/summary', async (req, res) => {
  const m = monthStr.safeParse(req.query.month || todayIST().slice(0, 7));
  if (!m.success) return bad(res, m);
  const s = await scope(req);
  if (s.error) return res.status(403).json({ error: s.error });
  const u = inClause(s.ids, 'r.user_id');
  const [products] = await req.db.query(
    `SELECT p.id AS product_id, p.name AS product_name, SUM(r.own_rx) AS own_rx, SUM(r.own_rx + r.comp1_rx + r.comp2_rx + r.comp3_rx) AS total_rx,
            ROUND(AVG(r.market_share_pct)) AS avg_share, COUNT(*) AS entries
       FROM rcpa_entries r JOIN products p ON p.id = r.product_id
      WHERE DATE_FORMAT(r.entry_date, '%Y-%m') = ? ${u.sql} GROUP BY p.id, p.name ORDER BY own_rx DESC`, [m.data, ...u.args]);
  const [people] = await req.db.query(
    `SELECT us.id AS user_id, us.full_name AS user_name, COUNT(*) AS entries, SUM(r.own_rx) AS own_rx, ROUND(AVG(r.market_share_pct)) AS avg_share
       FROM rcpa_entries r JOIN users us ON us.id = r.user_id
      WHERE DATE_FORMAT(r.entry_date, '%Y-%m') = ? ${u.sql} GROUP BY us.id, us.full_name ORDER BY entries DESC`, [m.data, ...u.args]);
  res.json({ month: m.data, products: products.map(num), people: people.map(num) });
});
const num = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'string' && /^\d+(\.\d+)?$/.test(v) && !/name/.test(k) ? Number(v) : v]));

export default router;
