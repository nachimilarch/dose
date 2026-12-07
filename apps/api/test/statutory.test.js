import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot } from './kit.js';

let k, call, t, id;
const month = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 7);
before(async () => { k = await boot('stat-co'); ({ call, t, id } = k); });
after(() => k.stop());

const profile = (userId, extra) => call(`/api/hr/employees/${userId}`, t.admin, 'PUT', { basic: 20000, hra: 5000, specialAllowance: 0, conveyance: 0, daPerDay: 0, ...extra });
const preview = (userId) => call(`/api/hr/payslips/preview?userId=${userId}&month=${month}&lopMode=none`, t.admin);

test('payslips are unchanged until PF, ESI or TDS is switched on', async () => {
  assert.equal((await profile(id.rep, {})).status, 200);
  const p = (await preview(id.rep)).body;
  assert.equal(p.deductions.pf, 0); assert.equal(p.deductions.esi, 0); assert.equal(p.deductions.tds, 0);
  assert.equal(p.totals.deductions, 0);
});

test('PF is 12% of basic capped at 15,000; ESI only at or below 21,000 gross; TDS is the entered amount', async () => {
  await profile(id.rep, { pfApplicable: true, esiApplicable: true, tdsMonthly: 1500, uan: '100200300400' });
  const p = (await preview(id.rep)).body;
  assert.equal(p.deductions.pf, 1800); // 12% of the 15,000 ceiling, not of 20,000
  assert.equal(p.deductions.esi, 0);   // gross 25,000 is over the 21,000 limit
  assert.equal(p.deductions.tds, 1500);
  assert.equal(p.totals.deductions, 3300);
  assert.equal(p.netPay, 25000 - 3300);
  assert.equal(p.employerContributions.pf, 1800);
  // lower paid person: basic 10,000 + hra 4,000 = 14,000 gross -> PF 1,200, ESI 0.75% = 105 (rounded up), employer ESI 3.25% = 455
  await profile(id.rep2, { basic: 10000, hra: 4000, pfApplicable: true, esiApplicable: true });
  const q = (await preview(id.rep2)).body;
  assert.equal(q.deductions.pf, 1200); assert.equal(q.deductions.esi, 105);
  assert.equal(q.employerContributions.esi, 455);
  assert.equal(q.netPay, 14000 - 1200 - 105);
  // issued payslip prints the new lines and UAN
  const issued = await call('/api/hr/payslips', t.admin, 'POST', { userId: id.rep, month, lopMode: 'none' });
  assert.equal(issued.status, 201);
  const list = (await call(`/api/hr/payslips?month=${month}`, t.admin)).body;
  const html = (await call(`/api/payslips/${list[0].id}/html`, t.admin)).body;
  assert.match(html, /Provident fund/); assert.match(html, /Income tax \(TDS\)/); assert.match(html, /100200300400/);
});
