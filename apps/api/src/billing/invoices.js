import { financialYear, splitGst } from './pricing.js';
import { config } from '../config.js';

/** Next gap-free invoice number for the current financial year. Must run inside the caller's connection. */
export async function nextInvoiceNumber(conn, when = new Date()) {
  const fy = financialYear(when);
  await conn.query(
    'INSERT INTO invoice_counters (fy, last_no) VALUES (?, LAST_INSERT_ID(1)) ON DUPLICATE KEY UPDATE last_no = LAST_INSERT_ID(last_no + 1)',
    [fy]
  );
  const [[{ n }]] = await conn.query('SELECT LAST_INSERT_ID() AS n');
  return `CIP/${fy}/${String(n).padStart(6, '0')}`;
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inr = (paise) => (paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = (v) => (v ? String(v).slice(0, 10) : '');

// GST state codes (first two digits of a GSTIN), for "Place of supply" on DOSE's own invoices.
const STATES = {
  '01': 'Jammu and Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand', '06': 'Haryana',
  '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim', '12': 'Arunachal Pradesh', '13': 'Nagaland',
  '14': 'Manipur', '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal', '20': 'Jharkhand',
  '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh', '24': 'Gujarat', '26': 'Dadra and Nagar Haveli and Daman and Diu',
  '27': 'Maharashtra', '29': 'Karnataka', '30': 'Goa', '31': 'Lakshadweep', '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry',
  '35': 'Andaman and Nicobar Islands', '36': 'Telangana', '37': 'Andhra Pradesh', '38': 'Ladakh', '97': 'Other Territory',
};
const stateOf = (gstin) => {
  const code = /^\d{2}/.test(String(gstin || '')) ? String(gstin).slice(0, 2) : null;
  return code && STATES[code] ? { code, name: STATES[code] } : null;
};

/**
 * How the GST on one of our invoices splits: CGST + SGST when the buyer's GSTIN is in the seller's state (or the buyer has
 * no GSTIN, so the supply is treated as in the seller's state), IGST when it is another state. Amounts in paise.
 */
export function gstSplit({ gstPaise, sellerGstin, buyerGstin }) {
  const seller = stateOf(sellerGstin);
  const buyer = stateOf(buyerGstin);
  const place = buyer || seller;
  const inter = !!(seller && buyer && seller.code !== buyer.code);
  if (inter) return { inter, place, igst: gstPaise };
  const cgst = Math.floor(gstPaise / 2);
  return { inter, place, cgst, sgst: gstPaise - cgst };
}

/** Printable tax invoice (HTML). Company-supplied text is escaped. */
export function renderInvoiceHtml({ payment, org, billTo }) {
  const split = gstSplit({ gstPaise: payment.gst_paise, sellerGstin: config.SELLER_GSTIN, buyerGstin: billTo.gst });
  const half = Number(payment.gst_percent) / 2;
  const taxRows = split.inter
    ? `<tr><td colspan="3" class="r muted">IGST @ ${Number(payment.gst_percent)}%</td><td class="r">&#8377;${inr(split.igst)}</td></tr>`
    : `<tr><td colspan="3" class="r muted">CGST @ ${half}%</td><td class="r">&#8377;${inr(split.cgst)}</td></tr>
<tr><td colspan="3" class="r muted">SGST @ ${half}%</td><td class="r">&#8377;${inr(split.sgst)}</td></tr>`;
  const sac = config.SELLER_SAC ? ` (SAC ${esc(config.SELLER_SAC)})` : '';
  // Older payments: per-user lines plus a per-company add-on. Team plans (2026-12-06 on) are one line.
  const flatBase = payment.flat_paise ? splitGst(payment.flat_paise).base : 0;
  const seatBase = payment.base_paise - flatBase;
  const unitBase = payment.seats ? Math.round(seatBase / payment.seats) : seatBase;
  const period = `${esc(day(payment.period_start))} to ${esc(day(payment.period_end))}`;
  const lines = payment.description
    ? `<tr><td>${esc(payment.description)}${sac}, ${period}</td><td class="r">1</td><td class="r">&#8377;${inr(payment.base_paise)}</td><td class="r">&#8377;${inr(payment.base_paise)}</td></tr>`
    : `<tr><td>DOSE subscription${sac}, ${period}</td><td class="r">${payment.seats}</td><td class="r">&#8377;${inr(unitBase)}</td><td class="r">&#8377;${inr(seatBase)}</td></tr>
${flatBase ? `<tr><td>DOSE Billing add-on (per company, monthly)</td><td class="r">1</td><td class="r">&#8377;${inr(flatBase)}</td><td class="r">&#8377;${inr(flatBase)}</td></tr>` : ''}`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Invoice ${esc(payment.invoice_number)}</title>
<style>body{font:14px/1.5 system-ui,sans-serif;color:#161a22;max-width:760px;margin:32px auto;padding:0 20px}
h1{font-size:22px;margin:0}table{width:100%;border-collapse:collapse;margin-top:18px}th,td{padding:8px 10px;border-bottom:1px solid #d9dde4;text-align:left}
th.r,td.r{text-align:right}.top{display:flex;justify-content:space-between;gap:24px}.muted{color:#5a6270}.total td{font-weight:700;border-bottom:0}
@media print{body{margin:0}}</style></head><body>
<div class="top"><div><h1>Tax invoice</h1><div class="muted">${esc(payment.invoice_number)}</div><div class="muted">Date: ${esc(day(payment.paid_at))}</div></div>
<div style="text-align:right"><strong>${esc(config.SELLER_NAME)}</strong><br>${esc(config.SELLER_ADDRESS)}${config.SELLER_GSTIN ? `<br>GSTIN: ${esc(config.SELLER_GSTIN)}` : ''}</div></div>
<p style="margin-top:22px"><span class="muted">Billed to</span><br><strong>${esc(billTo.name)}</strong>${billTo.gst ? `<br>GSTIN: ${esc(billTo.gst)}` : ''}${billTo.address ? `<br>${esc(billTo.address)}` : ''}</p>
${split.place ? `<p class="muted">Place of supply: ${esc(split.place.name)} (${esc(split.place.code)})</p>` : ''}
<table><thead><tr><th>Description</th><th class="r">${payment.description ? 'Qty' : 'Users'}</th><th class="r">Rate</th><th class="r">Amount</th></tr></thead><tbody>
${lines}
${taxRows}
<tr class="total"><td colspan="3" class="r">Total paid</td><td class="r">&#8377;${inr(payment.amount_paise)}</td></tr></tbody></table>
<p class="muted" style="margin-top:22px">Payment reference: ${esc(payment.razorpay_payment_id)}. This is a computer-generated invoice.</p></body></html>`;
}
