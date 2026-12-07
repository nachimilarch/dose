import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, AT, NEAR, today, daysAgo } from './kit.js';

// a 1x1 PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
let k, call, t, id, db;
before(async () => {
  k = await boot('exp-co'); ({ call, t, id } = k);
  db = await k.tenantDb();
  const mgrDoc = (await call('/api/doctors', t.admin, 'POST', { name: 'Dr Local', assignTo: [id.rep] })).body.id;
  const exDoc = (await call('/api/doctors', t.admin, 'POST', { name: 'Dr Faraway', hq: 'Warangal', exStation: true, assignTo: [id.rep] })).body.id;
  // two days of work: yesterday at HQ (12.5 km), the day before ex-station (80 km)
  const att = async (date, km) => db.query("INSERT INTO attendance (user_id, work_date, work_type, status, clock_in_at, clock_out_at, total_distance_km) VALUES (?,?, 'Doctor Calls', 'Present', ?, ?, ?)", [id.rep, date, `${date} 09:00:00`, `${date} 18:00:00`, km]);
  await att(daysAgo(1), 12.5); await att(daysAgo(2), 80);
  await db.query('INSERT INTO dcr_visits (user_id, doctor_id, visit_date, visit_time) VALUES (?,?,?,?)', [id.rep, mgrDoc, daysAgo(1), '10:00:00']);
  await db.query('INSERT INTO dcr_visits (user_id, doctor_id, visit_date, visit_time) VALUES (?,?,?,?)', [id.rep, exDoc, daysAgo(2), '10:00:00']);
});
after(() => k.stop());
const policy = (over = {}) => call('/api/expense-policy', t.admin, 'PUT', { role: 'L1', daHq: 300, daExstation: 600, taPerKm: 4, lodgingLimit: 1500, foodLimit: 400, dailyLimit: 3000, billRequiredAbove: 500, ...over });

test('only an admin sets grade rules; a rep sees their own grade only', async () => {
  assert.equal((await policy()).status, 200);
  assert.equal((await call('/api/expense-policy', t.rep, 'PUT', { role: 'L1', daHq: 1, daExstation: 1, taPerKm: 1, lodgingLimit: null, foodLimit: null, dailyLimit: null, billRequiredAbove: null })).status, 403);
  const own = (await call('/api/expense-policy', t.rep)).body;
  assert.deepEqual(own.map((r) => [r.role, r.daHq, r.taPerKm]), [['L1', 300, 4]]);
  assert.equal((await call('/api/expense-policy', t.admin)).body.length, 3);
});

test('auto DA/TA: HQ day, ex-station day, distance by GPS; safe to repeat; nothing for days not worked', async () => {
  const prev = await call(`/api/expenses/auto-preview?from=${daysAgo(3)}&to=${daysAgo(1)}`, t.rep);
  assert.deepEqual(prev.body.map((d) => [d.skip ?? [d.da, d.ta, d.exStation]]).map((x) => x[0]), ['No attendance or calls that day', [600, 320, true], [300, 50, false]]);
  const r = await call('/api/expenses/auto', t.rep, 'POST', { from: daysAgo(3), to: daysAgo(1) });
  assert.equal(r.status, 201); assert.equal(r.body.total, 600 + 320 + 300 + 50);
  assert.equal(r.body.created.length, 4);
  const again = await call('/api/expenses/auto', t.rep, 'POST', { from: daysAgo(3), to: daysAgo(1) });
  assert.equal(again.body.created.length, 4); // pending claims are refreshed, not doubled
  const list = (await call('/api/expenses', t.rep)).body;
  assert.equal(list.length, 4);
  assert.deepEqual(list.map((e) => e.category).sort(), ['Daily allowance', 'Daily allowance', 'Travel (auto)', 'Travel (auto)']);
  // once the manager decides one, it is final and is not re-claimed
  assert.equal((await call(`/api/expenses/${list[0].id}/decision`, t.mgr, 'PATCH', { status: 'Approved' })).status, 200);
  const third = await call('/api/expenses/auto', t.rep, 'POST', { from: daysAgo(3), to: daysAgo(1) });
  assert.equal(third.body.created.length, 3);
  assert.ok(third.body.skipped.some((s) => /Already approved/.test(s.reason)));
  assert.equal((await call('/api/expenses/auto', t.rep, 'POST', { date: '2999-01-01' })).status, 400);
  assert.equal((await call('/api/expenses/auto', t.admin, 'POST', { date: daysAgo(1) })).status, 409); // admins have no grade
  assert.equal((await call(`/api/expenses/auto-preview?date=${daysAgo(1)}`, t.other)).status, 409);
});

test('grade limits: per category and per day, rejected claims do not count', async () => {
  const post = (cat, amount, date = daysAgo(5)) => call('/api/expenses', t.rep, 'POST', { date, category: cat, amount });
  assert.equal((await post('Lodging', 1600)).status, 422);
  assert.equal((await post('Lodging', 1400)).status, 201);
  const over = await post('Lodging', 200);
  assert.equal(over.status, 422); assert.equal(over.body.code, 'OVER_LIMIT'); assert.match(over.body.error, /already claimed/);
  assert.equal((await post('Food', 390)).status, 201);
  assert.equal((await post('Phone', 1300)).status, 422); // 1400 + 390 + 1300 > 3000 a day
  const lodging = (await call('/api/expenses', t.rep)).body.find((e) => e.category === 'Lodging');
  await call(`/api/expenses/${lodging.id}/decision`, t.mgr, 'PATCH', { status: 'Rejected' });
  assert.equal((await post('Phone', 1300)).status, 201);
  // an admin has no grade, so no limits; other companies are untouched
  assert.equal((await call('/api/expenses', t.admin, 'POST', { date: daysAgo(5), category: 'Lodging', amount: 9000 })).status, 201);
  await policy({ dailyLimit: null, lodgingLimit: null, foodLimit: null });
  assert.equal((await post('Lodging', 9000, daysAgo(6))).status, 201);
});

test('bill photos: required above the threshold before approval; image only; private to the claim', async () => {
  const mk = (amount) => call('/api/expenses', t.rep, 'POST', { date: daysAgo(7), category: amount > 1000 ? 'Lodging' : 'Fuel', amount, description: `claim ${amount}` });
  const big = (await mk(1800)).body.id, small = (await mk(450)).body.id;
  const list = (await call('/api/expenses', t.mgr)).body;
  assert.equal(list.find((e) => e.id === big).needs_bill, true);
  assert.equal(list.find((e) => e.id === small).needs_bill, false);
  const blocked = await call(`/api/expenses/${big}/decision`, t.mgr, 'PATCH', { status: 'Approved' });
  assert.equal(blocked.status, 409); assert.equal(blocked.body.code, 'BILL_REQUIRED');
  assert.equal((await call(`/api/expenses/${small}/decision`, t.mgr, 'PATCH', { status: 'Approved' })).status, 200); // below the threshold
  const up = (tok, buf, name = 'bill.png') => { const form = new FormData(); form.append('bill', new Blob([buf]), name); return call(`/api/expenses/${big}/bill`, tok, 'POST', undefined, { form }); };
  assert.equal((await up(t.rep, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'x.svg')).status, 400);
  assert.equal((await up(t.rep2, PNG)).status, 404); // not their claim
  assert.equal((await up(t.rep, PNG)).status, 201);
  assert.equal((await call('/api/expenses', t.mgr)).body.find((e) => e.id === big).has_bill, true);
  const view = (tok) => call(`/api/expenses/${big}/bill`, tok, 'GET', undefined, { raw: true });
  const seen = await view(t.mgr);
  assert.equal(seen.status, 200); assert.equal(seen.headers.get('content-type'), 'image/png');
  assert.equal((await view(t.rep)).status, 200);
  assert.equal((await view(t.rep2)).status, 404); // a colleague, not a manager
  assert.equal((await view(t.other)).status, 404);
  assert.equal((await call(`/api/expenses/${big}/decision`, t.mgr, 'PATCH', { status: 'Approved' })).status, 200);
  assert.equal((await up(t.rep, PNG)).status, 409); // decided claims are final
});
