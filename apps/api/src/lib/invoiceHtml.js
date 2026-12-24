import { r2, split } from './books.js';
import { gstState } from './gstStates.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inr = (n) => Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dmy = (s) => (s ? String(s).slice(0, 10).split('-').reverse().join('/') : '');

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const below100 = (n) => (n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ' ' + ONES[n % 10] : ''}`);
const below1000 = (n) => (n >= 100 ? `${ONES[Math.floor(n / 100)]} Hundred${n % 100 ? ' ' + below100(n % 100) : ''}` : below100(n));
/** 12345.5 -> "Rupees Twelve Thousand Three Hundred Forty Five and Fifty Paise Only" (Indian numbering). */
export function inWords(amount) {
  const rupees = Math.floor(amount), paise = Math.round((amount - rupees) * 100);
  const parts = [];
  let n = rupees;
  for (const [div, name] of [[10000000, 'Crore'], [100000, 'Lakh'], [1000, 'Thousand']]) {
    if (n >= div) { parts.push(`${below1000(Math.floor(n / div))} ${name}`); n %= div; }
  }
  if (n > 0) parts.push(below1000(n));
  const r = parts.join(' ') || 'Zero';
  return `Rupees ${r}${paise ? ` and ${below100(paise)} Paise` : ''} Only`;
}

/** Above this value goods need an e-way bill before they move (CGST Rule 138); some states set a higher limit for sales inside the state. */
export const EWAY_LIMIT = 50000;

/** A printable GST tax invoice (or note) as a self-contained HTML document. */
export function renderDocument({ title, seller, party, no, date, lines, totals, intra, notes, billTypeLabel, cancelled }) {
  const rows = lines.map((l, i) => `<tr><td>${i + 1}</td><td>${esc(l.product_name)}<div class="s">HSN ${esc(l.hsn || '–')}</div></td><td>${esc(l.batch)}</td><td>${dmy(l.expiry)}</td>
    <td class="r">${l.qty}${l.free_qty ? ` + ${l.free_qty}` : ''}</td><td class="r">${inr(l.rate)}</td><td class="r">${inr(l.taxable)}</td><td class="r">${Number(l.gst_pct)}%</td><td class="r">${inr(l.taxable + l.gst_amt)}</td></tr>`).join('');
  const slabs = new Map();
  for (const l of lines) { const s = slabs.get(Number(l.gst_pct)) || { taxable: 0, gst: 0 }; s.taxable += Number(l.taxable); s.gst += Number(l.gst_amt); slabs.set(Number(l.gst_pct), s); }
  const slabRows = [...slabs].sort((a, b) => a[0] - b[0]).map(([pct, s]) => {
    const g = split(r2(s.gst), intra);
    return `<tr><td>${pct}%</td><td class="r">${inr(s.taxable)}</td>${intra ? `<td class="r">${inr(g.cgst)}</td><td class="r">${inr(g.sgst)}</td>` : `<td class="r" colspan="2">IGST ${inr(g.igst)}</td>`}</tr>`;
  }).join('');
  const place = gstState(party.gstin) || gstState(seller.gst_number);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)} ${esc(no)}</title><style>
  *{box-sizing:border-box}body{font:13px/1.45 Arial,Helvetica,sans-serif;color:#111;margin:24px}h1{font-size:20px;margin:0}h2{font-size:15px;margin:0 0 4px}
  .head{display:flex;justify-content:space-between;gap:20px;border-bottom:2px solid #111;padding-bottom:10px;margin-bottom:10px}.s{font-size:11px;color:#555}.r{text-align:right}
  table{width:100%;border-collapse:collapse;margin:10px 0}th,td{border:1px solid #bbb;padding:5px 7px;vertical-align:top}th{background:#f1f1f1;text-align:left}
  .two{display:flex;gap:20px}.two>div{flex:1}.tot td{border:none;padding:2px 7px}.tot{width:300px;margin-left:auto}.big{font-size:15px;font-weight:700}
  .stamp{color:#b00020;font-weight:700;font-size:22px;border:3px solid #b00020;display:inline-block;padding:2px 12px;transform:rotate(-6deg)}
  @media print{body{margin:0}}</style></head><body>
  <div class="head"><div><h1>${esc(seller.company_name || '')}</h1><div>${esc(seller.address || '')}</div><div class="s">${seller.gst_number ? 'GSTIN: ' + esc(seller.gst_number) : ''} ${seller.dl_number ? ' · DL: ' + esc(seller.dl_number) : ''} ${seller.phone ? ' · Ph: ' + esc(seller.phone) : ''}</div></div>
  <div class="r"><h2>${esc(title)}</h2><div><b>${esc(no)}</b></div><div>Date: ${dmy(date)}</div>${billTypeLabel ? `<div class="s">${esc(billTypeLabel)}</div>` : ''}${cancelled ? '<div class="stamp">CANCELLED</div>' : ''}</div></div>
  <div class="two"><div><b>${esc(party.type === 'vendor' ? 'Vendor' : 'Bill to')}</b><div>${esc(party.name)}</div><div>${esc(party.address || '')}</div><div class="s">${party.gstin ? 'GSTIN: ' + esc(party.gstin) : ''} ${party.dl_number ? ' · DL: ' + esc(party.dl_number) : ''}</div></div>
  <div class="r s">${place ? `Place of supply: ${esc(place.name)} (${place.code})<br>` : ''}${intra ? 'Intra-state supply (CGST + SGST)' : 'Inter-state supply (IGST)'}<br>Reverse charge: No</div></div>
  <table><thead><tr><th>#</th><th>Product</th><th>Batch</th><th>Exp.</th><th class="r">Qty</th><th class="r">Rate</th><th class="r">Taxable</th><th class="r">GST</th><th class="r">Amount</th></tr></thead><tbody>${rows}</tbody></table>
  <div class="two"><div><table><thead><tr><th>GST</th><th class="r">Taxable</th>${intra ? '<th class="r">CGST</th><th class="r">SGST</th>' : '<th class="r" colspan="2">IGST</th>'}</tr></thead><tbody>${slabRows}</tbody></table>
  <div class="s">${esc(inWords(totals.grand))}</div></div>
  <table class="tot"><tr><td>Taxable value</td><td class="r">${inr(totals.taxable)}</td></tr><tr><td>GST</td><td class="r">${inr(totals.gst)}</td></tr>${totals.round_off ? `<tr><td>Round off</td><td class="r">${inr(totals.round_off)}</td></tr>` : ''}<tr class="big"><td>Total</td><td class="r">₹ ${inr(totals.grand)}</td></tr></table></div>
  ${notes ? `<p><b>Note:</b> ${esc(notes)}</p>` : ''}${seller.bank_details ? `<p class="s"><b>Bank:</b> ${esc(seller.bank_details)}</p>` : ''}${seller.invoice_terms ? `<p class="s">${esc(seller.invoice_terms)}</p>` : ''}
  <div class="r" style="margin-top:28px">For <b>${esc(seller.company_name || '')}</b><br><br><br>Authorised signatory</div>
  <p class="s r">This is a computer generated document.</p></body></html>`;
}
