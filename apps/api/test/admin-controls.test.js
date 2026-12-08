import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, today } from './kit.js';

let k, call, t, id;
const day = (n) => new Date(Date.now() + n * 86400000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
before(async () => { k = await boot('admin-ctl-co'); ({ call, t, id } = k); });
after(() => k.stop());

test('only an admin can remove users; they cannot remove themselves or the last admin', async () => {
  const gone = (await call('/api/users', t.admin, 'POST', { username: 'tempuser', password: 'password-12345', fullName: 'Temp User', role: 'L1' })).body.id;
  assert.equal((await call(`/api/users/${gone}`, t.mgr, 'DELETE')).status, 403);
  assert.equal((await call(`/api/users/${gone}`, t.rep, 'DELETE')).status, 403);
  assert.equal((await call(`/api/users/${id.rep}`, t.mgr, 'DELETE')).status, 403);
  const me = (await call('/api/auth/me', t.admin)).body.user.id;
  assert.equal((await call(`/api/users/${me}`, t.admin, 'DELETE')).status, 400);
  const r = await call(`/api/users/${gone}`, t.admin, 'DELETE');
  assert.equal(r.status, 200); assert.equal(r.body.removed, true);
  assert.equal((await call(`/api/users/${gone}`, t.admin, 'DELETE')).status, 404);
});

test('admin deletes a doctor; non-admins cannot; a doctor with history is switched off instead', async () => {
  const mk = async (name) => (await call('/api/doctors', t.admin, 'POST', { name, assignTo: [id.rep] })).body.id;
  const clean = await mk('Dr Clean'), used = await mk('Dr Used');
  assert.equal((await call(`/api/doctors/${clean}`, t.mgr, 'DELETE')).status, 403);
  assert.equal((await call(`/api/doctors/${clean}`, t.rep, 'DELETE')).status, 403);
  const r = await call(`/api/doctors/${clean}`, t.admin, 'DELETE');
  assert.equal(r.status, 200); assert.equal(r.body.removed, true);
  const db = await k.tenantDb();
  await db.query('INSERT INTO dcr_visits (user_id, doctor_id, visit_date) VALUES (?,?,?)', [id.rep, used, today]);
  const r2 = await call(`/api/doctors/${used}`, t.admin, 'DELETE');
  assert.equal(r2.status, 200);
  assert.equal(r2.body.removed, false);
  assert.equal((await call('/api/doctors', t.admin)).body.some((d) => d.id === used), false);
});

test('admin manages call plans and tour plans for anyone; others cannot', async () => {
  const doc = (await call('/api/doctors', t.admin, 'POST', { name: 'Dr Plan', assignTo: [id.rep] })).body.id;
  const add = await call('/api/plans', t.admin, 'POST', { date: day(2), userId: id.rep, doctorIds: [doc] });
  assert.equal(add.status, 201);
  const plan = (await call(`/api/plans?from=${day(2)}&to=${day(2)}`, t.admin)).body.find((p) => p.doctor_id === doc);
  assert.equal((await call(`/api/plans/${plan.id}`, t.rep, 'PATCH', { date: day(3) })).status, 403);
  assert.equal((await call(`/api/plans/${plan.id}`, t.mgr, 'PATCH', { date: day(3) })).status, 403);
  assert.equal((await call(`/api/plans/${plan.id}`, t.admin, 'PATCH', { date: day(3) })).status, 200);
  assert.equal((await call(`/api/plans?from=${day(3)}&to=${day(3)}`, t.rep)).body.some((p) => p.id === plan.id), true);
  assert.equal((await call(`/api/plans/${plan.id}`, t.admin, 'DELETE')).status, 200);

  const put = await call('/api/tours', t.admin, 'PUT', { date: day(4), workType: 'Meeting', userId: id.rep2 });
  assert.equal(put.status, 200);
  const month = day(4).slice(0, 7);
  assert.equal((await call(`/api/tours?month=${month}`, t.admin)).body.some((r) => r.user_id === id.rep2 && r.work_type === 'Meeting'), true);
  // a manager's userId is ignored: it edits their own plan, never someone else's
  await call('/api/tours', t.mgr, 'PUT', { date: day(5), workType: 'Office', userId: id.rep2 });
  assert.equal((await call(`/api/tours?month=${day(5).slice(0, 7)}`, t.admin)).body.some((r) => r.user_id === id.rep2 && r.plan_date.slice(0, 10) === day(5)), false);
  assert.equal((await call(`/api/tours/${day(4)}?userId=${id.rep2}`, t.mgr, 'DELETE')).status === 200, true); // ok, but only their own date is touched: the admin delete below still finds rep2's plan
  assert.equal((await call(`/api/tours/${day(4)}?userId=${id.rep2}`, t.admin, 'DELETE')).status, 200);
});

const person = async (userId) => (await call('/api/users', t.admin)).body.find((u) => u.id === userId);
const base = (over = {}) => ({ fullName: 'Edit Person', role: 'L1', ...over });
const newUser = async (username, over = {}) => (await call('/api/users', t.admin, 'POST', { username, password: 'password-12345', fullName: `${username} person`, role: 'L1', ...over })).body.id;
const signIn = (username, password) => call('/api/auth/login', null, 'POST', { company: 'admin-ctl-co', username, password });
const directory = async (username) => (await k.platform.query('SELECT d.email, d.phone, d.email_verified_at FROM user_directory d JOIN organizations o ON o.id = d.org_id WHERE o.slug = ? AND d.username = ?', ['admin-ctl-co', username]))[0][0];

test('only an admin can edit users', async () => {
  assert.equal((await call(`/api/users/${id.rep}`, t.mgr, 'PUT', base())).status, 403);
  assert.equal((await call(`/api/users/${id.rep}`, t.rep, 'PUT', base())).status, 403);
  assert.equal((await call(`/api/users/${id.rep}`, t.other, 'PUT', base({ fullName: 'Other Company' }))).status === 200, false);
  assert.equal((await person(id.rep)).full_name, 'prep person');
});

test('admin edits details, managers and password; the directory follows and old sessions end', async () => {
  const uid = await newUser('editme', { email: 'old@example.com' });
  const old = (await signIn('editme', 'password-12345')).body.token;
  await k.platform.query("UPDATE user_directory SET email_verified_at = NOW() WHERE username = 'editme'");

  // same email: still verified, sessions stay
  const keep = await call(`/api/users/${uid}`, t.admin, 'PUT', base({ email: 'old@example.com', phone: '9000000001', managerIds: [id.mgr, id.mgr] }));
  assert.equal(keep.status, 200);
  assert.ok((await directory('editme')).email_verified_at);
  assert.equal((await call('/api/auth/me', old)).status, 200);

  await new Promise((r) => setTimeout(r, 1100)); // tokens are timestamped in whole seconds
  const r = await call(`/api/users/${uid}`, t.admin, 'PUT', base({ fullName: 'Edited Name', designation: 'Senior rep', role: 'L2', email: 'new@example.com', phone: '9000000002', managerIds: [], password: 'brand-new-password' }));
  assert.equal(r.status, 200);
  const u = await person(uid);
  assert.deepEqual([u.username, u.full_name, u.designation, u.role, u.email, u.phone, u.manager_ids], ['editme', 'Edited Name', 'Senior rep', 'L2', 'new@example.com', '9000000002', []]);
  const d = await directory('editme');
  assert.deepEqual([d.email, d.phone, d.email_verified_at], ['new@example.com', '9000000002', null]);
  assert.equal((await call('/api/auth/me', old)).status, 401);
  assert.equal((await signIn('editme', 'password-12345')).status, 401);
  assert.equal((await signIn('editme', 'brand-new-password')).status, 200);

  // left out = unchanged, empty = cleared
  assert.equal((await call(`/api/users/${uid}`, t.admin, 'PUT', base({ role: 'L2', designation: '' }))).status, 200);
  const v = await person(uid);
  assert.deepEqual([v.designation, v.email, v.phone], [null, 'new@example.com', '9000000002']);
  assert.equal((await signIn('editme', 'brand-new-password')).status, 200);

  assert.equal((await call(`/api/users/${uid}`, t.admin, 'PUT', base({ password: 'short' }))).status, 400);
  assert.equal((await call('/api/users/999999', t.admin, 'PUT', base())).status, 404);
});

test('manager changes cannot point at yourself, at nobody, or round in a loop', async () => {
  const top = await newUser('looptop', { role: 'L3' });
  const mid = await newUser('loopmid', { role: 'L2', managerIds: [top] });
  const low = await newUser('looplow', { managerIds: [mid] });
  const put = (uid, managerIds, role) => call(`/api/users/${uid}`, t.admin, 'PUT', base({ role, managerIds }));
  assert.equal((await put(top, [top], 'L3')).status, 400);
  assert.equal((await put(top, [999999], 'L3')).status, 400);
  assert.equal((await put(top, [mid], 'L3')).status, 400);
  assert.equal((await put(top, [low], 'L3')).status, 400);
  assert.deepEqual((await person(top)).manager_ids, []);
  assert.deepEqual((await person(mid)).manager_ids, [top]); // a refused edit leaves the chain alone
  assert.equal((await put(low, [top], 'L1')).status, 200);
  assert.deepEqual((await person(low)).manager_ids, [top]);
});

test('an admin cannot demote themselves or reset their own password here, and one admin always remains', async () => {
  const me = (await call('/api/auth/me', t.admin)).body.user.id;
  assert.equal((await call(`/api/users/${me}`, t.admin, 'PUT', base({ role: 'L3' }))).status, 400); // sole admin
  assert.equal((await call(`/api/users/${me}`, t.admin, 'PUT', base({ role: 'admin', password: 'brand-new-password' }))).status, 400);
  assert.equal((await call(`/api/users/${me}`, t.admin, 'PUT', base({ role: 'admin', fullName: 'padmin person' }))).status, 200);

  const second = await newUser('admintwo', { role: 'admin' });
  const t2 = (await signIn('admintwo', 'password-12345')).body.token;
  // two admins demoting each other at the same moment: only one can win
  const both = await Promise.all([
    call(`/api/users/${second}`, t.admin, 'PUT', base({ role: 'L1' })),
    call(`/api/users/${me}`, t2, 'PUT', base({ role: 'L1' })),
  ]);
  assert.equal(both.filter((r) => r.status === 200).length, 1);
  const [[{ n }]] = await (await k.tenantDb()).query("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND status = 'active'");
  assert.equal(n, 1);
});
