import { inWords } from './invoiceHtml.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inr = (n) => Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Printable payslip from an issued snapshot (every value is HTML-escaped). */
export function renderPayslip(p, company) {
  const row = (label, amt) => `<tr><td>${esc(label)}</td><td class="n">${inr(amt)}</td></tr>`;
  const earn = [['Basic', p.earnings.basic], ['HRA', p.earnings.hra], ['Special allowance', p.earnings.specialAllowance], ['Conveyance', p.earnings.conveyance],
    ['Daily allowance', p.earnings.dailyAllowance], ['Ex-station allowance', p.earnings.exStation], ...p.arrears.map((a) => [`Arrear: ${a.label}`, a.amount])].filter(([, v]) => Number(v) !== 0);
  const ded = [['Loss of pay', p.deductions.lop], ['Professional tax', p.deductions.professionalTax], ['Provident fund (PF)', p.deductions.pf], ['ESI', p.deductions.esi], ['Income tax (TDS)', p.deductions.tds], ...p.otherDeductions.map((a) => [a.label, a.amount])].filter(([, v]) => Number(v) !== 0);
  return `<!doctype html><html><head><meta charset="utf-8"><title>Payslip ${esc(p.month)} - ${esc(p.employee.name)}</title>
<style>body{font:13px/1.45 system-ui,sans-serif;color:#111;margin:24px}h1{font-size:18px;margin:0}h2{font-size:13px;margin:16px 0 4px}
table{width:100%;border-collapse:collapse}td,th{border:1px solid #bbb;padding:5px 8px;text-align:left}td.n{text-align:right;font-variant-numeric:tabular-nums}
.meta td{border:0;padding:2px 8px 2px 0}.tot td{font-weight:700;background:#f2f2f2}.cols{display:grid;grid-template-columns:1fr 1fr;gap:16px}@media print{body{margin:8mm}}</style></head><body>
<h1>${esc(company.company_name || 'Payslip')}</h1><div>${esc(company.address || '')}</div>
<h2>Payslip for ${esc(p.monthLabel)}</h2>
<table class="meta"><tr><td>Name</td><td><b>${esc(p.employee.name)}</b></td><td>Employee code</td><td>${esc(p.employee.empCode || '-')}</td></tr>
<tr><td>Designation</td><td>${esc(p.employee.designation || '-')}</td><td>Headquarters</td><td>${esc(p.employee.hq || '-')}</td></tr>
<tr><td>Date of joining</td><td>${esc(p.employee.doj || '-')}</td><td>PAN</td><td>${esc(p.employee.pan || '-')}</td></tr>
${p.employee.uan || p.employee.esiNo ? `<tr><td>UAN</td><td>${esc(p.employee.uan || '-')}</td><td>ESI no.</td><td>${esc(p.employee.esiNo || '-')}</td></tr>` : ''}
<tr><td>Bank</td><td>${esc(p.employee.bankName || '-')} ${esc(p.employee.accountNo || '')}</td><td>Days</td><td>Working ${p.attendance.workingDays} · Reported ${p.attendance.daysReported} · Absent ${p.attendance.absentDays}</td></tr></table>
<div class="cols"><div><h2>Earnings</h2><table>${earn.map(([l, v]) => row(l, v)).join('')}<tr class="tot"><td>Total earnings</td><td class="n">${inr(p.totals.earnings)}</td></tr></table></div>
<div><h2>Deductions</h2><table>${ded.map(([l, v]) => row(l, v)).join('') || '<tr><td>None</td><td class="n">0.00</td></tr>'}<tr class="tot"><td>Total deductions</td><td class="n">${inr(p.totals.deductions)}</td></tr></table></div></div>
${Number(p.reimbursements) ? `<h2>Reimbursements</h2><table>${row('Approved expenses', p.reimbursements)}</table>` : ''}
<h2>Net pay</h2><table><tr class="tot"><td>Net pay (INR)</td><td class="n">${inr(p.netPay)}</td></tr><tr><td colspan="2">${esc(inWords(p.netPay))}</td></tr></table>
<p style="color:#666;font-size:11px">This is a computer-generated payslip.</p></body></html>`;
}
