import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireWritableSubscription } from '../middleware/auth.js';
import { requireAddon } from '../middleware/addons.js';
import { todayIST, dateStr, monthStr, bad, scope, inClause, managesUser } from '../lib/access.js';
import { tx, BookError } from '../lib/books.js';

/** Secondary sales (what stockists sold on): entered per rep and product; their monthly total becomes the "achieved" figure on targets. */
const router = Router();
router.use('/secondary-sales', requireAuth, requireAddon('insights')); // Growth: targets against achievement
router.use(requireAuth, requireWritableSubscription);

export async function recompute(conn, userId, productId, month) {
  const [[t]] = await conn.query("SELECT COALESCE(SUM(qty),0) AS q, COALESCE(SUM(value),0) AS v FROM secondary_sales WHERE user_id = ? AND product_id = ? AND DATE_FORMAT(sale_date,'%Y-%m') = ?", [userId, productId, month]);
  await conn.query(
    `INSERT INTO targets (user_id, product_id, month, achieved_qty, achieved_value) VALUES (?,?,?,?,?)
     ON DUPLICATE KEY UPDATE achieved_qty = VALUES(achieved_qty), achieved_value = VALUES(achieved_value)`, [userId, productId, `${month}-01`, t.q, t.v]);
}

router.post('/secondary-sales', async (req, res) => {
  const p = z.object({ productId: z.number().int().positive(), date: dateStr.optional(), qty: z.number().int().min(1).max(10_000_000), value: z.number().min(0).max(1_000_000_000).default(0), userId: z.number().int().positive().optional() }).safeParse(req.body);
  if (!p.success) return bad(res, p);
  const owner = p.data.userId ?? req.user.id, date = p.data.date || todayIST();
  if (owner !== req.user.id && !(await managesUser(req, owner))) return res.status(403).json({ error: 'You can only enter sales for yourself or your team' });
  if (date > todayIST()) return res.status(400).json({ error: 'The date cannot be in the future' });
  const id = await tx(req.db, async (conn) => {
    const [[prod]] = await conn.query('SELECT id FROM products WHERE id = ? AND is_active = 1', [p.data.productId]);
    if (!prod) throw new BookError('Choose an active product');
    const [r] = await conn.query('INSERT INTO secondary_sales (user_id, product_id, sale_date, qty, value, created_by) VALUES (?,?,?,?,?,?)', [owner, p.data.productId, date, p.data.qty, p.data.value, req.user.id]);
    await recompute(conn, owner, p.data.productId, date.slice(0, 7));
    return r.insertId;
  });
  res.status(201).json({ id });
});

router.get('/secondary-sales', async (req, res) => {
  const m = monthStr.safeParse(req.query.month || todayIST().slice(0, 7));
  if (!m.success) return bad(res, m);
  const s = await scope(req);
  if (s.error) return res.status(403).json({ error: s.error });
  const u = inClause(s.ids, 'ss.user_id');
  const [rows] = await req.db.query(
    `SELECT ss.id, ss.order_id, ss.user_id, us.full_name AS user_name, ss.sale_date, p.name AS product_name, ss.qty, ss.value
       FROM secondary_sales ss JOIN users us ON us.id = ss.user_id JOIN products p ON p.id = ss.product_id
      WHERE DATE_FORMAT(ss.sale_date,'%Y-%m') = ? ${u.sql} ORDER BY ss.sale_date DESC, ss.id DESC LIMIT 1000`, [m.data, ...u.args]);
  res.json(rows.map((r) => ({ ...r, value: Number(r.value) })));
});

router.delete('/secondary-sales/:id', async (req, res) => {
  await tx(req.db, async (conn) => {
    const [[r]] = await conn.query('SELECT id, user_id, product_id, sale_date, order_id FROM secondary_sales WHERE id = ? FOR UPDATE', [Number(req.params.id)]);
    if (!r) throw new BookError('Entry not found', 404);
    if (r.order_id) throw new BookError('This line came from a chemist order. Cancel the order instead.', 409);
    if (r.user_id !== req.user.id && !(await managesUser(req, r.user_id))) throw new BookError('Not allowed', 403);
    await conn.query('DELETE FROM secondary_sales WHERE id = ?', [r.id]);
    await recompute(conn, r.user_id, r.product_id, String(r.sale_date).slice(0, 7));
  });
  res.json({ ok: true });
});

export default router;
