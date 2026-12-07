import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole, requireWritableSubscription } from '../middleware/auth.js';
import { todayIST, dateStr, bad } from '../lib/access.js';
import { BookError, num, r2, tx, stateOf, moveStock } from '../lib/books.js';
import { requireAddon } from '../middleware/addons.js';

/** Parties (customers and vendors), batch-wise stock and purchases. */
const router = Router();
router.use(requireAuth, requireWritableSubscription);
// Paid add-on (see middleware/addons.js).
router.use(['/parties', '/stock', '/purchases'], requireAddon('billing'));
const admin = requireRole('admin');

// ---- parties ----
const partySchema = z.object({
  type: z.enum(['customer', 'vendor']), name: z.string().trim().min(2).max(150),
  gstin: z.string().trim().toUpperCase().regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/, 'That GSTIN does not look right').or(z.literal('')).optional(),
  address: z.string().trim().max(255).optional(), phone: z.string().trim().max(20).optional(), dlNumber: z.string().trim().max(40).optional(),
  creditDays: z.number().int().min(0).max(365).default(30), isActive: z.boolean().default(true),
});

router.get('/parties', async (req, res) => {
  const type = ['customer', 'vendor'].includes(req.query.type) ? req.query.type : null;
  const q = String(req.query.q || '').trim();
  const [rows] = await req.db.query(
    `SELECT id, type, name, gstin, address, phone, dl_number, credit_days, is_active FROM parties
      WHERE (? IS NULL OR type = ?) AND (? = '' OR name LIKE ?) ORDER BY name LIMIT 1000`, [type, type, q, `%${q.replace(/[%_]/g, '\\$&')}%`]);
  res.json(rows);
});
router.post('/parties', admin, async (req, res) => {
  const p = partySchema.safeParse(req.body);
  if (!p.success) return bad(res, p);
  const d = p.data;
  try {
    const [r] = await req.db.query('INSERT INTO parties (type, name, gstin, address, state_code, phone, dl_number, credit_days, is_active) VALUES (?,?,?,?,?,?,?,?,?)',
      [d.type, d.name, d.gstin || null, d.address || null, stateOf(d.gstin), d.phone || null, d.dlNumber || null, d.creditDays, d.isActive ? 1 : 0]);
    res.status(201).json({ id: r.insertId });
  } catch (e) { if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: `A ${d.type} called "${d.name}" already exists` }); throw e; }
});
router.put('/parties/:id', admin, async (req, res) => {
  const p = partySchema.safeParse(req.body);
  if (!p.success) return bad(res, p);
  const d = p.data;
  try {
    const [r] = await req.db.query('UPDATE parties SET type=?, name=?, gstin=?, address=?, state_code=?, phone=?, dl_number=?, credit_days=?, is_active=? WHERE id=?',
      [d.type, d.name, d.gstin || null, d.address || null, stateOf(d.gstin), d.phone || null, d.dlNumber || null, d.creditDays, d.isActive ? 1 : 0, Number(req.params.id)]);
    if (!r.affectedRows) return res.status(404).json({ error: 'Party not found' });
    res.json({ ok: true });
  } catch (e) { if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'That name is already used' }); throw e; }
});

// ---- stock ----
router.get('/stock', async (req, res) => {
  const q = String(req.query.q || '').trim();
  const [rows] = await req.db.query(
    `SELECT b.id AS batch_id, p.id AS product_id, p.code, p.name, b.batch, b.expiry, b.qty, p.hsn_code, p.gst_percent,
            COALESCE(b.pts, p.pts) AS pts, COALESCE(b.ptr, p.ptr) AS ptr, COALESCE(b.mrp, p.mrp) AS mrp, b.cost
       FROM stock_batches b JOIN products p ON p.id = b.product_id
      WHERE (? = '' OR p.name LIKE ? OR p.code LIKE ?) ${req.query.inStock ? 'AND b.qty > 0' : ''} ORDER BY p.name, b.expiry, b.batch LIMIT 2000`,
    [q, `%${q}%`, `%${q}%`]);
  res.json(rows);
});

// Corrects a batch's quantity or prices; quantity changes are ledgered.
router.patch('/stock/:batchId', admin, async (req, res) => {
  const p = z.object({ qty: z.number().int().min(0).optional(), expiry: dateStr.nullable().optional(), pts: z.number().min(0).nullable().optional(), ptr: z.number().min(0).nullable().optional(), mrp: z.number().min(0).nullable().optional(), reason: z.string().trim().max(100).optional() }).safeParse(req.body);
  if (!p.success) return bad(res, p);
  const id = Number(req.params.batchId);
  await tx(req.db, async (conn) => {
    const [[b]] = await conn.query('SELECT id, product_id, qty FROM stock_batches WHERE id = ? FOR UPDATE', [id]);
    if (!b) throw new BookError('Batch not found', 404);
    const sets = [], args = [];
    for (const [k, col] of [['expiry', 'expiry'], ['pts', 'pts'], ['ptr', 'ptr'], ['mrp', 'mrp']]) if (p.data[k] !== undefined) { sets.push(`${col} = ?`); args.push(p.data[k]); }
    if (sets.length) await conn.query(`UPDATE stock_batches SET ${sets.join(', ')} WHERE id = ?`, [...args, id]);
    if (p.data.qty !== undefined && p.data.qty !== b.qty) await moveStock(conn, { batchId: id, productId: b.product_id, delta: p.data.qty - b.qty, refType: 'ADJUST', refNo: p.data.reason || 'manual', date: todayIST(), userId: req.user.id });
  });
  res.json({ ok: true });
});

// ---- purchases (stock in from a vendor) ----
const purchaseSchema = z.object({
  vendorId: z.number().int().positive(), billNo: z.string().trim().min(1).max(40), date: dateStr.optional(),
  lines: z.array(z.object({ productId: z.number().int().positive(), batch: z.string().trim().min(1).max(50), expiry: dateStr.optional(), qty: z.number().int().positive().max(10_000_000),
    cost: z.number().min(0), pts: z.number().min(0).optional(), ptr: z.number().min(0).optional(), mrp: z.number().min(0).optional() })).min(1).max(200),
});

router.post('/purchases', admin, async (req, res) => {
  const p = purchaseSchema.safeParse(req.body);
  if (!p.success) return bad(res, p);
  const d = p.data, date = d.date || todayIST();
  if (date > todayIST()) return res.status(400).json({ error: 'The date cannot be in the future' });
  const out = await tx(req.db, async (conn) => {
    const [[v]] = await conn.query("SELECT id FROM parties WHERE id = ? AND type = 'vendor'", [d.vendorId]);
    if (!v) throw new BookError('Vendor not found', 404);
    const [dupe] = await conn.query('SELECT id FROM purchases WHERE vendor_id = ? AND bill_no = ?', [d.vendorId, d.billNo]);
    if (dupe.length) throw new BookError(`Purchase bill ${d.billNo} was already entered for this vendor`, 409);
    const total = r2(d.lines.reduce((s, l) => s + l.qty * l.cost, 0));
    const [pu] = await conn.query('INSERT INTO purchases (vendor_id, bill_no, bill_date, total, created_by) VALUES (?,?,?,?,?)', [d.vendorId, d.billNo, date, total, req.user.id]);
    for (const l of d.lines) {
      const [[prod]] = await conn.query('SELECT id FROM products WHERE id = ?', [l.productId]);
      if (!prod) throw new BookError(`Product ${l.productId} not found`, 404);
      const [[ex]] = await conn.query('SELECT id FROM stock_batches WHERE product_id = ? AND batch = ? FOR UPDATE', [l.productId, l.batch]);
      let batchId = ex?.id;
      if (batchId) await conn.query('UPDATE stock_batches SET cost = ?, expiry = COALESCE(?, expiry), pts = COALESCE(?, pts), ptr = COALESCE(?, ptr), mrp = COALESCE(?, mrp) WHERE id = ?', [l.cost, l.expiry ?? null, l.pts ?? null, l.ptr ?? null, l.mrp ?? null, batchId]);
      else batchId = (await conn.query('INSERT INTO stock_batches (product_id, batch, expiry, qty, cost, pts, ptr, mrp) VALUES (?,?,?,0,?,?,?,?)', [l.productId, l.batch, l.expiry ?? null, l.cost, l.pts ?? null, l.ptr ?? null, l.mrp ?? null]))[0].insertId;
      await moveStock(conn, { batchId, productId: l.productId, delta: l.qty, refType: 'PURCHASE', refNo: d.billNo, date, userId: req.user.id });
      await conn.query('INSERT INTO purchase_lines (purchase_id, batch_id, product_id, qty, cost) VALUES (?,?,?,?,?)', [pu.insertId, batchId, l.productId, l.qty, l.cost]);
    }
    return { id: pu.insertId, total };
  });
  res.status(201).json(out);
});

router.get('/purchases', admin, async (req, res) => {
  const [rows] = await req.db.query(
    `SELECT pu.id, pu.bill_no, pu.bill_date, pu.total, v.name AS vendor, (SELECT COALESCE(SUM(qty),0) FROM purchase_lines WHERE purchase_id = pu.id) AS units
       FROM purchases pu JOIN parties v ON v.id = pu.vendor_id ORDER BY pu.bill_date DESC, pu.id DESC LIMIT 500`);
  res.json(rows);
});

export default router;
