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
const PW = 'password-12345';
const C = 'mod-one';
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const addDays = (n) => new Date(Date.now() + n * 86400000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
let admin, mgr, rep, rep2, other;
const id = {};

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
  const su = (code, user) => post('/api/signup', null, { companyName: code, companyCode: code, adminName: user, adminUsername: user, adminEmail: `${user}@example.com`, password: PW });
  assert.equal((await su(C, 'madmin')).status, 201);
  assert.equal((await su('mod-two', 'oadmin')).status, 201);
  const login = async (c, u) => (await post('/api/auth/login', null, { company: c, username: u, password: PW })).body.token;
  admin = await login(C, 'madmin'); other = await login('mod-two', 'oadmin');
  const mk = async (username, role, managerIds = []) => (await post('/api/users', admin, { username, password: PW, fullName: `${username} person`, role, managerIds })).body.id;
  id.mgr = await mk('mgr', 'L2'); id.rep = await mk('rep', 'L1', [id.mgr]); id.rep2 = await mk('rep2', 'L1');
  mgr = await login(C, 'mgr'); rep = await login(C, 'rep'); rep2 = await login(C, 'rep2');
  id.p1 = (await post('/api/products', admin, { name: 'Cardio Plus', code: 'CP1', price: 120 })).body.id;
  id.p2 = (await post('/api/products', admin, { name: 'Neuro Max', code: 'NM1', price: 80 })).body.id;
  id.d1 = (await post('/api/doctors', admin, { name: 'Dr Rao', category: 'A', assignTo: [id.rep] })).body.id;
  id.d2 = (await post('/api/doctors', admin, { name: 'Dr Sen', category: 'B', assignTo: [id.rep, id.rep2] })).body.id;
  await call(`/api/doctors/${id.d1}/location`, { token: admin, method: 'PUT', json: AT });
  await call(`/api/doctors/${id.d2}/location`, { token: admin, method: 'PUT', json: AT });
  id.d3 = (await post('/api/doctors', admin, { name: 'Dr Iyer', category: 'A', assignTo: [id.rep2] })).body.id;
});
after(async () => {
  const [orgs] = await platform.query('SELECT id FROM organizations');
  for (const o of orgs) await destroyOrganization(o.id);
  const conn = await provisionerConnection();
  await conn.query('DROP DATABASE IF EXISTS cipher_platform_test');
  await conn.end();
  await closeAllTenantPools(); await platform.end(); server.close();
});

test('call plans: only assigned doctors, not in the past, manager can plan for the team, visited shows up', async () => {
  assert.equal((await post('/api/plans', rep, { date: today, doctorIds: [id.d1, id.d2] })).body.added, 2);
  assert.equal((await post('/api/plans', rep, { date: today, doctorIds: [id.d1] })).body.alreadyPlanned, 1);
  assert.equal((await post('/api/plans', rep, { date: today, doctorIds: [id.d3] })).status, 403);
  assert.equal((await post('/api/plans', rep, { date: '2020-01-01', doctorIds: [id.d1] })).status, 400);
  assert.equal((await post('/api/plans', rep, { date: today, doctorIds: [id.d1], userId: id.rep2 })).status, 403);
  assert.equal((await post('/api/plans', mgr, { date: addDays(1), doctorIds: [id.d2], userId: id.rep })).status, 201);
  assert.equal((await post('/api/plans', mgr, { date: addDays(1), doctorIds: [id.d3], userId: id.rep2 })).status, 403, 'rep2 is not in the manager\'s team');
  await post('/api/visits', rep, { ...AT, doctorId: id.d1 });
  const list = (await call(`/api/plans?from=${today}&to=${today}`, { token: rep })).body;
  assert.deepEqual(list.map((p) => [p.doctor_name, p.visited]), [['Dr Rao', true], ['Dr Sen', false]]);
  assert.equal((await call('/api/plans', { token: rep2 })).body.length, 0);
  const del = list.find((p) => p.doctor_name === 'Dr Sen');
  assert.equal((await call(`/api/plans/${del.id}`, { token: rep2, method: 'DELETE' })).status, 403);
  assert.equal((await call(`/api/plans/${del.id}`, { token: rep, method: 'DELETE' })).status, 200);
});

test('tour plans: rep proposes, only their manager decides, editing re-opens approval', async () => {
  const date = addDays(2);
  assert.equal((await call('/api/tours', { token: rep, method: 'PUT', json: { date, workType: 'Field Work', area: 'Indiranagar' } })).status, 200);
  assert.equal((await call('/api/tours', { token: rep, method: 'PUT', json: { date: '2020-01-01', workType: 'Field Work' } })).status, 400);
  const month = date.slice(0, 7);
  const t = (await call(`/api/tours?month=${month}`, { token: mgr })).body[0];
  assert.equal(t.status, 'Pending');
  assert.equal((await call(`/api/tours/${t.id}/decision`, { token: rep, method: 'PATCH', json: { status: 'Approved' } })).status, 403);
  assert.equal((await call(`/api/tours/${t.id}/decision`, { token: rep2, method: 'PATCH', json: { status: 'Approved' } })).status, 403);
  assert.equal((await call(`/api/tours/${t.id}/decision`, { token: mgr, method: 'PATCH', json: { status: 'Approved' } })).status, 200);
  assert.equal((await call(`/api/tours/${t.id}/decision`, { token: mgr, method: 'PATCH', json: { status: 'Rejected' } })).status, 409);
  await call('/api/tours', { token: rep, method: 'PUT', json: { date, workType: 'Office' } });
  assert.equal((await call(`/api/tours?month=${month}`, { token: rep })).body[0].status, 'Pending');
});

test('RCPA: today\'s plan with chemists, share is computed, others\' doctors refused, summary totals', async () => {
  const ch = await post('/api/rcpa/chemists', rep, { doctorId: id.d1, name: 'Sri Medicals', address: 'MG Road' });
  assert.equal(ch.status, 201);
  assert.equal((await post('/api/rcpa/chemists', rep, { doctorId: id.d3, name: 'Nope' })).status, 403);
  assert.equal((await post('/api/rcpa/chemists', rep, { doctorId: id.d1, name: 'Sri Medicals' })).body.id, ch.body.id, 'same chemist is reused');
  const plan = (await call('/api/rcpa/today-plan', { token: rep })).body;
  const d1 = plan.doctors.find((d) => d.name === 'Dr Rao');
  assert.deepEqual(d1.chemists.map((c) => c.name), ['Sri Medicals']);
  assert.equal(d1.hasRcpa, false);
  const e = { date: today, doctorId: id.d1, chemistId: ch.body.id, productId: id.p1, ownRx: 30, comp1Name: 'Rival X', comp1Company: 'Acme', comp1Rx: 50, comp2Rx: 20 };
  const r = await post('/api/rcpa', rep, e);
  assert.equal(r.status, 201);
  assert.equal(r.body.marketSharePct, 30);
  assert.equal((await post('/api/rcpa', rep2, e)).status, 403);
  assert.equal((await post('/api/rcpa', rep, { ...e, date: addDays(3) })).status, 400);
  assert.equal((await post('/api/rcpa', rep, { ...e, ownRx: -1 })).status, 400);
  assert.equal((await call('/api/rcpa/today-plan', { token: rep })).body.doctors.find((d) => d.name === 'Dr Rao').hasRcpa, true);
  const sum = (await call(`/api/rcpa/summary?month=${today.slice(0, 7)}`, { token: mgr })).body;
  assert.equal(sum.products[0].product_name, 'Cardio Plus');
  assert.equal(sum.products[0].own_rx, 30);
  assert.equal(sum.people[0].user_name, 'rep person');
  assert.equal((await call('/api/rcpa', { token: rep2 })).body.length, 0);
});

test('campaigns: admin seeds coverage by category, reps tick their own doctors, managers see their team', async () => {
  const c = await post('/api/campaigns', admin, { name: 'Cardio launch', startDate: today, endDate: addDays(30), categories: ['A'] });
  assert.equal(c.status, 201);
  assert.equal(c.body.doctorsAdded, 2, 'only category A doctors of L1 reps: Dr Rao (rep) and Dr Iyer (rep2)');
  assert.equal((await post('/api/campaigns', rep, { name: 'x', startDate: today, endDate: today })).status, 403);
  assert.equal((await post('/api/campaigns', admin, { name: 'bad', startDate: today, endDate: '2020-01-01' })).status, 400);
  const mine = (await call(`/api/campaigns/${c.body.id}/coverage`, { token: rep })).body;
  assert.deepEqual(mine.people.map((p) => [p.userName, p.total]), [['rep person', 1]]);
  assert.equal((await post(`/api/campaigns/${c.body.id}/mark`, rep, { doctorId: id.d1, done: true })).status, 200);
  assert.equal((await post(`/api/campaigns/${c.body.id}/mark`, rep, { doctorId: id.d3, userId: id.rep2, done: true })).status, 403);
  assert.equal((await post(`/api/campaigns/${c.body.id}/mark`, rep, { doctorId: id.d2, done: true })).status, 404, 'Dr Sen is category B, not in the campaign');
  const team = (await call(`/api/campaigns/${c.body.id}/coverage`, { token: mgr })).body;
  assert.deepEqual(team.people.map((p) => [p.userName, p.done, p.total]), [['rep person', 1, 1]]);
  const all = (await call(`/api/campaigns/${c.body.id}/coverage`, { token: admin })).body;
  assert.equal(all.people.length, 2);
  const list = (await call('/api/campaigns', { token: rep2 })).body;
  assert.deepEqual([list[0].total, list[0].done], [1, 0]);
  assert.equal((await call('/api/campaigns', { token: other })).body.length, 0);
  // a new doctor assigned later is picked up by re-seeding
  const d4 = (await post('/api/doctors', admin, { name: 'Dr New', category: 'A', assignTo: [id.rep] })).body.id;
  assert.equal((await post(`/api/campaigns/${c.body.id}/seed`, admin, {})).body.doctorsAdded, 1);
  assert.ok(d4);
});

test('reports: managers only, scoped to their team, CSV is safe to open in a spreadsheet', async () => {
  assert.equal((await call('/api/reports/visits', { token: rep })).status, 403);
  await post('/api/visits', rep2, { ...AT, doctorId: id.d2, outcome: '=HYPERLINK("http://evil")' });
  const m = (await call(`/api/reports/visits?from=${today}&to=${today}`, { token: mgr })).body;
  assert.deepEqual(m.map((v) => v.doctor), ['Dr Rao'], 'rep2 is not in the manager\'s team');
  const a = (await call(`/api/reports/visits?from=${today}`, { token: admin })).body;
  assert.equal(a.length, 2);
  const csv = await (await call(`/api/reports/visits?format=csv`, { token: admin, raw: true })).text();
  assert.match(csv, /^\ufeff?Date,Time,Rep,Doctor/);
  assert.ok(csv.includes("'=HYPERLINK"), 'formulas are neutralised');
  const comp = (await call(`/api/reports/compliance?from=${today}&to=${today}`, { token: mgr })).body;
  const r = comp.find((x) => x.person === 'rep person');
  assert.deepEqual([r.planned, r.planned_done, r.compliance_pct], [1, 1, 100]);
  const ts = (await call(`/api/reports/team-summary?month=${today.slice(0, 7)}`, { token: admin })).body;
  assert.equal(ts.find((x) => x.person === 'rep person').rcpa_entries, 1);
  assert.equal((await call('/api/reports/team-summary?month=2026-13', { token: admin })).status, 400);
  assert.equal((await call('/api/reports/expenses', { token: other })).body.length, 0);
  assert.equal((await call(`/api/reports/visits?userId=${id.rep2}`, { token: mgr })).status, 403);
});

test('tracking: managers see their team\'s latest position and a day\'s route', async () => {
  assert.equal((await call('/api/tracking/live', { token: rep })).status, 403);
  await post('/api/attendance/clock-in', rep, { lat: 12.97, lng: 77.59 });
  await post('/api/attendance/pings', rep, { pings: [{ lat: 12.971, lng: 77.591 }, { lat: 12.98, lng: 77.6 }] });
  const live = (await call('/api/tracking/live', { token: mgr })).body;
  assert.equal(live.length, 1);
  assert.equal(live[0].name, 'rep person');
  assert.equal(live[0].onDuty, true);
  assert.ok(Math.abs(live[0].latitude - 12.98) < 0.01);
  const route = (await call(`/api/tracking/route?userId=${id.rep}&date=${today}`, { token: mgr })).body;
  assert.equal(route.points.length, 2);
  assert.equal((await call(`/api/tracking/route?userId=${id.rep2}`, { token: mgr })).status, 403);
});

test('reassign: admin or the leaver\'s manager, hands over doctors/chemists/targets/team, resigns the leaver, guards loops', async () => {
  await call('/api/targets', { token: admin, method: 'PUT', json: { userId: id.rep, productId: id.p1, month: today.slice(0, 7), targetQty: 100, targetValue: 12000 } });
  assert.equal((await call(`/api/reassign/preview?fromUserId=${id.rep}`, { token: mgr })).status, 200, 'rep is in the manager\'s team');
  assert.equal((await call(`/api/reassign/preview?fromUserId=${id.rep2}`, { token: mgr })).status, 404, 'rep2 is not');
  assert.equal((await call(`/api/reassign/preview?fromUserId=${id.rep}`, { token: rep2 })).status, 403);
  const pv = (await call(`/api/reassign/preview?fromUserId=${id.rep}`, { token: admin })).body;
  assert.equal(pv.wouldMove.doctors, 3);
  assert.equal((await post('/api/reassign', admin, { fromUserId: id.rep, toUserId: id.rep })).status, 400);
  // handing a team to someone who sits inside it would make a reporting loop
  const top = (await post('/api/users', admin, { username: 'top', password: PW, fullName: 'Top', role: 'L3' })).body.id;
  const mid = (await post('/api/users', admin, { username: 'mid', password: PW, fullName: 'Mid', role: 'L2', managerIds: [top] })).body.id;
  const low = (await post('/api/users', admin, { username: 'low', password: PW, fullName: 'Low', role: 'L1', managerIds: [mid] })).body.id;
  const loop = await post('/api/reassign', admin, { fromUserId: top, toUserId: low });
  assert.equal(loop.status, 400);
  assert.match(loop.body.error, /loop|inside|team/i);
  assert.equal((await call('/api/users', { token: admin })).body.find((u) => u.id === top).status, 'active', 'nothing changed');
  const r = await post('/api/reassign', admin, { fromUserId: id.rep, toUserId: id.rep2, reason: 'Resigned' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.moved.doctors, 2, 'Dr Sen was already with rep2');
  assert.equal(r.body.moved.targets, 1);
  assert.equal((await call('/api/doctors', { token: rep2 })).body.length, 4);
  assert.equal((await post('/api/auth/login', null, { company: C, username: 'rep', password: PW })).status, 401, 'the leaver can no longer sign in');
  assert.equal((await call('/api/visits', { token: admin })).body.filter((v) => v.user_id === id.rep).length >= 1, true, 'history stays with the leaver');
  assert.equal((await call('/api/reassign/history', { token: admin })).body[0].moved.doctors, 2);
  assert.equal((await call('/api/reassign/history', { token: mgr })).body.length, 1, 'the manager sees handovers of their team');
  assert.equal((await call('/api/reassign/history', { token: rep2 })).status, 403);
});
