import './setup.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

const { createApp } = await import('../src/app.js');
const { dropLeftovers } = await import('./cleanup.js');
const { platform, provisionerConnection } = await import('../src/db/platform.js');
const { applyMigrations } = await import('../src/db/migrator.js');
const { destroyOrganization } = await import('../src/provisioning/provision.js');
const { closeAllTenantPools } = await import('../src/db/tenants.js');

let server, base;
const call = async (path, { token, method = 'GET', json, raw } = {}) => {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let body;
  if (json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
  const res = await fetch(base + path, { method, headers, body });
  if (raw) return res;
  return { status: res.status, body: await res.json().catch(() => null) };
};
const AT = { lat: 17.44, lng: 78.38 }; // clinic pin, and where the rep reports from
const post = (path, token, json) => call(path, { token, method: 'POST', json });
const put = (path, token, json) => call(path, { token, method: 'PUT', json });
const patch = (path, token, json) => call(path, { token, method: 'PATCH', json });
const PW = 'password-12345';
const C = 'hr-one';
let admin, mgr, rep, rep2;
const id = {};
// Previous calendar month: always fully in the past, so attendance and visits can be back-dated.
const now = new Date(Date.now() + 5.5 * 3600e3);
const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
const MONTH = prev.toISOString().slice(0, 7);
const day = (n) => `${MONTH}-${String(n).padStart(2, '0')}`;
const DIM = new Date(Date.UTC(prev.getUTCFullYear(), prev.getUTCMonth() + 1, 0)).getUTCDate();

before(async () => {
  const conn = await provisionerConnection();
  await dropLeftovers(conn);
  await conn.query('DROP DATABASE IF EXISTS cipher_platform_test');
  await conn.query('CREATE DATABASE cipher_platform_test CHARACTER SET utf8mb4');
  await conn.query('USE cipher_platform_test');
  await applyMigrations(conn, 'platform');
  await conn.end();
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await post('/api/signup', null, { companyName: C, companyCode: C, adminName: 'hadmin', adminUsername: 'hadmin', adminEmail: 'hadmin@example.com', password: PW })).status, 201);
  const login = async (u) => (await post('/api/auth/login', null, { company: C, username: u, password: PW })).body.token;
  admin = await login('hadmin');
  const mk = async (username, role, managerIds = []) => (await post('/api/users', admin, { username, password: PW, fullName: `${username} person`, role, managerIds })).body.id;
  id.mgr = await mk('hmgr', 'L2'); id.rep = await mk('hrep', 'L1', [id.mgr]); id.rep2 = await mk('hrep2', 'L1');
  mgr = await login('hmgr'); rep = await login('hrep'); rep2 = await login('hrep2');
  // Payslips come with Growth and the free trial; leave and corrections are in every plan.
  assert.notEqual((await call('/api/my/payslips', { token: rep })).body.code, 'ADDON_REQUIRED');
  assert.equal((await call('/api/attendance-queries', { token: rep })).status, 200);
  id.near = (await post('/api/doctors', admin, { name: 'Dr Local', hq: 'Home', assignTo: [id.rep] })).body.id;
  id.far = (await post('/api/doctors', admin, { name: 'Dr Far', hq: 'Mysuru', exStation: true, assignTo: [id.rep] })).body.id;
  id.far2 = (await post('/api/doctors', admin, { name: 'Dr Far Two', hq: 'Mysuru', exStation: true, assignTo: [id.rep] })).body.id;
  await call(`/api/doctors/${id.near}/location`, { token: admin, method: 'PUT', json: AT });
  await call(`/api/doctors/${id.far}/location`, { token: admin, method: 'PUT', json: AT });
  await call(`/api/doctors/${id.far2}/location`, { token: admin, method: 'PUT', json: AT });
});
after(async () => {
  const [orgs] = await platform.query('SELECT id FROM organizations');
  for (const o of orgs) await destroyOrganization(o.id);
  const conn = await provisionerConnection();
  await conn.query('DROP DATABASE IF EXISTS cipher_platform_test');
  await conn.end();
  await closeAllTenantPools(); await platform.end(); server.close();
});

test('salary profiles are admin-only, validated, and employee codes are unique', async () => {
  assert.equal((await put(`/api/hr/employees/${id.rep}`, mgr, { basic: 1 })).status, 403);
  assert.equal((await call('/api/hr/employees', { token: rep })).status, 403);
  assert.equal((await put(`/api/hr/employees/${id.rep}`, admin, { basic: -5 })).status, 400);
  assert.equal((await put(`/api/hr/employees/${id.rep}`, admin, { pan: 'nope', basic: 1 })).status, 400);
  assert.equal((await put(`/api/hr/employees/${id.rep}`, admin, { empCode: 'E1', pan: 'abcde1234f', basic: 31000, hra: 5000, daPerDay: 100, bankName: 'SBI', accountNo: '1234' })).status, 200);
  assert.equal((await put(`/api/hr/employees/${id.rep2}`, admin, { empCode: 'E1', basic: 1000 })).status, 409);
  assert.equal((await put('/api/hr/employees/99999', admin, { basic: 1 })).status, 404);
  const list = (await call('/api/hr/employees', { token: admin })).body;
  assert.equal(list.find((e) => e.id === id.rep).pan, 'ABCDE1234F');
});

test('payslip needs a salary structure, then computes attendance, allowances, ex-station, LOP, adjustments', async () => {
  const q = `userId=${id.rep2}&month=${MONTH}`;
  assert.equal((await call(`/api/hr/payslips/preview?${q}`, { token: admin })).status, 409, 'no structure yet');

  // Four back-dated days via the correction workflow, approved by the manager.
  for (const d of [3, 4, 5, 6]) {
    const r = await post('/api/attendance-queries', rep, { workDate: day(d), reason: 'Forgot to clock in' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
  }
  assert.equal((await post('/api/attendance-queries', rep, { workDate: day(3), reason: 'again' })).status, 409);
  assert.equal((await post('/api/attendance-queries', rep, { workDate: '2999-01-01', reason: 'future' })).status, 400);
  const pending = (await call('/api/attendance-queries', { token: mgr })).body;
  assert.equal(pending.length, 4);
  assert.equal((await patch(`/api/attendance-queries/${pending[0].id}/decision`, rep2, { status: 'Approved' })).status, 403);
  for (const p of pending) assert.equal((await patch(`/api/attendance-queries/${p.id}/decision`, mgr, { status: 'Approved' })).status, 200);
  assert.equal((await patch(`/api/attendance-queries/${pending[0].id}/decision`, mgr, { status: 'Rejected' })).status, 409);
  assert.equal((await post('/api/attendance-queries', rep, { workDate: day(3), reason: 'again please' })).status, 409, 'approved day now has attendance');

  // Ex-station visits: two doctors same HQ same date = one allowance; another date = second.
  await post('/api/visits', rep, { ...AT, doctorId: id.far, visitDate: day(3), clientRef: 'visit-ref-1' });
  await post('/api/visits', rep, { ...AT, doctorId: id.far2, visitDate: day(3), clientRef: 'visit-ref-2' });
  await post('/api/visits', rep, { ...AT, doctorId: id.far, visitDate: day(5), clientRef: 'visit-ref-3' });
  await post('/api/visits', rep, { ...AT, doctorId: id.near, visitDate: day(4), clientRef: 'visit-ref-4' });
  const missing = (await call(`/api/hr/exstation-detail?userId=${id.rep}&month=${MONTH}`, { token: admin })).body;
  assert.equal(missing.rows.length, 2);
  assert.equal(missing.rows[0].rateMissing, true);
  assert.equal(missing.total, 0);
  assert.equal((await put('/api/hr/exstation-rates', admin, { area: 'Mysuru', distanceKm: 50, costPerKm: 10 })).status, 200);
  const detail = (await call(`/api/hr/exstation-detail?userId=${id.rep}&month=${MONTH}`, { token: admin })).body;
  assert.equal(detail.total, 2000, '50 km x 10 x 2 x 2 days');
  assert.equal(detail.rows[0].visits, 2);
  // A personal rate overrides the company-wide one.
  await put('/api/hr/exstation-rates', admin, { area: 'Mysuru', distanceKm: 60, costPerKm: 10, userId: id.rep });
  assert.equal((await call(`/api/hr/exstation-detail?userId=${id.rep}&month=${MONTH}`, { token: admin })).body.total, 2400);

  // Adjustments + expenses.
  assert.equal((await post('/api/hr/adjustments', admin, { userId: id.rep, month: MONTH, kind: 'arrear', label: 'Incentive', amount: 1500 })).status, 201);
  const ded = await post('/api/hr/adjustments', admin, { userId: id.rep, month: MONTH, kind: 'deduction', label: 'Advance recovery', amount: 500 });
  assert.equal((await post('/api/hr/adjustments', admin, { userId: id.rep, month: MONTH, kind: 'arrear', label: 'Zero', amount: 0 })).status, 400);
  assert.equal((await post('/api/hr/adjustments', mgr, { userId: id.rep, month: MONTH, kind: 'arrear', label: 'x', amount: 5 })).status, 403);
  const ex = await post('/api/expenses', rep, { date: day(5), category: 'Travel', amount: 700, description: 'Bus' });
  assert.equal((await patch(`/api/expenses/${ex.body.id}/decision`, mgr, { status: 'Approved' })).status, 200);
  await put('/api/settings', admin, { professional_tax: '200' });

  const p = (await call(`/api/hr/payslips/preview?userId=${id.rep}&month=${MONTH}`, { token: admin })).body;
  assert.equal(p.attendance.daysReported, 4);
  assert.equal(p.attendance.calendarDays, DIM);
  assert.equal(p.attendance.absentDays, Math.max(0, p.attendance.workingDays - 4));
  assert.equal(p.earnings.dailyAllowance, 400);
  assert.equal(p.earnings.exStation, 2400);
  assert.equal(p.deductions.lop, Math.round((31000 / DIM) * p.attendance.absentDays * 100) / 100);
  assert.equal(p.deductions.professionalTax, 200);
  assert.equal(p.reimbursements, 700);
  const earn = 31000 + 5000 + 400 + 2400 + 1500;
  assert.equal(p.totals.earnings, earn);
  assert.equal(p.totals.deductions, Math.round((p.deductions.lop + 200 + 500) * 100) / 100);
  assert.equal(p.netPay, Math.round((earn - p.totals.deductions + 700) * 100) / 100);
  const noLop = (await call(`/api/hr/payslips/preview?userId=${id.rep}&month=${MONTH}&lopMode=none`, { token: admin })).body;
  assert.equal(noLop.deductions.lop, 0);
  assert.equal((await call(`/api/hr/payslips/preview?userId=${id.rep}&month=${MONTH}`, { token: mgr })).status, 403);
  await call(`/api/hr/adjustments/${ded.body.id}`, { token: admin, method: 'DELETE' });
  assert.equal((await call(`/api/hr/payslips/preview?userId=${id.rep}&month=${MONTH}`, { token: admin })).body.otherDeductions.length, 0);
  id.net = (await call(`/api/hr/payslips/preview?userId=${id.rep}&month=${MONTH}`, { token: admin })).body.netPay;
});

test('issuing freezes the payslip; employee sees only their own; future months refused', async () => {
  assert.equal((await post('/api/hr/payslips', admin, { userId: id.rep, month: '2999-01' })).status, 409);
  const issued = await post('/api/hr/payslips', admin, { userId: id.rep, month: MONTH });
  assert.equal(issued.status, 201);
  assert.equal(issued.body.netPay, id.net);
  // Changing the salary afterwards must not rewrite the issued payslip.
  await put(`/api/hr/employees/${id.rep}`, admin, { empCode: 'E1', basic: 99999 });
  const mine = (await call('/api/my/payslips', { token: rep })).body;
  assert.equal(mine.length, 1);
  assert.equal(mine[0].month, MONTH);
  assert.equal(Number(mine[0].net_pay), id.net);
  const html = await call(`/api/payslips/${mine[0].id}/html`, { token: rep, raw: true });
  assert.equal(html.status, 200);
  const text = await html.text();
  assert.match(text, /Payslip for/);
  assert.match(text, /31,000\.00/, 'shows the issued basic, not the new one');
  assert.doesNotMatch(text, /99,999/);
  assert.equal((await call(`/api/payslips/${mine[0].id}/html`, { token: rep2 })).status, 404);
  assert.equal((await call('/api/my/payslips', { token: rep2 })).body.length, 0);
  assert.equal((await call(`/api/hr/payslips?month=${MONTH}`, { token: rep })).status, 403);
  const list = (await call(`/api/hr/payslips?month=${MONTH}`, { token: admin })).body;
  assert.equal(list.length, 1);
  const csv = await call(`/api/hr/payslips?month=${MONTH}&format=csv`, { token: admin, raw: true });
  assert.match(csv.headers.get('content-type'), /csv/);
  // Re-issuing replaces rather than duplicating.
  assert.equal((await post('/api/hr/payslips', admin, { userId: id.rep, month: MONTH })).status, 201);
  assert.equal((await call(`/api/hr/payslips?month=${MONTH}`, { token: admin })).body.length, 1);
});

test('compliance grades, scoped to the manager\'s team', async () => {
  const all = (await call(`/api/hr/compliance?month=${MONTH}`, { token: admin })).body;
  const r = all.find((x) => x.userId === id.rep);
  assert.equal(r.daysReported, 4);
  assert.equal(r.calls, 4);
  assert.ok(['A+', 'A', 'B', 'C', 'D'].includes(r.grade));
  const { gradeOf } = await import('../src/routes/hr.js');
  assert.deepEqual([100, 99.9, 90, 89.9, 75, 74, 60, 59.9, 0].map(gradeOf), ['A+', 'A', 'A', 'B', 'B', 'C', 'C', 'D', 'D']);
  const team = (await call(`/api/hr/compliance?month=${MONTH}`, { token: mgr })).body;
  assert.ok(team.some((x) => x.userId === id.rep));
  assert.ok(!team.some((x) => x.userId === id.rep2), 'outside the manager\'s team');
  assert.equal((await call('/api/hr/compliance', { token: rep })).status, 403);
  assert.equal((await call(`/api/hr/compliance?month=bad`, { token: admin })).status, 400);
});

test('leave balance counts approved days only and respects visibility', async () => {
  const y = Number(MONTH.slice(0, 4));
  const l = await post('/api/leaves', rep, { fromDate: day(10), toDate: day(11), leaveType: 'Casual', reason: 'Family' });
  assert.equal(l.status, 201, JSON.stringify(l.body));
  const before = (await call(`/api/hr/leave-balance?year=${y}`, { token: rep })).body;
  assert.equal(before.pending, 2);
  assert.equal(before.used, 0);
  assert.equal(before.entitled, 18);
  await patch(`/api/leaves/${l.body.id}/decision`, mgr, { status: 'Approved' });
  const after = (await call(`/api/hr/leave-balance?year=${y}`, { token: rep })).body;
  assert.equal(after.used, 2);
  assert.equal(after.remaining, 16);
  assert.equal((await call(`/api/hr/leave-balance?userId=${id.rep}&year=${y}`, { token: mgr })).status, 200);
  assert.equal((await call(`/api/hr/leave-balance?userId=${id.rep}&year=${y}`, { token: rep2 })).status, 403);
  await put('/api/settings', admin, { leave_entitlement: '24' });
  assert.equal((await call(`/api/hr/leave-balance?year=${y}`, { token: rep })).body.entitled, 24);
});

test('doctor edit: ex-station flag and assignments; importer accepts the ex-station column', async () => {
  assert.equal((await put(`/api/doctors/${id.near}`, rep, { name: 'Hacked' })).status, 403);
  assert.equal((await put(`/api/doctors/${id.near}`, mgr, { name: 'Dr Local', exStation: true })).status, 200, 'manager of the assigned rep may edit');
  assert.equal((await put(`/api/doctors/${id.near}`, admin, { name: 'Dr Local', hq: 'Home', exStation: false, assignTo: [id.rep2] })).status, 200);
  assert.equal((await call('/api/doctors', { token: rep2 })).body.some((d) => d.id === id.near), true);
  assert.equal((await call('/api/doctors', { token: rep })).body.some((d) => d.id === id.near), false);
  assert.equal((await put('/api/doctors/99999', admin, { name: 'Nobody' })).status, 404);
});
