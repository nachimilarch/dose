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
