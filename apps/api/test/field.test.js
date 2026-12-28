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
const call = async (path, { token, method = 'GET', json } = {}) => {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let body;
  if (json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
  const res = await fetch(base + path, { method, headers, body });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const login = async (company, username, password) => (await call('/api/auth/login', { method: 'POST', json: { company, username, password } })).body.token;

const C = 'field-co';
const PW = 'password-12345';
let admin, mgr, rep, rep2, other;
const ids = {};
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
// A clinic in Hyderabad, and points near and far from it.
const AT = { lat: 17.44, lng: 78.38 };
const NEAR = { lat: 17.4404, lng: 78.38, accuracy: 12 }; // ~45 m north
const FAR = { lat: 17.4445, lng: 78.38, accuracy: 12 };  // ~500 m north
const daysAgo = (n) => new Date(Date.now() - n * 86400000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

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

  const su = (code, name, user) => call('/api/signup', { method: 'POST', json: { companyName: name, companyCode: code, adminName: user, adminUsername: user, adminEmail: `${user}@example.com`, password: PW } });
  assert.equal((await su(C, 'Field Co', 'fadmin')).status, 201);
  assert.equal((await su('other-co', 'Other Co', 'oadmin')).status, 201);
  admin = await login(C, 'fadmin', PW);
  other = await login('other-co', 'oadmin', PW);

  const mk = async (username, role, managerIds = []) =>
    (await call('/api/users', { token: admin, method: 'POST', json: { username, password: PW, fullName: `${username} person`, role, managerIds } })).body.id;
  ids.mgr = await mk('mgr', 'L2');
  ids.rep = await mk('rep', 'L1', [ids.mgr]);
  ids.rep2 = await mk('rep2', 'L1');
  mgr = await login(C, 'mgr', PW);
  rep = await login(C, 'rep', PW);
  rep2 = await login(C, 'rep2', PW);

  ids.product = (await call('/api/products', { token: admin, method: 'POST', json: { name: 'Cardio Plus', code: 'CP1', price: 120 } })).body.id;
  ids.doc = (await call('/api/doctors', { token: admin, method: 'POST', json: { name: 'Dr Rao', assignTo: [ids.rep] } })).body.id;
  ids.doc2 = (await call('/api/doctors', { token: admin, method: 'POST', json: { name: 'Dr Sen', assignTo: [ids.rep2] } })).body.id;
  // First visits pin the clinic where the rep stands.
  assert.equal((await call(`/api/doctors/${ids.doc}/location`, { token: rep, method: 'PUT', json: { ...AT, accuracy: 8 } })).status, 200);
  assert.equal((await call(`/api/doctors/${ids.doc2}/location`, { token: rep2, method: 'PUT', json: { ...AT, accuracy: 8 } })).status, 200);
});

after(async () => {
  const [orgs] = await platform.query('SELECT id FROM organizations');
  for (const o of orgs) await destroyOrganization(o.id);
  const conn = await provisionerConnection();
  await conn.query('DROP DATABASE IF EXISTS cipher_platform_test');
  await conn.end();
  await closeAllTenantPools();
  await platform.end();
  server.close();
});

test('visits: only assigned doctors, no future dates, retried uploads do not duplicate', { timeout: 20_000 }, async () => {
  const ok = await call('/api/visits', { token: rep, method: 'POST', json: { ...AT, doctorId: ids.doc, outcome: 'Will prescribe', clientRef: 'abcd1234-ref' } });
  assert.equal(ok.status, 201);
  const retry = await call('/api/visits', { token: rep, method: 'POST', json: { ...AT, doctorId: ids.doc, clientRef: 'abcd1234-ref' } });
  assert.equal(retry.status, 200);
  // a phone back online sends everything again at once: more than the company's database connections
  const burst = await Promise.all(Array.from({ length: 12 }, () => call('/api/visits', { token: rep, method: 'POST', json: { ...AT, doctorId: ids.doc, clientRef: 'abcd1234-ref' } })));
  assert.ok(burst.every((r) => r.status === 200 && r.body.id === ok.body.id));
  assert.equal(retry.body.duplicate, true);
  assert.equal(retry.body.id, ok.body.id);
  assert.equal((await call('/api/visits', { token: rep, method: 'POST', json: { ...AT, doctorId: ids.doc2 } })).status, 403);
  assert.equal((await call('/api/visits', { token: rep, method: 'POST', json: { ...AT, doctorId: ids.doc, visitDate: '2999-01-01' } })).status, 400);
  const list = await call('/api/visits', { token: rep });
  assert.equal(list.body.length, 1);
});

test('visit visibility follows the hierarchy', async () => {
  await call('/api/visits', { token: rep2, method: 'POST', json: { ...AT, doctorId: ids.doc2 } });
  // manager sees their rep's visit, not the unrelated rep's
  const m = await call('/api/visits', { token: mgr });
  assert.deepEqual(m.body.map((v) => v.user_id), [ids.rep]);
  // admin sees everyone
  assert.equal((await call('/api/visits', { token: admin })).body.length, 2);
  // a rep cannot ask for a colleague's rows
  assert.equal((await call(`/api/visits?userId=${ids.rep}`, { token: rep2 })).status, 403);
  assert.equal((await call(`/api/visits?userId=${ids.rep2}`, { token: mgr })).status, 403);
  // another company sees nothing of ours
  assert.equal((await call('/api/visits', { token: other })).body.length, 0);
});

test('doctor flow: plan -> detailing kit -> pin clinic -> geofence -> report -> reported in the day', async () => {
  const put = (path, token, json) => call(path, { token, method: 'PUT', json });
  const post = (path, token, json) => call(path, { token, method: 'POST', json });
  const del = (path, token) => call(path, { token, method: 'DELETE' });
  const gyn = (await post('/api/doctors', admin, { name: 'Dr Iyer', speciality: 'Gynaecology', assignTo: [ids.rep] })).body.id;
  const ortho = (await post('/api/doctors', admin, { name: 'Dr Khan', speciality: 'Ortho', assignTo: [ids.rep] })).body.id;
  const fol = (await post('/api/products', admin, { name: 'Folicare', code: 'FOL' })).body.id;
  const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
  for (const pid of [fol, ids.product]) {
    const fd = new FormData();
    fd.append('images', new Blob([png], { type: 'image/png' }), 's1.png');
    assert.equal((await fetch(`${base}/api/products/${pid}/detailing`, { method: 'POST', headers: { Authorization: `Bearer ${admin}` }, body: fd })).status, 201);
  }
  // Folicare is detailed only to gynaecologists; Cardio Plus (no setup) to everyone.
  assert.equal((await put(`/api/products/${fol}/detailing-setup`, rep, { specialities: ['Gynaecology'] })).status, 403);
  assert.equal((await put(`/api/products/${fol}/detailing-setup`, admin, { order: 1, specialities: ['Gynaecology', 'gynaecology'] })).body.specialities.length, 1);
  assert.deepEqual((await call('/api/doctor-specialities', { token: admin })).body, ['Gynaecology', 'Ortho']);
  // Cipher2.0-style data keeps Gyn/GP in the category column: the same setup matches it, ignoring case.
  const legacy = (await post('/api/doctors', admin, { name: 'Dr Patil', category: 'GYN', assignTo: [ids.rep] })).body.id;
  await post('/api/doctors', admin, { name: 'Dr More', category: 'gp', assignTo: [ids.rep] });
  assert.deepEqual((await call('/api/doctor-specialities', { token: admin })).body, ['gp', 'GYN', 'Gynaecology', 'Ortho']);
  const cip = (await post('/api/products', admin, { name: 'Cervive', code: 'CRV' })).body.id;
  { const fd = new FormData(); fd.append('images', new Blob([png], { type: 'image/png' }), 'c.png'); await fetch(`${base}/api/products/${cip}/detailing`, { method: 'POST', headers: { Authorization: `Bearer ${admin}` }, body: fd }); }
  await put(`/api/products/${cip}/detailing-setup`, admin, { specialities: ['Gyn'] });
  assert.deepEqual((await call(`/api/doctors/${legacy}/visit-kit`, { token: rep })).body.products.map((p) => p.name), ['Cardio Plus', 'Cervive']);

  // 1. plan the day
  assert.equal((await post('/api/plans', rep, { date: today, doctorIds: [gyn, ortho] })).status, 201);
  let day = (await call('/api/field/day', { token: rep })).body; // Dr Rao, reported earlier without a plan, is the 1 unplanned
  assert.deepEqual(day.counts, { planned: 2, reported: 0, pending: 2, unplanned: 1 });
  assert.equal(day.radiusM, 100);
  assert.equal(day.planned.every((p) => !p.hasLocation), true);
  assert.equal((await call(`/api/field/day?userId=${ids.rep}`, { token: mgr })).status, 200, 'a manager can see their rep\'s day');
  assert.equal((await call(`/api/field/day?userId=${ids.rep}`, { token: rep2 })).status, 403);

  // 2. detailing kit follows the speciality
  const kitG = (await call(`/api/doctors/${gyn}/visit-kit`, { token: rep })).body;
  assert.deepEqual(kitG.products.map((p) => p.name), ['Cardio Plus', 'Folicare']);
  assert.equal(kitG.products[0].slides.length, 1);
  assert.equal(kitG.doctor.latitude, null);
  assert.deepEqual((await call(`/api/doctors/${ortho}/visit-kit`, { token: rep })).body.products.map((p) => p.name), ['Cardio Plus']);
  assert.equal((await call(`/api/doctors/${gyn}/visit-kit`, { token: rep2 })).status, 403);

  // 3. no pin yet: reporting is refused until the clinic is pinned
  let r = await post('/api/visits', rep, { ...NEAR, doctorId: gyn });
  assert.equal(r.status, 409); assert.equal(r.body.code, 'LOCATION_NOT_SET');
  assert.equal((await post('/api/visits', rep, { doctorId: gyn })).body.code, 'LOCATION_REQUIRED');
  assert.equal((await put(`/api/doctors/${gyn}/location`, rep, { ...AT, accuracy: 900 })).body.code, 'POOR_ACCURACY');
  assert.equal((await put(`/api/doctors/${gyn}/location`, rep2, AT)).status, 403);
  assert.equal((await put(`/api/doctors/${gyn}/location`, rep, { ...AT, accuracy: 9 })).status, 200);
  assert.equal((await put(`/api/doctors/${gyn}/location`, rep, AT)).body.code, 'LOCATION_SET', 'a pin cannot be overwritten silently');
  assert.equal((await call(`/api/doctors/${gyn}/visit-kit`, { token: rep })).body.doctor.locationSetBy, 'rep person');

  // 4. geofence: 500 m away is refused, ~45 m away is accepted
  r = await post('/api/visits', rep, { ...FAR, doctorId: gyn, productIds: [ids.product, fol] });
  assert.equal(r.status, 422); assert.equal(r.body.code, 'OUT_OF_RANGE'); assert.ok(r.body.distanceM > 400 && r.body.radiusM === 100);
  r = await post('/api/visits', rep, { ...NEAR, doctorId: gyn, productIds: [ids.product, fol], outcome: 'Will prescribe' });
  assert.equal(r.status, 201); assert.ok(r.body.distanceM > 30 && r.body.distanceM < 60); assert.equal(r.body.planned, true);
  assert.equal((await post('/api/visits', rep, { ...NEAR, doctorId: gyn })).body.code, 'ALREADY_REPORTED');

  // 5. the day shows it reported, with what was detailed
  day = (await call('/api/field/day', { token: rep })).body;
  assert.deepEqual(day.counts, { planned: 2, reported: 1, pending: 1, unplanned: 1 });
  assert.equal(day.planned.find((p) => p.doctorId === gyn).reported, true);
  const v = (await call(`/api/visits?doctorId=${gyn}`, { token: rep })).body[0];
  assert.equal(v.products, 'Cardio Plus, Folicare'); assert.equal(v.planned, true); assert.ok(v.distance_m < 60);
  assert.ok((await call(`/api/doctors/${gyn}/visit-kit`, { token: rep })).body.reportedToday);

  // A wider company radius lets a farther report through; reset clears a wrong pin (audited).
  assert.equal((await put('/api/settings', admin, { geofence_radius_m: '5' })).status, 400);
  assert.equal((await put('/api/settings', admin, { geofence_radius_m: '600' })).status, 200);
  await put(`/api/doctors/${ortho}/location`, rep, { ...AT, accuracy: 5 });
  assert.equal((await post('/api/visits', rep, { ...FAR, doctorId: ortho })).status, 201);
  await put('/api/settings', admin, { geofence_radius_m: '100' });
  assert.equal((await del(`/api/doctors/${ortho}/location`, mgr)).status, 200, 'the rep\'s manager may reset a wrong pin');
  assert.equal((await call(`/api/doctors/${ortho}/visit-kit`, { token: rep })).body.doctor.latitude, null);
  assert.equal((await del(`/api/doctors/${ortho}/location`, rep2)).status, 403);
});

test('Cipher2.0 parity: reps keep their own doctor list; managers plan and report joint calls on their team\'s doctors', async () => {
  const post = (path, token, json) => call(path, { token, method: 'POST', json });
  // A rep adds a doctor: it lands on their own list whatever assignTo says.
  const mine = (await post('/api/doctors', rep, { name: 'Dr Own', category: 'GP', assignTo: [ids.rep2] })).body.id;
  assert.ok((await call('/api/doctors?mine=1', { token: rep })).body.some((d) => d.id === mine));
  assert.ok(!(await call('/api/doctors?mine=1', { token: rep2 })).body.some((d) => d.id === mine));
  // ...but cannot edit doctors (L2/L3/admin only).
  assert.equal((await call(`/api/doctors/${mine}/details`, { token: rep, method: 'PATCH', json: { phone: '98450 00000', birthday: '1980-05-01' } })).status, 403, 'reps cannot edit doctors');
  assert.equal((await call(`/api/doctors/${mine}/details`, { token: rep, method: 'PATCH', json: { name: 'X' } })).status, 403);
  assert.equal((await call(`/api/doctors/${mine}/details`, { token: rep2, method: 'PATCH', json: { phone: '1' } })).status, 403);
  // A manager may only add doctors for their own team.
  assert.equal((await post('/api/doctors', mgr, { name: 'Dr Team', assignTo: [ids.rep] })).status, 201);
  assert.equal((await post('/api/doctors', mgr, { name: 'Dr Other', assignTo: [ids.rep2] })).status, 403);
  // Manager browses the rep's list and plans a joint call under their own name, then reports it.
  assert.equal((await call(`/api/doctors?userId=${ids.rep}`, { token: mgr })).status, 200);
  assert.equal((await call(`/api/doctors?userId=${ids.rep}`, { token: rep2 })).status, 403);
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  assert.equal((await post('/api/plans', mgr, { date: today, doctorIds: [mine] })).status, 201);
  assert.equal((await post('/api/plans', mgr, { date: today, doctorIds: [ids.doc2] })).status, 403, 'not their team');
  await call(`/api/doctors/${mine}/location`, { token: rep, method: 'PUT', json: { ...AT, accuracy: 5 } });
  assert.equal((await call(`/api/doctors/${mine}/visit-kit`, { token: mgr })).body.canReport, true);
  const r = await post('/api/visits', mgr, { ...NEAR, doctorId: mine });
  assert.equal(r.status, 201);
  const v = (await call(`/api/visits?doctorId=${mine}`, { token: mgr })).body.find((x) => x.user_id === ids.mgr);
  assert.equal(v.work_type, 'Joint Work'); assert.equal(v.joint_work_user_id, ids.rep);
  assert.equal((await post('/api/visits', rep2, { ...NEAR, doctorId: mine })).status, 403);
  // Removing from the list also drops future plans.
  await post('/api/plans', rep, { date: today, doctorIds: [mine] });
  assert.equal((await call(`/api/doctors/${mine}/assignments/${ids.rep}`, { token: rep, method: 'DELETE' })).status, 200);
  assert.equal((await call(`/api/plans?from=${today}&to=${today}`, { token: rep })).body.some((p) => p.doctor_id === mine), false);
  assert.equal((await call(`/api/doctors/${mine}/assignments/${ids.rep}`, { token: rep2, method: 'DELETE' })).status, 403);
});

test('detailing memory: the products ticked for a doctor are remembered and ticked again next call', async () => {
  const put = (path, token, json) => call(path, { token, method: 'PUT', json });
  const post = (path, token, json) => call(path, { token, method: 'POST', json });
  const kit = async (doc, token = rep) => (await call(`/api/doctors/${doc}/visit-kit`, { token })).body;
  const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
  const prods = [];
  for (const name of ['Paedi A', 'Paedi B', 'Paedi C']) {
    const id = (await post('/api/products', admin, { name, code: name.replace(' ', '') })).body.id;
    const fd = new FormData(); fd.append('images', new Blob([png], { type: 'image/png' }), 's.png');
    await fetch(`${base}/api/products/${id}/detailing`, { method: 'POST', headers: { Authorization: `Bearer ${admin}` }, body: fd });
    await put(`/api/products/${id}/detailing-setup`, admin, { specialities: ['Paediatrics'] });
    prods.push(id);
  }
  const [a, b, c] = prods;
  const docA = (await post('/api/doctors', admin, { name: 'Dr Paed One', speciality: 'Paediatrics', assignTo: [ids.rep] })).body.id;
  const docB = (await post('/api/doctors', admin, { name: 'Dr Paed Two', speciality: 'Paediatrics', assignTo: [ids.rep] })).body.id;
  for (const d of [docA, docB]) await put(`/api/doctors/${d}/location`, rep, { ...AT, accuracy: 5 });

  // First call: nothing remembered yet, the whole speciality kit is offered.
  let k = await kit(docA);
  assert.ok([a, b, c].every((id) => k.products.some((p) => p.id === id)));
  assert.deepEqual(k.detailPick, []);

  // The rep ticks B and A (in that order) but only gets through A's slides: the ticked set is what is remembered.
  assert.equal((await post('/api/visits', rep, { ...NEAR, doctorId: docA, productIds: [a], detailPick: [b, a] })).status, 201);
  assert.deepEqual((await kit(docA)).detailPick, [b, a]);
  assert.deepEqual((await kit(docA, mgr)).detailPick, [b, a], 'remembered for the doctor, not only for the rep');
  assert.deepEqual((await kit(docB)).detailPick, [], 'another doctor keeps its own memory');
  // The visit itself still records what was actually shown.
  assert.equal((await call(`/api/visits?doctorId=${docA}`, { token: rep })).body[0].products, 'Paedi A');

  // Changing the selection on a later call replaces the stored set.
  assert.equal((await post('/api/visits', mgr, { ...NEAR, doctorId: docA, productIds: [c], detailPick: [c] })).status, 201);
  assert.deepEqual((await kit(docA)).detailPick, [c]);

  // An unknown product is refused and leaves the memory alone.
  const bad = await post('/api/visits', rep, { ...NEAR, doctorId: docA, visitDate: daysAgo(2), productIds: [c], detailPick: [999999] });
  assert.equal(bad.status, 400);
  assert.deepEqual((await kit(docA)).detailPick, [c]);

  // Older apps send no detailPick: what was shown is remembered. A call with nothing detailed keeps the last set.
  assert.equal((await post('/api/visits', rep, { ...NEAR, doctorId: docA, visitDate: daysAgo(3), productIds: [a, c] })).status, 201);
  assert.deepEqual((await kit(docA)).detailPick, [a, c]);
  assert.equal((await post('/api/visits', rep, { ...NEAR, doctorId: docA, visitDate: daysAgo(4) })).status, 201);
  assert.deepEqual((await kit(docA)).detailPick, [a, c]);

  // A remembered product that is no longer in this doctor's kit is not ticked.
  await put(`/api/products/${a}/detailing-setup`, admin, { specialities: ['Ortho'] });
  assert.deepEqual((await kit(docA)).detailPick, [c]);

  // Another company has its own doctors and memory.
  const od = (await post('/api/doctors', other, { name: 'Dr Elsewhere', speciality: 'Paediatrics' })).body.id;
  await put(`/api/doctors/${od}/location`, other, { ...AT, accuracy: 5 });
  assert.deepEqual((await kit(od, other)).detailPick, []);
  assert.equal((await post('/api/visits', other, { ...AT, doctorId: od, detailPick: [c] })).status, 400, 'a product id from another company is not accepted');
  assert.deepEqual((await kit(od, other)).detailPick, []);
});

test('Cipher2.0 parity: home dashboard, compliance report, work-type clock-in', async () => {
  const types = (await call('/api/attendance/work-types', { token: rep })).body;
  assert.deepEqual(types, { field: ['Doctor Calls', 'POB Visits', 'Payments Collection'], nonField: ['Meeting Day', 'Doctor Conference Day', 'Camp Setup'] });
  assert.equal((await call('/api/attendance/clock-in', { token: rep2, method: 'POST', json: { workType: 'Office' } })).status, 400);
  assert.equal((await call('/api/attendance/clock-in', { token: rep2, method: 'POST', json: { workType: 'Camp Setup' } })).status, 201);
  const h = (await call('/api/home', { token: rep2 })).body;
  assert.equal(h.attendance.workType, 'Camp Setup'); assert.equal(h.attendance.fieldDay, false);
  assert.ok(h.kpis.totalCalls >= 1 && h.kpis.daysWorked >= 1 && h.kpis.callAverage > 0);
  assert.ok(h.compliance.totalWorkingDays >= 24 && h.compliance.effectiveWorkingDays <= h.compliance.totalWorkingDays);
  assert.ok(Array.isArray(h.dcrGaps) && Array.isArray(h.rcpa.pending));
  assert.equal(h.team, undefined, 'reps get no team block');
  const m = (await call('/api/home', { token: mgr })).body;
  assert.deepEqual(m.team.map((t) => t.id), [ids.rep]);
  assert.equal(typeof m.team[0].present, 'boolean');
  // Planned today but not reported shows as a gap.
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const gapDoc = (await call('/api/doctors', { token: admin, method: 'POST', json: { name: 'Dr Gap', assignTo: [ids.rep2] } })).body.id;
  await call('/api/plans', { token: rep2, method: 'POST', json: { date: today, doctorIds: [gapDoc] } });
  assert.ok((await call('/api/home', { token: rep2 })).body.dcrGaps.some((g) => g.doctorId === gapDoc));
  assert.ok((await call('/api/home', { token: rep2 })).body.rcpa.noChemist.includes('Dr Gap'));
  // Compliance: met / never met on the rep's list.
  const c = (await call('/api/compliance', { token: rep2 })).body;
  assert.ok(c.metDoctors.some((d) => d.doctorId === ids.doc2 && d.dates.length >= 1));
  assert.ok(c.neverMetDoctors.some((d) => d.doctorId === gapDoc));
  assert.equal((await call(`/api/compliance?userId=${ids.rep2}`, { token: mgr })).status, 403);
  assert.equal((await call(`/api/compliance?userId=${ids.rep}`, { token: mgr })).status, 200);
});

test('attendance left open from an earlier day is closed at 11 PM that day', async () => {
  const { getTenant } = await import('../src/db/tenants.js');
  const [[org]] = await platform.query("SELECT id FROM organizations WHERE slug = 'field-co'");
  const t = await getTenant(org.id);
  const y = new Date(Date.now() - 86400000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  await t.db.query("INSERT INTO attendance (user_id, work_date, work_type, clock_in_at, status) VALUES (?, ?, 'Doctor Calls', ?, 'Present')", [ids.mgr, y, `${y} 09:30:00`]);
  const rows = (await call(`/api/attendance?from=${y}&to=${y}&userId=${ids.mgr}`, { token: admin })).body;
  assert.equal(String(rows[0].clock_out_at).slice(11, 16), '23:00');
  assert.equal(rows[0].auto_clocked_out, 1);
});

test('attendance: clock in/out, GPS distance, no double clock-in', async () => {
  assert.equal((await call('/api/attendance/clock-out', { token: rep, method: 'POST', json: {} })).status, 409);
  assert.equal((await call('/api/attendance/clock-in', { token: rep, method: 'POST', json: { lat: 12.9716, lng: 77.5946 } })).status, 201);
  assert.equal((await call('/api/attendance/clock-in', { token: rep, method: 'POST', json: {} })).status, 409);
  const pings = await call('/api/attendance/pings', {
    token: rep, method: 'POST',
    json: { pings: [{ lat: 12.9716, lng: 77.5946, recordedAt: new Date(Date.now() - 60000).toISOString() }, { lat: 12.9816, lng: 77.5946 }] },
  });
  assert.equal(pings.body.saved, 2);
  assert.equal((await call('/api/attendance/pings', { token: rep, method: 'POST', json: { pings: [{ lat: 95, lng: 0 }] } })).status, 400);
  const out = await call('/api/attendance/clock-out', { token: rep, method: 'POST', json: { lat: 12.9816, lng: 77.5946 } });
  assert.equal(out.status, 200);
  assert.ok(out.body.totalDistanceKm > 1 && out.body.totalDistanceKm < 1.3, `distance ${out.body.totalDistanceKm}`);
  assert.equal((await call('/api/attendance/clock-out', { token: rep, method: 'POST', json: {} })).status, 409);
  const today_ = await call('/api/attendance/today', { token: rep });
  assert.ok(today_.body.clock_out_at);
  assert.equal((await call('/api/attendance', { token: mgr })).body.filter((a) => a.user_id === ids.rep).length, 1);
});

test('expenses: submit, only the right manager (or admin) decides, once', async () => {
  const e = await call('/api/expenses', { token: rep, method: 'POST', json: { date: today, category: 'Travel', amount: 450.5 } });
  assert.equal(e.status, 201);
  const e2 = await call('/api/expenses', { token: rep2, method: 'POST', json: { date: today, category: 'Food', amount: 200 } });
  assert.equal((await call('/api/expenses', { token: rep, method: 'POST', json: { date: '2999-01-01', category: 'Travel', amount: 5 } })).status, 400);
  assert.equal((await call('/api/expenses', { token: rep, method: 'POST', json: { date: today, category: 'Travel', amount: -5 } })).status, 400);
  const dec = (id, token, status = 'Approved') => call(`/api/expenses/${id}/decision`, { token, method: 'PATCH', json: { status } });
  assert.equal((await dec(e.body.id, rep)).status, 403, 'reps cannot approve');
  assert.equal((await dec(e2.body.id, mgr)).status, 403, 'manager cannot decide for someone outside their team');
  assert.equal((await dec(e.body.id, mgr)).status, 200);
  assert.equal((await dec(e.body.id, mgr, 'Rejected')).status, 409, 'cannot decide twice');
  assert.equal((await dec(e2.body.id, admin, 'Rejected')).status, 200);
  const mine = await call('/api/expenses', { token: rep });
  assert.equal(mine.body[0].status, 'Approved');
  assert.equal(mine.body.length, 1);
  assert.equal((await call('/api/expenses?status=Rejected', { token: admin })).body.length, 1);
});

test('leaves: day count, overlap guard, approval rules', async () => {
  const from = daysAgo(-5), to = daysAgo(-7);
  const l = await call('/api/leaves', { token: rep, method: 'POST', json: { fromDate: from, toDate: to, leaveType: 'Casual', reason: 'Family' } });
  assert.equal(l.status, 201);
  assert.equal(l.body.days, 3);
  assert.equal((await call('/api/leaves', { token: rep, method: 'POST', json: { fromDate: to, toDate: daysAgo(-9), leaveType: 'Sick' } })).status, 409);
  assert.equal((await call('/api/leaves', { token: rep, method: 'POST', json: { fromDate: to, toDate: from, leaveType: 'Sick' } })).status, 400);
  const dec = (token) => call(`/api/leaves/${l.body.id}/decision`, { token, method: 'PATCH', json: { status: 'Approved' } });
  assert.equal((await dec(rep)).status, 403);
  assert.equal((await dec(mgr)).status, 200);
  assert.equal((await dec(admin)).status, 409);
  assert.equal((await call('/api/leaves', { token: mgr })).body.length, 1);
  assert.equal((await call('/api/leaves', { token: rep2 })).body.length, 0);
});

test('targets: managers set for their team only; reps read their own', async () => {
  const month = today.slice(0, 7);
  const put = (token, userId, extra = {}) => call('/api/targets', { token, method: 'PUT', json: { userId, productId: ids.product, month, targetQty: 100, targetValue: 12000, ...extra } });
  assert.equal((await put(mgr, ids.rep)).status, 200);
  assert.equal((await put(mgr, ids.mgr)).status, 403, 'not for themselves');
  assert.equal((await put(mgr, ids.rep2)).status, 403, 'not outside the team');
  assert.equal((await put(rep, ids.rep)).status, 403, 'reps cannot set targets');
  // re-setting keeps achievements unless supplied
  assert.equal((await put(admin, ids.rep, { achievedQty: 40, achievedValue: 4800 })).status, 200);
  assert.equal((await put(mgr, ids.rep, { targetQty: 120 })).status, 200);
  const mine = await call(`/api/targets?month=${month}`, { token: rep });
  assert.equal(mine.body.length, 1);
  assert.equal(mine.body[0].target_qty, 120);
  assert.equal(mine.body[0].achieved_qty, 40);
  assert.equal((await call('/api/targets?month=2026-13', { token: rep })).status, 400);
  assert.equal((await call(`/api/targets?month=${month}`, { token: rep2 })).body.length, 0);
});

test('managers list only their own team, admins list everyone', async () => {
  const m = await call('/api/users', { token: mgr });
  assert.deepEqual(m.body.map((u) => u.username).sort(), ['mgr', 'rep']);
  assert.equal((await call('/api/users', { token: admin })).body.length, 4);
});

test('holidays: admin manages, everyone reads', async () => {
  assert.equal((await call('/api/holidays', { token: rep, method: 'POST', json: { date: '2026-11-08', title: 'Diwali' } })).status, 403);
  assert.equal((await call('/api/holidays', { token: admin, method: 'POST', json: { date: '2026-11-08', title: 'Diwali' } })).status, 201);
  assert.equal((await call('/api/holidays', { token: rep })).body.length, 1);
  assert.equal((await call('/api/holidays', { token: other })).body.length, 0);
});
