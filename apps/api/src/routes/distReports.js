import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { todayIST, dateStr, range, sendCsv } from '../lib/access.js';
import { r2, split } from '../lib/books.js';
import { requireAddon } from '../middleware/addons.js';

/** Distribution reports (admin and managers). JSON by default, CSV with ?format=csv. */
const router = Router();
router.use('/dist-reports', requireAuth, requireRole('admin', 'L3', 'L2'));
// Paid add-on (see middleware/addons.js).
router.use('/dist-reports', requireAddon('billing'));
const cols = (list) => list.map(([key, label]) => ({ key, label }));
const out = (req, res, name, columns, rows) => (req.query.format === 'csv' ? sendCsv(res, `${name}-${todayIST()}.csv`, columns, rows) : res.json(rows));
const dr = (q) => ({ from: q.from && dateStr.safeParse(q.from).success ? q.from : `${todayIST().slice(0, 7)}-01`, to: q.to && dateStr.safeParse(q.to).success ? q.to : todayIST() });

// GST register: one row per invoice and tax rate (credit notes appear as negatives), ready for return filing.
router.get('/dist-reports/gst', async (req, res) => {
  const { from, to } = dr(req.query);
  const [inv] = await req.db.query(
    `SELECT i.invoice_date AS date, i.invoice_no AS doc_no, 'Invoice' AS doc_type, p.name AS party, p.gstin, i.intra_state, l.gst_pct, SUM(l.taxable) AS taxable, SUM(l.gst_amt) AS gst
       FROM invoices i JOIN invoice_lines l ON l.invoice_id = i.id JOIN parties p ON p.id = i.party_id
      WHERE i.status = 'active' AND i.invoice_date BETWEEN ? AND ? GROUP BY i.id, l.gst_pct, p.name, p.gstin ORDER BY i.invoice_date, i.id, l.gst_pct`, [from, to]);
  const [cn] = await req.db.query(
    `SELECT n.note_date AS date, n.note_no AS doc_no, 'Credit note' AS doc_type, p.name AS party, p.gstin, n.intra_state, l.gst_pct, -SUM(l.taxable) AS taxable, -SUM(l.gst_amt) AS gst
       FROM trade_notes n JOIN trade_note_lines l ON l.note_id = n.id JOIN parties p ON p.id = n.party_id
      WHERE n.kind = 'CN' AND n.note_date BETWEEN ? AND ? GROUP BY n.id, l.gst_pct, p.name, p.gstin`, [from, to]);
  const rows = [...inv, ...cn].map((r) => {
    const gst = r2(Number(r.gst)), g = split(gst, !!r.intra_state);
    return { date: String(r.date).slice(0, 10), doc_no: r.doc_no, doc_type: r.doc_type, party: r.party, gstin: r.gstin || '', gst_pct: Number(r.gst_pct), taxable: r2(Number(r.taxable)), cgst: g.cgst, sgst: g.sgst, igst: g.igst, total: r2(Number(r.taxable) + gst) };
  });
  out(req, res, 'gst-register', cols([['date', 'Date'], ['doc_no', 'Document'], ['doc_type', 'Type'], ['party', 'Party'], ['gstin', 'GSTIN'], ['gst_pct', 'GST %'], ['taxable', 'Taxable'], ['cgst', 'CGST'], ['sgst', 'SGST'], ['igst', 'IGST'], ['total', 'Total']]), rows);
});

const salesBy = (name, select, group, label) => router.get(`/dist-reports/${name}`, async (req, res) => {
  const { from, to } = dr(req.query);
  const [rows] = await req.db.query(`${select} WHERE i.status = 'active' AND i.invoice_date BETWEEN ? AND ? GROUP BY ${group} ORDER BY value DESC LIMIT 5000`, [from, to]);
  out(req, res, `sales-by-${name}`, cols([[label[0], label[1]], ['invoices', 'Invoices'], ['qty', 'Units'], ['value', 'Value (INR)']].filter(Boolean)), rows.map((r) => ({ ...r, invoices: Number(r.invoices), qty: Number(r.qty ?? 0), value: Number(r.value) })));
});
salesBy('customer', 'SELECT p.name AS label, COUNT(DISTINCT i.id) AS invoices, SUM(l.qty + l.free_qty) AS qty, SUM(l.taxable + l.gst_amt) AS value FROM invoices i JOIN parties p ON p.id = i.party_id JOIN invoice_lines l ON l.invoice_id = i.id', 'p.id, p.name', ['label', 'Customer']);
salesBy('product', 'SELECT pr.name AS label, COUNT(DISTINCT i.id) AS invoices, SUM(l.qty + l.free_qty) AS qty, SUM(l.taxable + l.gst_amt) AS value FROM invoices i JOIN invoice_lines l ON l.invoice_id = i.id JOIN products pr ON pr.id = l.product_id', 'pr.id, pr.name', ['label', 'Product']);
salesBy('salesperson', "SELECT COALESCE(u.full_name, '–') AS label, COUNT(DISTINCT i.id) AS invoices, SUM(l.qty + l.free_qty) AS qty, SUM(l.taxable + l.gst_amt) AS value FROM invoices i JOIN invoice_lines l ON l.invoice_id = i.id LEFT JOIN users u ON u.id = i.created_by", 'u.id, u.full_name', ['label', 'Issued by']);

router.get('/dist-reports/monthly', async (req, res) => {
  const [rows] = await req.db.query(
    `SELECT DATE_FORMAT(invoice_date, '%Y-%m') AS month, COUNT(*) AS invoices, SUM(taxable) AS taxable, SUM(gst) AS gst, SUM(grand) AS value
       FROM invoices WHERE status = 'active' AND invoice_date >= DATE_SUB(?, INTERVAL 12 MONTH) GROUP BY month ORDER BY month`, [todayIST()]);
  out(req, res, 'monthly-sales', cols([['month', 'Month'], ['invoices', 'Invoices'], ['taxable', 'Taxable'], ['gst', 'GST'], ['value', 'Total']]), rows.map((r) => ({ ...r, invoices: Number(r.invoices), taxable: Number(r.taxable), gst: Number(r.gst), value: Number(r.value) })));
});

router.get('/dist-reports/stock', async (req, res) => {
  const [rows] = await req.db.query(
    `SELECT p.code, p.name, b.batch, b.expiry, b.qty, b.cost, b.qty * COALESCE(b.cost, 0) AS value FROM stock_batches b JOIN products p ON p.id = b.product_id WHERE b.qty <> 0 ORDER BY p.name, b.expiry`);
  out(req, res, 'stock-statement', cols([['code', 'Code'], ['name', 'Product'], ['batch', 'Batch'], ['expiry', 'Expiry'], ['qty', 'Quantity'], ['cost', 'Cost'], ['value', 'Stock value']]), rows.map((r) => ({ ...r, expiry: r.expiry ? String(r.expiry).slice(0, 10) : '', cost: r.cost == null ? null : Number(r.cost), value: Number(r.value) })));
});

router.get('/dist-reports/expiry', async (req, res) => {
  const days = Math.min(Math.max(Number(req.query.days) || 90, 1), 730);
  const [rows] = await req.db.query(
    `SELECT p.name, b.batch, b.expiry, b.qty, DATEDIFF(b.expiry, ?) AS days_left FROM stock_batches b JOIN products p ON p.id = b.product_id
      WHERE b.qty > 0 AND b.expiry IS NOT NULL AND b.expiry <= DATE_ADD(?, INTERVAL ? DAY) ORDER BY b.expiry`, [todayIST(), todayIST(), days]);
  out(req, res, 'expiring-stock', cols([['name', 'Product'], ['batch', 'Batch'], ['expiry', 'Expiry'], ['qty', 'Quantity'], ['days_left', 'Days left']]), rows.map((r) => ({ ...r, expiry: String(r.expiry).slice(0, 10), days_left: Number(r.days_left) })));
});

router.get('/dist-reports/collections', async (req, res) => {
  const { from, to } = dr(req.query);
  const [rows] = await req.db.query(
    `SELECT c.pay_date AS date, p.name AS party, i.invoice_no, c.amount, c.mode, c.reference, u.full_name AS collected_by
       FROM collections c JOIN invoices i ON i.id = c.invoice_id JOIN parties p ON p.id = c.party_id LEFT JOIN users u ON u.id = c.recorded_by
      WHERE c.status = 'Approved' AND c.pay_date BETWEEN ? AND ? ORDER BY c.pay_date DESC`, [from, to]);
  out(req, res, 'collections', cols([['date', 'Date'], ['party', 'Customer'], ['invoice_no', 'Invoice'], ['amount', 'Amount'], ['mode', 'Mode'], ['reference', 'Reference'], ['collected_by', 'Recorded by']]), rows.map((r) => ({ ...r, date: String(r.date).slice(0, 10), amount: Number(r.amount) })));
});

export default router;
