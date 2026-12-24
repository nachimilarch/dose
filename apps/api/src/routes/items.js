import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole, requireWritableSubscription } from '../middleware/auth.js';
import { todayIST, dateStr, bad, scope, inClause, range, managesUser, sendCsv } from '../lib/access.js';
import { tx, BookError } from '../lib/books.js';
import { notify } from '../notify/notify.js';
import { checkSampleLimit, fyRange, DRUG_KEY, SAMPLE_PACKS_PER_YEAR, SAMPLE_SALES_PCT, REMINDER_MAX_VALUE } from '../lib/ucpmp.js';

/**
 * Samples, gifts and literature: what exists, what each rep holds, requests for more (a manager approves),
 * and what was given in each doctor call (recorded by POST /visits, which uses giveItems below).
 */
const router = Router();
router.use(['/items'], requireAuth, requireWritableSubscription);
const manager = requireRole('admin', 'L3', 'L2');

const KINDS = ['sample', 'gift', 'literature'];

/** Moves stock for one rep inside an open transaction. Negative moves are refused when the rep does not hold enough. */
export async function moveStock(conn, userId, itemId, delta, kind, { visitId = null, note = null, by = null } = {}) {
  await conn.query('INSERT INTO item_stock (user_id, item_id, qty) VALUES (?,?,0) ON DUPLICATE KEY UPDATE qty = qty', [userId, itemId]);
  const [[row]] = await conn.query('SELECT qty FROM item_stock WHERE user_id = ? AND item_id = ? FOR UPDATE', [userId, itemId]);
  if (row.qty + delta < 0) {
    const [[it]] = await conn.query('SELECT name FROM items WHERE id = ?', [itemId]);
    throw new BookError(`Not enough stock of ${it?.name ?? 'that item'}: you hold ${row.qty}, need ${-delta}.`, 409, { code: 'INSUFFICIENT_STOCK', shortfall: { itemId, have: row.qty, need: -delta } });
  }
  await conn.query('UPDATE item_stock SET qty = qty + ? WHERE user_id = ? AND item_id = ?', [delta, userId, itemId]);
  await conn.query('INSERT INTO item_moves (user_id, item_id, qty, kind, visit_id, note, created_by) VALUES (?,?,?,?,?,?,?)', [userId, itemId, delta, kind, visitId, note, by ?? userId]);
}

/** Records what a rep handed over in a call and takes it out of their stock. `items` = [{itemId, qty}], already validated.
 * Returns UCPMP warnings (see lib/ucpmp.js). */
export async function giveItems(conn, userId, visitId, items, { doctorId, date }) {
  const merged = new Map();
  for (const i of items) merged.set(i.itemId, (merged.get(i.itemId) || 0) + i.qty);
  const ids = [...merged.keys()].sort((a, b) => a - b); // a fixed order, so two calls never wait on each other's locks
  if (!ids.length) return [];
  const [found] = await conn.query('SELECT id FROM items WHERE id IN (?) AND is_active = 1', [ids]);
  if (found.length !== ids.length) throw new BookError('Unknown or inactive item in the list of samples, gifts or literature');
  const warnings = await checkSampleLimit(conn, doctorId, date, merged);
  for (const id of ids) {
    const qty = merged.get(id);
    await moveStock(conn, userId, id, -qty, 'visit', { visitId });
    await conn.query('INSERT INTO dcr_visit_items (visit_id, item_id, qty) VALUES (?,?,?)', [visitId, id, qty]);
  }
  return warnings;
}

// ---- the catalogue ----
router.get('/items', async (req, res) => {
  const all = req.user.role === 'admin' && req.query.all === '1';
  const [rows] = await req.db.query(
    `SELECT i.id, i.kind, i.name, i.product_id, p.name AS product_name, i.unit_value, i.is_active FROM items i LEFT JOIN products p ON p.id = i.product_id
      ${all ? '' : 'WHERE i.is_active = 1'} ORDER BY FIELD(i.kind, 'sample','gift','literature'), i.name`);
  res.json(rows.map((r) => ({ ...r, unit_value: r.unit_value == null ? null : Number(r.unit_value), is_active: !!r.is_active })));
});

// What one costs the company. Needed for the yearly UCPMP disclosure; a brand reminder may not be worth more than Rs 1,000.
const unitValue = z.number().min(0).max(1_000_000).nullable().optional();
const tooDear = (kind, value) => (kind === 'gift' && value > REMINDER_MAX_VALUE ? `UCPMP 2024 allows brand reminders worth up to Rs ${REMINDER_MAX_VALUE} each. This one is above that.` : null);
const itemSchema = z.object({ unitValue, kind: z.enum(KINDS), name: z.string().trim().min(2).max(150), productId: z.number().int().positive().nullable().optional() });
router.post('/items', requireRole('admin'), async (req, res) => {
  const p = itemSchema.safeParse(req.body);
  if (!p.success) return bad(res, p);
  const dear = tooDear(p.data.kind, p.data.unitValue);
  if (dear) return res.status(400).json({ error: dear });
  if (p.data.productId) {
    const [[pr]] = await req.db.query('SELECT id FROM products WHERE id = ?', [p.data.productId]);
    if (!pr) return res.status(404).json({ error: 'Product not found' });
  }
  try {
    const [r] = await req.db.query('INSERT INTO items (kind, name, product_id, unit_value) VALUES (?,?,?,?)', [p.data.kind, p.data.name, p.data.productId ?? null, p.data.unitValue ?? null]);
    res.status(201).json({ id: r.insertId });
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: `There is already a ${p.data.kind} called "${p.data.name}"` });
    throw e;
  }
});
router.patch('/items/:id', requireRole('admin'), async (req, res) => {
  const p = z.object({ name: z.string().trim().min(2).max(150).optional(), isActive: z.boolean().optional(), unitValue }).safeParse(req.body);
  if (!p.success) return bad(res, p);
  if (p.data.unitValue !== undefined) {
    const [[it]] = await req.db.query('SELECT kind FROM items WHERE id = ?', [Number(req.params.id)]);
    const dear = tooDear(it?.kind, p.data.unitValue);
    if (dear) return res.status(400).json({ error: dear });
    await req.db.query('UPDATE items SET unit_value = ? WHERE id = ?', [p.data.unitValue, Number(req.params.id)]);
  }
  const [r] = await req.db.query('UPDATE items SET name = COALESCE(?, name), is_active = COALESCE(?, is_active) WHERE id = ?', [p.data.name ?? null, p.data.isActive == null ? null : +p.data.isActive, Number(req.params.id)]);
  if (!r.affectedRows) return res.status(404).json({ error: 'Item not found' });
  res.json({ ok: true });
});

// ---- balances ----
router.get('/items/stock', async (req, res) => {
  const s = await scope(req);
  if (s.error) return res.status(403).json({ error: s.error });
  const u = inClause(s.ids, 's.user_id');
  const [rows] = await req.db.query(
    `SELECT s.user_id, us.full_name AS user_name, s.item_id, i.kind, i.name AS item_name, s.qty
       FROM item_stock s JOIN items i ON i.id = s.item_id JOIN users us ON us.id = s.user_id
      WHERE i.is_active = 1 ${u.sql} ORDER BY us.full_name, i.kind, i.name`, u.args);
  res.json(rows);
});

// ---- issue (manager hands stock to a rep) and return ----
const moveSchema = z.object({ userId: z.number().int().positive(), itemId: z.number().int().positive(), qty: z.number().int().min(1).max(1_000_000), note: z.string().trim().max(255).optional() });
async function mayHandle(req, userId) {
  if (req.user.role === 'admin') return true;
  return managesUser(req, userId);
}
router.post('/items/issue', manager, async (req, res) => {
  const p = moveSchema.safeParse(req.body);
  if (!p.success) return bad(res, p);
  if (!(await mayHandle(req, p.data.userId))) return res.status(403).json({ error: 'You can only issue stock to people on your team' });
  await tx(req.db, async (conn) => {
    const [[it]] = await conn.query('SELECT id FROM items WHERE id = ? AND is_active = 1', [p.data.itemId]);
    if (!it) throw new BookError('Item not found', 404);
    await moveStock(conn, p.data.userId, p.data.itemId, p.data.qty, 'issue', { note: p.data.note ?? null, by: req.user.id });
  });
  await notify(req.db, p.data.userId, { kind: 'info', title: 'Stock issued', body: `${p.data.qty} added to your stock.`, link: '/items' });
  res.status(201).json({ ok: true });
});
router.post('/items/return', manager, async (req, res) => {
  const p = moveSchema.safeParse(req.body);
  if (!p.success) return bad(res, p);
  if (!(await mayHandle(req, p.data.userId))) return res.status(403).json({ error: 'You can only take stock back from people on your team' });
  await tx(req.db, (conn) => moveStock(conn, p.data.userId, p.data.itemId, -p.data.qty, 'return', { note: p.data.note ?? null, by: req.user.id }));
  res.json({ ok: true });
});

// ---- requests: the rep asks, the manager approves ----
router.post('/items/requests', async (req, res) => {
  const p = z.object({ itemId: z.number().int().positive(), qty: z.number().int().min(1).max(100000), note: z.string().trim().max(255).optional() }).safeParse(req.body);
  if (!p.success) return bad(res, p);
  const [[it]] = await req.db.query('SELECT id, name FROM items WHERE id = ? AND is_active = 1', [p.data.itemId]);
  if (!it) return res.status(404).json({ error: 'Item not found' });
  const [r] = await req.db.query('INSERT INTO item_requests (user_id, item_id, qty, note) VALUES (?,?,?,?)', [req.user.id, it.id, p.data.qty, p.data.note ?? null]);
  const [mgrs] = await req.db.query('SELECT manager_id FROM user_managers WHERE user_id = ?', [req.user.id]);
  await notify(req.db, mgrs.map((m) => m.manager_id), { kind: 'approval', title: 'Stock request', body: `${req.user.full_name} asked for ${p.data.qty} × ${it.name}.`, link: '/items' });
  res.status(201).json({ id: r.insertId });
});

router.get('/items/requests', async (req, res) => {
  const s = await scope(req);
  if (s.error) return res.status(403).json({ error: s.error });
  const u = inClause(s.ids, 'r.user_id');
  const st = ['Pending', 'Approved', 'Rejected'].includes(req.query.status) ? { sql: ' AND r.status = ?', args: [req.query.status] } : { sql: '', args: [] };
  const [rows] = await req.db.query(
    `SELECT r.id, r.user_id, us.full_name AS user_name, r.item_id, i.kind, i.name AS item_name, r.qty, r.note, r.status, r.created_at, r.decided_at
       FROM item_requests r JOIN users us ON us.id = r.user_id JOIN items i ON i.id = r.item_id
      WHERE 1=1 ${u.sql} ${st.sql} ORDER BY r.status = 'Pending' DESC, r.id DESC LIMIT 300`, [...u.args, ...st.args]);
  res.json(rows);
});

router.patch('/items/requests/:id/decision', manager, async (req, res) => {
  const p = z.object({ status: z.enum(['Approved', 'Rejected']), qty: z.number().int().min(1).max(100000).optional() }).safeParse(req.body);
  if (!p.success) return bad(res, p);
  const out = await tx(req.db, async (conn) => {
    const [[r]] = await conn.query('SELECT * FROM item_requests WHERE id = ? FOR UPDATE', [Number(req.params.id)]);
    if (!r) throw new BookError('Request not found', 404);
    if (!(await managesUser(req, r.user_id))) throw new BookError('Only their manager can decide this', 403);
    if (r.status !== 'Pending') throw new BookError(`Already ${r.status.toLowerCase()}`, 409);
    const qty = p.data.status === 'Approved' ? (p.data.qty ?? r.qty) : 0;
    if (qty) await moveStock(conn, r.user_id, r.item_id, qty, 'request', { note: `Request #${r.id}`, by: req.user.id });
    await conn.query('UPDATE item_requests SET status = ?, decided_by = ?, decided_at = NOW() WHERE id = ?', [p.data.status, req.user.id, r.id]);
    return { userId: r.user_id, qty };
  });
  await notify(req.db, out.userId, { kind: 'decision', title: `Stock request ${p.data.status.toLowerCase()}`, body: out.qty ? `${out.qty} added to your stock.` : 'Your stock request was rejected.', link: '/items' });
  res.json({ ok: true });
});

// ---- ledger and what was given where ----
router.get('/items/ledger', async (req, res) => {
  const s = await scope(req);
  if (s.error) return res.status(403).json({ error: s.error });
  const u = inClause(s.ids, 'm.user_id'), r = range(req.query, 'DATE(m.created_at)');
  const [rows] = await req.db.query(
    `SELECT m.id, m.user_id, us.full_name AS user_name, i.name AS item_name, i.kind AS item_kind, m.qty, m.kind, m.visit_id, m.note, m.created_at
       FROM item_moves m JOIN items i ON i.id = m.item_id JOIN users us ON us.id = m.user_id
      WHERE 1=1 ${u.sql} ${r.sql} ORDER BY m.id DESC LIMIT 500`, [...u.args, ...r.args]);
  res.json(rows);
});

/** Given per rep, item and doctor over a period (manager view of samples and gifts). */
router.get('/items/report', requireRole('admin', 'L3', 'L2'), async (req, res) => {
  const s = await scope(req);
  if (s.error) return res.status(403).json({ error: s.error });
  const u = inClause(s.ids, 'v.user_id'), r = range({ from: req.query.from || `${todayIST().slice(0, 7)}-01`, to: req.query.to }, 'v.visit_date');
  const [rows] = await req.db.query(
    `SELECT us.full_name AS user_name, d.name AS doctor_name, d.category, i.kind, i.name AS item_name, SUM(x.qty) AS qty, COUNT(*) AS calls
       FROM dcr_visit_items x JOIN dcr_visits v ON v.id = x.visit_id JOIN items i ON i.id = x.item_id
       JOIN users us ON us.id = v.user_id JOIN doctors d ON d.id = v.doctor_id
      WHERE 1=1 ${u.sql} ${r.sql} GROUP BY v.user_id, v.doctor_id, x.item_id ORDER BY us.full_name, d.name, i.name`, [...u.args, ...r.args]);
  if (req.query.format === 'csv') return sendCsv(res, 'items-given.csv', [{ key: 'user_name', label: 'Rep' }, { key: 'doctor_name', label: 'Doctor' }, { key: 'category', label: 'Class' }, { key: 'kind', label: 'Type' }, { key: 'item_name', label: 'Item' }, { key: 'qty', label: 'Quantity' }, { key: 'calls', label: 'Calls' }], rows);
  res.json(rows.map((x) => ({ ...x, qty: Number(x.qty) })));
});

/** The year's samples and brand reminders per doctor, for the UCPMP 2024 self-declaration: packs, value, who is over 12 packs of a drug, and the 2% cap. */
router.get('/items/ucpmp', requireRole('admin'), async (req, res) => {
  const y = fyRange(/^20\d\d$/.test(req.query.year || '') ? Number(req.query.year) : todayIST());
  const from = "FROM dcr_visit_items x JOIN dcr_visits v ON v.id = x.visit_id JOIN items i ON i.id = x.item_id LEFT JOIN products p ON p.id = i.product_id JOIN doctors d ON d.id = v.doctor_id JOIN users us ON us.id = v.user_id WHERE i.kind IN ('sample','gift') AND v.visit_date BETWEEN ? AND ?";
  if (req.query.format === 'csv' && req.query.detail === '1') { // one line per handover: product, doctor, quantity and date, the record clause 5.1 asks for
    const [rows] = await req.db.query(`SELECT DATE_FORMAT(v.visit_date, '%Y-%m-%d') AS date, d.name AS doctor, d.speciality, i.kind, COALESCE(p.name, '') AS product, i.name AS item, x.qty, i.unit_value, x.qty * i.unit_value AS value, us.full_name AS given_by ${from} ORDER BY v.visit_date, v.id`, [y.from, y.to]);
    return sendCsv(res, `ucpmp-${y.label}-handovers.csv`, [['date', 'Date'], ['doctor', 'Doctor'], ['speciality', 'Speciality'], ['kind', 'Type'], ['product', 'Product'], ['item', 'Item'], ['qty', 'Quantity'], ['unit_value', 'Value each (INR)'], ['value', 'Total value (INR)'], ['given_by', 'Given by']].map(([key, label]) => ({ key, label })),
      rows.map((r) => ({ ...r, kind: r.kind === 'gift' ? 'brand reminder' : r.kind })));
  }
  const [raw] = await req.db.query(
    `SELECT v.doctor_id, MAX(d.name) AS doctor, i.kind, ${DRUG_KEY} AS k, COALESCE(MAX(p.name), MAX(i.name)) AS item, SUM(x.qty) AS qty, SUM(x.qty * i.unit_value) AS value, SUM(i.unit_value IS NULL) AS unvalued, MAX(i.unit_value) AS dearest
       ${from} GROUP BY v.doctor_id, i.kind, k ORDER BY doctor, i.kind DESC, item`, [y.from, y.to]);
  const rows = raw.map((r) => ({ doctorId: r.doctor_id, doctor: r.doctor, kind: r.kind, item: r.item, qty: Number(r.qty), value: Number(r.value || 0), valueMissing: Number(r.unvalued) > 0,
    over: r.kind === 'sample' ? Number(r.qty) > SAMPLE_PACKS_PER_YEAR : Number(r.dearest || 0) > REMINDER_MAX_VALUE }));
  if (req.query.format === 'csv') return sendCsv(res, `ucpmp-${y.label}.csv`, [['doctor', 'Doctor'], ['kind', 'Type'], ['item', 'Product or item'], ['qty', 'Quantity'], ['value', 'Value (INR)'], ['over', 'Over the UCPMP limit'], ['valueMissing', 'Value missing']].map(([key, label]) => ({ key, label })),
    rows.map((r) => ({ ...r, kind: r.kind === 'gift' ? 'brand reminder' : r.kind, over: r.over ? 'Yes' : 'No', valueMissing: r.valueMissing ? 'Yes' : 'No' })));
  const [[inv]] = await req.db.query("SELECT COALESCE(SUM(taxable), 0) AS s FROM invoices WHERE status = 'active' AND invoice_date BETWEEN ? AND ?", [y.from, y.to]);
  const total = (kind) => Math.round(rows.filter((r) => r.kind === kind).reduce((s, r) => s + r.value, 0) * 100) / 100;
  const sales = Number(inv.s);
  res.json({ year: y.startYear, label: y.label, from: y.from, to: y.to, packsPerDoctor: SAMPLE_PACKS_PER_YEAR, salesPct: SAMPLE_SALES_PCT, rows,
    totals: { sampleValue: total('sample'), reminderValue: total('gift'), overLimit: rows.filter((r) => r.over).length, valueMissing: rows.filter((r) => r.valueMissing).length },
    salesInDose: sales || null, sampleCap: sales ? Math.round(sales * SAMPLE_SALES_PCT) / 100 : null });
});

export default router;
