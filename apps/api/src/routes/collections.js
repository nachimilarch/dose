import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole, requireWritableSubscription } from '../middleware/auth.js';
import { todayIST, dateStr, bad, visibleIds, range } from '../lib/access.js';
import { BookError, r2, tx, PAID_SQL } from '../lib/books.js';
import { requireAddon } from '../middleware/addons.js';

/** Collections against invoices (field staff record, admin approves), outstanding, ageing and customer ledgers. */
const router = Router();
router.use(requireAuth, requireWritableSubscription);
// Paid add-on (see middleware/addons.js).
router.use(['/collections', '/outstanding', '/parties'], requireAddon('billing'));
const admin = requireRole('admin');
const managers = requireRole('admin', 'L3', 'L2');

// Open balance of an invoice counting approved AND pending money, so the same rupee is never collected twice.
async function openBalance(conn, invoiceId, lock = false) {
  const [[i]] = await conn.query(`SELECT i.id, i.party_id, i.grand, i.status, i.invoice_date FROM invoices i WHERE i.id = ? ${lock ? 'FOR UPDATE' : ''}`, [invoiceId]);
  if (!i) throw new BookError('Invoice not found', 404);
  const [[c]] = await conn.query("SELECT COALESCE(SUM(amount),0) AS taken FROM collections WHERE invoice_id = ? AND status IN ('Pending','Approved')", [invoiceId]);
  return { invoice: i, balance: r2(Number(i.grand) - Number(c.taken)) };
}

const collectSchema = z.object({ invoiceId: z.number().int().positive(), amount: z.number().positive().max(100_000_000), mode: z.enum(['Cash', 'Cheque', 'UPI', 'Bank Transfer', 'Other']).default('Cash'),
  reference: z.string().trim().max(60).optional(), date: dateStr.optional() });

router.post('/collections', async (req, res) => {
  const p = collectSchema.safeParse(req.body);
  if (!p.success) return bad(res, p);
  const d = p.data, date = d.date || todayIST();
  if (date > todayIST()) return res.status(400).json({ error: 'The date cannot be in the future' });
  const status = req.user.role === 'admin' ? 'Approved' : 'Pending';
  const out = await tx(req.db, async (conn) => {
    const { invoice, balance } = await openBalance(conn, d.invoiceId, true);
    if (invoice.status !== 'active') throw new BookError('That invoice is cancelled', 409);
    if (r2(d.amount) > balance + 0.001) throw new BookError(`Only ₹${balance.toFixed(2)} is still open on this invoice`, 409);
    const [r] = await conn.query('INSERT INTO collections (invoice_id, party_id, amount, mode, reference, pay_date, status, recorded_by, decided_by, decided_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
      [invoice.id, invoice.party_id, r2(d.amount), d.mode, d.reference || null, date, status, req.user.id, status === 'Approved' ? req.user.id : null, status === 'Approved' ? new Date() : null]);
    return { id: r.insertId, status };
  });
  res.status(201).json(out);
});

router.get('/collections', async (req, res) => {
  const vis = await visibleIds(req);
  const r = range(req.query, 'c.pay_date');
  const status = ['Pending', 'Approved', 'Rejected'].includes(req.query.status) ? req.query.status : null;
  const [rows] = await req.db.query(
    `SELECT c.id, c.pay_date, c.amount, c.mode, c.reference, c.status, i.invoice_no, p.name AS party, u.full_name AS recorded_by
       FROM collections c JOIN invoices i ON i.id = c.invoice_id JOIN parties p ON p.id = c.party_id LEFT JOIN users u ON u.id = c.recorded_by
      WHERE 1=1 ${vis ? 'AND c.recorded_by IN (?)' : ''} ${status ? 'AND c.status = ?' : ''} ${r.sql} ORDER BY c.id DESC LIMIT 500`,
    [...(vis ? [vis] : []), ...(status ? [status] : []), ...r.args]);
  res.json(rows.map((x) => ({ ...x, amount: Number(x.amount) })));
});

router.post('/collections/:id/decision', admin, async (req, res) => {
  const p = z.object({ status: z.enum(['Approved', 'Rejected']) }).safeParse(req.body);
  if (!p.success) return bad(res, p);
  await tx(req.db, async (conn) => {
    const [[c]] = await conn.query('SELECT id, invoice_id, status FROM collections WHERE id = ? FOR UPDATE', [Number(req.params.id)]);
    if (!c) throw new BookError('Payment not found', 404);
    if (c.status !== 'Pending') throw new BookError('Already decided', 409);
    await conn.query('UPDATE collections SET status = ?, decided_by = ?, decided_at = NOW() WHERE id = ?', [p.data.status, req.user.id, c.id]);
  });
  res.json({ ok: true });
});

// Invoices with something left to pay for one customer (used when recording a payment).
router.get('/collections/open-invoices', async (req, res) => {
  const partyId = Number(req.query.partyId);
  if (!partyId) return res.status(400).json({ error: 'partyId is required' });
  const [rows] = await req.db.query(
    `SELECT i.id, i.invoice_no, i.invoice_date, i.grand,
            i.grand - COALESCE((SELECT SUM(c.amount) FROM collections c WHERE c.invoice_id = i.id AND c.status IN ('Pending','Approved')), 0) AS balance
       FROM invoices i WHERE i.party_id = ? AND i.status = 'active' HAVING balance > 0.005 ORDER BY i.invoice_date, i.id`, [partyId]);
  res.json(rows.map((r) => ({ ...r, grand: Number(r.grand), balance: r2(Number(r.balance)) })));
});

// Outstanding per customer with ageing from each invoice's due date (invoice date + the customer's credit days).
router.get('/outstanding', async (req, res) => {
  const today = todayIST();
  const [rows] = await req.db.query(
    `SELECT p.id AS party_id, p.name, p.phone, i.id AS invoice_id, i.invoice_no, i.invoice_date, DATE_ADD(i.invoice_date, INTERVAL p.credit_days DAY) AS due_date,
            i.grand - ${PAID_SQL} AS balance
       FROM invoices i JOIN parties p ON p.id = i.party_id WHERE i.status = 'active' HAVING balance > 0.005`);
  const cn = new Map((await req.db.query("SELECT party_id, SUM(total) AS t FROM trade_notes WHERE kind = 'CN' GROUP BY party_id"))[0].map((r) => [r.party_id, Number(r.t)]));
  const byParty = new Map();
  for (const r of rows) {
    const late = Math.floor((Date.parse(today) - Date.parse(String(r.due_date).slice(0, 10))) / 86400000);
    const bucket = late <= 0 ? 'current' : late <= 30 ? 'd1_30' : late <= 60 ? 'd31_60' : late <= 90 ? 'd61_90' : 'd90_plus';
    const p = byParty.get(r.party_id) || { partyId: r.party_id, name: r.name, phone: r.phone, outstanding: 0, current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0, invoices: 0, oldestDue: null };
    const bal = Number(r.balance);
    p.outstanding = r2(p.outstanding + bal); p[bucket] = r2(p[bucket] + bal); p.invoices++;
    const due = String(r.due_date).slice(0, 10);
    if (!p.oldestDue || due < p.oldestDue) p.oldestDue = due;
    byParty.set(r.party_id, p);
  }
  const list = [...byParty.values()].map((p) => ({ ...p, creditNotes: cn.get(p.partyId) || 0 })).sort((a, b) => b.outstanding - a.outstanding);
  const sum = (k) => r2(list.reduce((s, p) => s + p[k], 0));
  res.json({ asOf: today, totals: { outstanding: sum('outstanding'), current: sum('current'), d1_30: sum('d1_30'), d31_60: sum('d31_60'), d61_90: sum('d61_90'), d90_plus: sum('d90_plus') }, customers: list });
});

router.get('/parties/:id/ledger', managers, async (req, res) => {
  const id = Number(req.params.id);
  const [[party]] = await req.db.query('SELECT id, name, gstin, credit_days FROM parties WHERE id = ?', [id]);
  if (!party) return res.status(404).json({ error: 'Party not found' });
  const [inv] = await req.db.query("SELECT invoice_date AS date, invoice_no AS ref, 'Invoice' AS kind, grand AS debit, 0 AS credit FROM invoices WHERE party_id = ? AND status = 'active'", [id]);
  const [col] = await req.db.query("SELECT c.pay_date AS date, i.invoice_no AS ref, CONCAT('Payment (', c.mode, ')') AS kind, 0 AS debit, c.amount AS credit FROM collections c JOIN invoices i ON i.id = c.invoice_id WHERE c.party_id = ? AND c.status = 'Approved'", [id]);
  const [notes] = await req.db.query("SELECT note_date AS date, note_no AS ref, 'Credit note' AS kind, 0 AS debit, total AS credit FROM trade_notes WHERE party_id = ? AND kind = 'CN'", [id]);
  const rows = [...inv, ...col, ...notes].map((r) => ({ ...r, date: String(r.date).slice(0, 10), debit: Number(r.debit), credit: Number(r.credit) })).sort((a, b) => a.date.localeCompare(b.date) || (a.debit ? -1 : 1));
  let bal = 0;
  res.json({ party, entries: rows.map((r) => ({ ...r, balance: (bal = r2(bal + r.debit - r.credit)) })), balance: bal });
});

export default router;
