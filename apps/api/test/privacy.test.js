// Privacy and compliance tooling: notices and consent records, exports, doctor erasure, request register,
// retention, company audit log, password rules, security headers and the GST split on DOSE's own invoices.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, PW } from './kit.js';

let k;
before(async () => { k = await boot('privacy-co'); });
after(async () => { await k?.stop(); });

const call = (...a) => k.call(...a);

test('sign-up records the accepted Terms, Privacy Policy and DPA versions, and refuses weak passwords', async () => {
  const weak = await call('/api/signup', null, 'POST', { companyName: 'Weak Co', companyCode: 'weak-co', adminName: 'Wes', adminUsername: 'wadmin', adminEmail: 'w@example.com', password: 'password123' });
  assert.equal(weak.status, 400);
  assert.match(weak.body.error, /too common/);
  const own = await call('/api/signup', null, 'POST', { companyName: 'Weak Co', companyCode: 'weak-co', adminName: 'Wes', adminUsername: 'wadmin', adminEmail: 'w@example.com', password: 'wadmin-secret-99' });
  assert.equal(own.status, 400);
  assert.match(own.body.error, /username/);

  const ok = await call('/api/signup', null, 'POST', { companyName: 'Terms Co', companyCode: 'terms-co', adminName: 'Tia', adminUsername: 'tadmin', adminEmail: 't@example.com', password: PW, acceptTerms: true });
  assert.equal(ok.status, 201);
  const [rows] = await k.platform.query('SELECT document, version, username FROM legal_acceptances WHERE org_id = ? ORDER BY document', [ok.body.company.id]);
  assert.deepEqual(rows.map((r) => r.document), ['dpa', 'privacy', 'terms']);
  assert.ok(rows.every((r) => r.username === 'tadmin' && /^\d{4}-\d{2}-\d{2}$/.test(r.version)));
});

test('changing to a weak password is refused', async () => {
  const r = await call('/api/auth/change-password', k.t.lone, 'POST', { current: PW, password: '1234567890' });
  assert.equal(r.status, 400);
});

test('location notice: pending until acknowledged, versioned, withdrawable, and visible to the admin', async () => {
  let n = (await call('/api/privacy/notices', k.t.rep)).body;
  assert.deepEqual(n.pending.map((p) => p.purpose), ['location']);
  const version = n.versions.location;

  assert.equal((await call('/api/privacy/consents', k.t.rep, 'POST', { purpose: 'location', version: '1999-01-01', action: 'granted' })).status, 409);
  assert.equal((await call('/api/privacy/consents', k.t.rep, 'POST', { purpose: 'location', version, action: 'granted' })).status, 201);
  n = (await call('/api/privacy/notices', k.t.rep)).body;
  assert.deepEqual(n.pending, []);
  assert.equal(n.mine.location.action, 'granted');

  await call('/api/privacy/consents', k.t.rep2, 'POST', { purpose: 'location', version, action: 'granted' });
  await call('/api/privacy/consents', k.t.rep2, 'POST', { purpose: 'location', version, action: 'withdrawn' });
  n = (await call('/api/privacy/notices', k.t.rep2)).body;
  assert.equal(n.pending[0].withdrawn, true);

  assert.equal((await call('/api/privacy/consents', k.t.rep)).status, 403); // admin only
  const list = (await call('/api/privacy/consents', k.t.admin)).body;
  const by = Object.fromEntries(list.people.map((p) => [p.id, p.notices.location]));
  assert.equal(by[k.id.rep].action, 'granted');
  assert.equal(by[k.id.rep].current, true);
  assert.equal(by[k.id.rep2].action, 'withdrawn');
  assert.equal(by[k.id.lone], null);
});

test('GPS points are not stored for someone who has not clocked in today', async () => {
  const r = await call('/api/attendance/pings', k.t.lone, 'POST', { pings: [{ lat: 17.44, lng: 78.38 }] });
  assert.equal(r.status, 201);
  assert.equal(r.body.saved, 0);
  const db = await k.tenantDb();
  const [[{ n }]] = await db.query('SELECT COUNT(*) AS n FROM location_pings WHERE user_id = ?', [k.id.lone]);
  assert.equal(Number(n), 0);

  await call('/api/attendance/clock-in', k.t.lone, 'POST', { workType: 'Doctor Calls', lat: 17.44, lng: 78.38 });
  assert.equal((await call('/api/attendance/pings', k.t.lone, 'POST', { pings: [{ lat: 17.44, lng: 78.38 }] })).body.saved, 1);
});

test('everyone can download their own data; only the admin can download someone else\'s', async () => {
  const mine = await call('/api/privacy/me/export', k.t.rep);
  assert.equal(mine.status, 200);
  assert.equal(mine.body.person.id, k.id.rep);
  assert.equal(mine.body.person.password_hash, undefined);
  assert.ok(mine.body.records['consents.user_id'].length >= 1);

  assert.equal((await call(`/api/privacy/people/${k.id.rep2}/export`, k.t.rep)).status, 403);
  const theirs = await call(`/api/privacy/people/${k.id.lone}/export`, k.t.admin);
  assert.equal(theirs.status, 200);
  assert.equal(theirs.body.records['attendance.user_id'].length, 1);
  assert.equal(theirs.body.records['location_pings.user_id'].length, 1);
  assert.equal((await call('/api/privacy/people/99999/export', k.t.admin)).status, 404);
});

test('a doctor can be exported, then erased: identity gone, call records kept', async () => {
  const docId = (await call('/api/doctors', k.t.admin, 'POST', { name: 'Dr Erase Me', phone: '9876543210', address: '1 Clinic Road', assignTo: [k.id.rep] })).body.id;
  assert.ok(docId);
  const db = await k.tenantDb();
  await db.query("INSERT INTO dcr_visits (user_id, doctor_id, visit_date) VALUES (?, ?, CURDATE())", [k.id.rep, docId]);

  const exp = await call(`/api/privacy/doctors/${docId}/export`, k.t.admin);
  assert.equal(exp.status, 200);
  assert.equal(exp.body.doctor.name, 'Dr Erase Me');
  assert.equal(exp.body.records.dcr_visits.length, 1);

  assert.equal((await call(`/api/privacy/doctors/${docId}/anonymise`, k.t.admin, 'POST', {})).status, 400); // must confirm
  assert.equal((await call(`/api/privacy/doctors/${docId}/anonymise`, k.t.mgr, 'POST', { confirm: true })).status, 403);
  const reqId = (await call('/api/privacy/requests', k.t.admin, 'POST', { subjectKind: 'doctor', subjectRef: String(docId), subjectName: 'Dr Erase Me', kind: 'erasure' })).body.id;
  assert.equal((await call(`/api/privacy/doctors/${docId}/anonymise`, k.t.admin, 'POST', { confirm: true, requestId: reqId })).status, 200);
  assert.equal((await call(`/api/privacy/doctors/${docId}/anonymise`, k.t.admin, 'POST', { confirm: true })).status, 409);

  const [[d]] = await db.query('SELECT name, phone, address, is_active, anonymised_at FROM doctors WHERE id = ?', [docId]);
  assert.equal(d.name, `Erased doctor #${docId}`);
  assert.equal(d.phone, null);
  assert.equal(d.address, null);
  assert.equal(d.is_active, 0);
  assert.ok(d.anonymised_at);
  const [[{ n }]] = await db.query('SELECT COUNT(*) AS n FROM dcr_visits WHERE doctor_id = ?', [docId]);
  assert.equal(Number(n), 1);
  const reqs = (await call('/api/privacy/requests', k.t.admin)).body;
  assert.equal(reqs.find((r) => r.id === reqId).status, 'done');
});

test('request register: due date, closing needs an outcome, overdue shows', async () => {
  const r = await call('/api/privacy/requests', k.t.admin, 'POST', { subjectKind: 'employee', subjectName: 'Former rep', kind: 'access', receivedOn: '2026-01-01', dueDays: 30 });
  assert.equal(r.status, 201);
  const row = (await call('/api/privacy/requests', k.t.admin)).body.find((x) => x.id === r.body.id);
  assert.equal(String(row.due_on).slice(0, 10), '2026-01-31');
  assert.equal(row.overdue, true);
  assert.equal((await call(`/api/privacy/requests/${r.body.id}`, k.t.admin, 'PATCH', { status: 'done' })).status, 400);
  assert.equal((await call(`/api/privacy/requests/${r.body.id}`, k.t.admin, 'PATCH', { status: 'done', outcome: 'Export emailed' })).status, 200);
  assert.equal((await call('/api/privacy/requests', k.t.rep)).status, 403);
});

test('retention: a new company starts with the suggested periods; unset keeps everything; a setting deletes older GPS points and is audited', async () => {
  const { applyRetentionFor } = await import('../src/lib/retention.js');
  const db = await k.tenantDb();
  await db.query('INSERT INTO location_pings (user_id, latitude, longitude, recorded_at) VALUES (?, 17.4, 78.3, DATE_SUB(NOW(), INTERVAL 400 DAY))', [k.id.rep]);
  const start = (await call('/api/privacy/retention', k.t.admin)).body;
  assert.deepEqual([start.location_pings.days, start.notifications.days, start.audit_log.days], [365, 180, null]);
  assert.equal((await call('/api/privacy/retention', k.t.admin, 'PUT', { location_pings: null, notifications: null })).status, 200);
  assert.deepEqual(await applyRetentionFor(db), {}); // nothing set: nothing deleted
  assert.equal((await call('/api/privacy/retention', k.t.admin, 'PUT', { location_pings: 5 })).status, 400); // below the floor
  assert.equal((await call('/api/privacy/retention', k.t.admin, 'PUT', { location_pings: 365 })).status, 200);
  assert.equal((await call('/api/privacy/retention', k.t.admin)).body.location_pings.days, 365);
  const out = await applyRetentionFor(db);
  assert.equal(out.location_pings, 1);
  const [[{ n }]] = await db.query("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'retention.applied'");
  assert.equal(Number(n), 1);
  await call('/api/privacy/retention', k.t.admin, 'PUT', { location_pings: null });
  assert.equal((await call('/api/privacy/retention', k.t.admin)).body.location_pings.days, null);
});

test('company audit log records admin changes and exports; only the admin can read it', async () => {
  await call('/api/holidays', k.t.admin, 'POST', { date: '2026-12-25', title: 'Christmas' });
  await new Promise((r) => setTimeout(r, 150)); // written after the response
  const log = (await call('/api/privacy/audit', k.t.admin)).body;
  assert.ok(log.some((e) => e.action === 'admin.request' && /POST \/api\/holidays/.test(e.meta)));
  assert.ok(log.some((e) => e.action === 'privacy.doctor_erased'));
  assert.ok(log.some((e) => e.action === 'privacy.employee_export'));
  assert.equal((await call('/api/privacy/audit', k.t.mgr)).status, 403);
});

test('API answers are not cached and browser features are restricted', async () => {
  const r = await call('/api/auth/me', k.t.rep, 'GET', undefined, { raw: true });
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.match(r.headers.get('permissions-policy'), /geolocation=\(self\)/);
  assert.match(r.headers.get('permissions-policy'), /microphone=\(\)/);
  assert.ok(r.headers.get('strict-transport-security'));
});

test('DOSE invoices split GST into CGST and SGST in the same state, IGST across states', async () => {
  const { gstSplit } = await import('../src/billing/invoices.js');
  assert.deepEqual(gstSplit({ gstPaise: 1801, sellerGstin: '36AAOCM4584C1Z8', buyerGstin: '36ABCDE1234F1Z5' }),
    { inter: false, place: { code: '36', name: 'Telangana' }, cgst: 900, sgst: 901 });
  assert.deepEqual(gstSplit({ gstPaise: 1800, sellerGstin: '36AAOCM4584C1Z8', buyerGstin: '27ABCDE1234F1Z5' }),
    { inter: true, place: { code: '27', name: 'Maharashtra' }, igst: 1800 });
  assert.equal(gstSplit({ gstPaise: 1800, sellerGstin: '36AAOCM4584C1Z8', buyerGstin: null }).inter, false);
});
