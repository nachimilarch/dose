import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole, requireWritableSubscription } from '../middleware/auth.js';
import { todayIST, dateStr, bad } from '../lib/access.js';
import { BookError, num, r2, fy, tx, nextNumber, sellerInfo, stateOf, priceLine, moveStock, PAID_SQL } from '../lib/books.js';
import { renderDocument, EWAY_LIMIT } from '../lib/invoiceHtml.js';
import { requireAddon } from '../middleware/addons.js';

/** GST invoices (PTS / PTR / MRP) with batch stock, and credit/debit notes. Managers can read; only admins issue and cancel. */
const router = Router();
router.use(requireAuth, requireWritableSubscription);
// Paid add-on (see middleware/addons.js).
router.use(['/invoices', '/notes'], requireAddon('billing'));
const admin = requireRole('admin');
const managers = requireRole('admin', 'L3', 'L2');

const isIntra = async (db, party) => {
  const seller = stateOf((await sellerInfo(db)).gst_number);
  return !seller || !party.state_code || seller === party.state_code;
};

const invoiceSchema = z.object({
  partyId: z.number().int().positive(), date: dateStr.optional(), billType: z.enum(['PTS', 'PTR', 'MRP']).default('PTS'),
  discountPct: z.number().min(0).max(100).default(0), notes: z.string().trim().max(400).optional(), allowNegativeStock: z.boolean().default(false),
  lines: z.array(z.object({ batchId: z.number().int().positive(), qty: z.number().int().min(0).max(1_000_000), free: z.number().int().min(0).max(1_000_000).default(0), rate: z.number().positive().optional() })).min(1).max(200),
});

router.post('/invoices', admin, async (req, res) => {
  const p = invoiceSchema.safeParse(req.body);
  if (!p.success) return bad(res, p);
  const d = p.data, date = d.date || todayIST();
  if (date > todayIST()) return res.status(400).json({ error: 'The date cannot be in the future' });
  // merge repeated batches
  const merged = new Map();
  for (const l of d.lines) { const m = merged.get(l.batchId) || { batchId: l.batchId, qty: 0, free: 0, rate: undefined }; m.qty += l.qty; m.free += l.free; if (l.rate) m.rate = l.rate; merged.set(l.batchId, m); }
  if ([...merged.values()].some((l) => l.qty + l.free <= 0)) return res.status(400).json({ error: 'Every line needs a quantity' });

  const out = await tx(req.db, async (conn) => {
    const [[party]] = await conn.query("SELECT * FROM parties WHERE id = ? AND type = 'customer' AND is_active = 1", [d.partyId]);
    if (!party) throw new BookError('Customer not found', 404);
    const intra = await isIntra(req.db, party);
    const negative = [];
    const priced = [];
    for (const l of merged.values()) {
      const [[b]] = await conn.query(
        `SELECT b.id, b.product_id, b.batch, b.expiry, b.qty, COALESCE(b.pts, p.pts) AS pts, COALESCE(b.ptr, p.ptr) AS ptr, COALESCE(b.mrp, p.mrp) AS mrp, p.name, p.hsn_code, p.gst_percent
           FROM stock_batches b JOIN products p ON p.id = b.product_id WHERE b.id = ? FOR UPDATE`, [l.batchId]);
      if (!b) throw new BookError(`Batch ${l.batchId} not found`, 404);
      const need = l.qty + l.free;
      if (b.qty < need) {
        if (!d.allowNegativeStock) throw new BookError(`Not enough stock for ${b.name} (${b.batch}): have ${b.qty}, need ${need}`, 409, { shortfall: { batchId: b.id, have: b.qty, need } });
        negative.push({ product: b.name, batch: b.batch, before: b.qty, after: b.qty - need });
      }
      const rate = l.rate ?? num(d.billType === 'PTR' ? b.ptr : d.billType === 'MRP' ? b.mrp : b.pts);
      if (!(rate > 0)) throw new BookError(`${b.name} has no ${d.billType} price. Set it on the product or batch first.`);
      const gstPct = num(b.gst_percent);
      priced.push({ b, qty: l.qty, free: l.free, rate, gstPct, ...priceLine({ billType: d.billType, discountPct: d.discountPct, rate, qty: l.qty, gstPct }) });
    }
    const taxable = r2(priced.reduce((s, l) => s + l.taxable, 0)), gst = r2(priced.reduce((s, l) => s + l.gst, 0));
    const exact = r2(taxable + gst), grand = Math.round(exact), roundOff = r2(grand - exact);
    const prefix = (await sellerInfo(req.db)).invoice_prefix || '';
    const seq = await nextNumber(conn, `invoice:${fy(date)}`);
    const no = `${prefix}${fy(date)}/${seq}`;
    const [inv] = await conn.query(
      'INSERT INTO invoices (invoice_no, invoice_date, party_id, bill_type, discount_pct, intra_state, taxable, gst, round_off, grand, notes, created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
      [no, date, party.id, d.billType, d.discountPct, intra ? 1 : 0, taxable, gst, roundOff, grand, d.notes || null, req.user.id]);
    for (const l of priced) {
      await conn.query(
        'INSERT INTO invoice_lines (invoice_id, batch_id, product_id, product_name, batch, expiry, hsn, qty, free_qty, rate, mrp, gst_pct, taxable, gst_amt) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        [inv.insertId, l.b.id, l.b.product_id, l.b.name, l.b.batch, l.b.expiry, l.b.hsn_code, l.qty, l.free, l.rate, l.b.mrp, l.gstPct, l.taxable, l.gst]);
      await moveStock(conn, { batchId: l.b.id, productId: l.b.product_id, delta: -(l.qty + l.free), refType: 'INVOICE', refNo: no, date, userId: req.user.id, allowNegative: true });
    }
    return { id: inv.insertId, invoiceNo: no, taxable, gst, roundOff, grand, negativeStock: negative, ewayBill: grand > EWAY_LIMIT };
  });
  res.status(201).json(out);
});

router.get('/invoices', managers, async (req, res) => {
  const q = String(req.query.q || '').trim();
  const args = [q, `%${q.replace(/[%_]/g, '\\$&')}%`, `%${q.replace(/[%_]/g, '\\$&')}%`];
  let extra = '';
  if (req.query.from && dateStr.safeParse(req.query.from).success) { extra += ' AND i.invoice_date >= ?'; args.push(req.query.from); }
  if (req.query.to && dateStr.safeParse(req.query.to).success) { extra += ' AND i.invoice_date <= ?'; args.push(req.query.to); }
  if (req.query.partyId) { extra += ' AND i.party_id = ?'; args.push(Number(req.query.partyId)); }
  const [rows] = await req.db.query(
    `SELECT i.id, i.invoice_no, i.invoice_date, p.name AS party, i.bill_type, i.grand, i.status, ${PAID_SQL} AS paid
       FROM invoices i JOIN parties p ON p.id = i.party_id
      WHERE (? = '' OR i.invoice_no LIKE ? OR p.name LIKE ?) ${extra} ORDER BY i.invoice_date DESC, i.id DESC LIMIT 500`, args);
  res.json(rows.map((r) => ({ ...r, paid: Number(r.paid), grand: Number(r.grand), balance: r.status === 'cancelled' ? 0 : r2(Number(r.grand) - Number(r.paid)) })));
});

async function loadInvoice(db, id) {
  const [[inv]] = await db.query(`SELECT i.*, ${PAID_SQL} AS paid FROM invoices i WHERE i.id = ?`, [id]);
  if (!inv) return null;
  const [[party]] = await db.query('SELECT * FROM parties WHERE id = ?', [inv.party_id]);
  const [lines] = await db.query('SELECT * FROM invoice_lines WHERE invoice_id = ? ORDER BY id', [id]);
  const [collections] = await db.query('SELECT id, amount, mode, reference, pay_date, status FROM collections WHERE invoice_id = ? ORDER BY id', [id]);
  return { inv, party, lines, collections };
}

router.get('/invoices/:id', managers, async (req, res) => {
  const x = await loadInvoice(req.db, Number(req.params.id));
  if (!x) return res.status(404).json({ error: 'Invoice not found' });
  res.json({ invoice: { ...x.inv, paid: Number(x.inv.paid) }, ewayBill: x.inv.status === 'active' && Number(x.inv.grand) > EWAY_LIMIT, party: x.party, lines: x.lines, collections: x.collections });
});

router.get('/invoices/:id/html', managers, async (req, res) => {
  const x = await loadInvoice(req.db, Number(req.params.id));
  if (!x) return res.status(404).json({ error: 'Invoice not found' });
  const html = renderDocument({ title: 'TAX INVOICE', seller: await sellerInfo(req.db), party: x.party, no: x.inv.invoice_no, date: x.inv.invoice_date,
    lines: x.lines.map((l) => ({ ...l, rate: Number(l.rate), taxable: Number(l.taxable), gst_amt: Number(l.gst_amt) })), intra: !!x.inv.intra_state,
    totals: { taxable: Number(x.inv.taxable), gst: Number(x.inv.gst), round_off: Number(x.inv.round_off), grand: Number(x.inv.grand) },
    notes: x.inv.notes, billTypeLabel: `Billed at ${x.inv.bill_type}${Number(x.inv.discount_pct) ? ` · ${Number(x.inv.discount_pct)}% discount` : ''}`, cancelled: x.inv.status === 'cancelled' });
  res.type('html').send(html);
});

// Cancelling returns the stock. Invoices that have any payment recorded cannot be cancelled until those are rejected.
router.post('/invoices/:id/cancel', admin, async (req, res) => {
  await tx(req.db, async (conn) => {
    const [[inv]] = await conn.query('SELECT id, invoice_no, status FROM invoices WHERE id = ? FOR UPDATE', [Number(req.params.id)]);
    if (!inv) throw new BookError('Invoice not found', 404);
    if (inv.status === 'cancelled') throw new BookError('Already cancelled', 409);
    const [[c]] = await conn.query("SELECT COUNT(*) AS n FROM collections WHERE invoice_id = ? AND status <> 'Rejected'", [inv.id]);
    if (c.n) throw new BookError('This invoice has payments recorded. Reject them first, then cancel.', 409);
    const [lines] = await conn.query('SELECT batch_id, product_id, qty, free_qty FROM invoice_lines WHERE invoice_id = ?', [inv.id]);
    for (const l of lines) await moveStock(conn, { batchId: l.batch_id, productId: l.product_id, delta: l.qty + l.free_qty, refType: 'CANCEL', refNo: inv.invoice_no, date: todayIST(), userId: req.user.id });
    await conn.query("UPDATE invoices SET status = 'cancelled', cancelled_at = NOW() WHERE id = ?", [inv.id]);
  });
  res.json({ ok: true });
});

// ---- credit / debit notes ----
const KINDS = { credit: { kind: 'CN', party: 'customer', label: 'CREDIT NOTE', sign: 1 }, debit: { kind: 'DN', party: 'vendor', label: 'DEBIT NOTE', sign: -1 } };
const noteSchema = z.object({ partyId: z.number().int().positive(), date: dateStr.optional(), remarks: z.string().trim().max(255).optional(),
  lines: z.array(z.object({ batchId: z.number().int().positive(), qty: z.number().int().positive().max(1_000_000), rate: z.number().positive().optional() })).min(1).max(200) });

router.post('/notes/:kind', admin, async (req, res) => {
  const K = KINDS[req.params.kind];
  if (!K) return res.status(404).json({ error: 'Unknown note type' });
  const p = noteSchema.safeParse(req.body);
  if (!p.success) return bad(res, p);
  const d = p.data, date = d.date || todayIST();
  if (date > todayIST()) return res.status(400).json({ error: 'The date cannot be in the future' });
  const out = await tx(req.db, async (conn) => {
    const [[party]] = await conn.query('SELECT * FROM parties WHERE id = ? AND type = ?', [d.partyId, K.party]);
    if (!party) throw new BookError(`${K.party[0].toUpperCase()}${K.party.slice(1)} not found`, 404);
    const intra = await isIntra(req.db, party);
    const lines = [];
    for (const l of d.lines) {
      const [[b]] = await conn.query('SELECT b.id, b.product_id, b.batch, b.cost, COALESCE(b.pts, p.pts) AS pts, p.name, p.gst_percent FROM stock_batches b JOIN products p ON p.id = b.product_id WHERE b.id = ? FOR UPDATE', [l.batchId]);
      if (!b) throw new BookError(`Batch ${l.batchId} not found`, 404);
      const rate = l.rate ?? (num(b.cost) || num(b.pts));
      if (!(rate > 0)) throw new BookError(`Enter a rate for ${b.name} (${b.batch})`);
      const gstPct = num(b.gst_percent);
      lines.push({ b, qty: l.qty, rate, gstPct, ...priceLine({ billType: 'PTS', discountPct: 0, rate, qty: l.qty, gstPct }) });
    }
    const taxable = r2(lines.reduce((s, l) => s + l.taxable, 0)), gst = r2(lines.reduce((s, l) => s + l.gst, 0));
    const no = `${K.kind}/${fy(date)}/${await nextNumber(conn, `${K.kind}:${fy(date)}`)}`;
    const [n] = await conn.query('INSERT INTO trade_notes (kind, note_no, note_date, party_id, intra_state, taxable, gst, total, remarks, created_by) VALUES (?,?,?,?,?,?,?,?,?,?)',
      [K.kind, no, date, party.id, intra ? 1 : 0, taxable, gst, r2(taxable + gst), d.remarks || null, req.user.id]);
    for (const l of lines) {
      await conn.query('INSERT INTO trade_note_lines (note_id, batch_id, product_id, product_name, batch, qty, rate, gst_pct, taxable, gst_amt) VALUES (?,?,?,?,?,?,?,?,?,?)',
        [n.insertId, l.b.id, l.b.product_id, l.b.name, l.b.batch, l.qty, l.rate, l.gstPct, l.taxable, l.gst]);
      await moveStock(conn, { batchId: l.b.id, productId: l.b.product_id, delta: K.sign * l.qty, refType: K.kind === 'CN' ? 'CREDIT_NOTE' : 'DEBIT_NOTE', refNo: no, date, userId: req.user.id, label: `${l.b.name} (${l.b.batch})` });
    }
    return { id: n.insertId, noteNo: no, total: r2(taxable + gst) };
  });
  res.status(201).json(out);
});

router.get('/notes/:kind', managers, async (req, res) => {
  const K = KINDS[req.params.kind];
  if (!K) return res.status(404).json({ error: 'Unknown note type' });
  const [rows] = await req.db.query('SELECT n.id, n.note_no, n.note_date, p.name AS party, n.total, n.remarks FROM trade_notes n JOIN parties p ON p.id = n.party_id WHERE n.kind = ? ORDER BY n.note_date DESC, n.id DESC LIMIT 500', [K.kind]);
  res.json(rows.map((r) => ({ ...r, total: Number(r.total) })));
});

router.get('/notes/:kind/:id/html', managers, async (req, res) => {
  const K = KINDS[req.params.kind];
  if (!K) return res.status(404).json({ error: 'Unknown note type' });
  const [[n]] = await req.db.query('SELECT * FROM trade_notes WHERE id = ? AND kind = ?', [Number(req.params.id), K.kind]);
  if (!n) return res.status(404).json({ error: 'Note not found' });
  const [[party]] = await req.db.query('SELECT * FROM parties WHERE id = ?', [n.party_id]);
  const [lines] = await req.db.query('SELECT l.*, p.hsn_code AS hsn FROM trade_note_lines l JOIN products p ON p.id = l.product_id WHERE l.note_id = ? ORDER BY l.id', [n.id]);
  res.type('html').send(renderDocument({ title: K.label, seller: await sellerInfo(req.db), party, no: n.note_no, date: n.note_date,
    lines: lines.map((l) => ({ ...l, free_qty: 0, expiry: null, rate: Number(l.rate), taxable: Number(l.taxable), gst_amt: Number(l.gst_amt) })), intra: !!n.intra_state,
    totals: { taxable: Number(n.taxable), gst: Number(n.gst), round_off: 0, grand: Number(n.total) }, notes: n.remarks }));
});

export default router;
