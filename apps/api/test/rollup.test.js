import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, today, daysAgo } from './kit.js';

const month = today.slice(0, 7);
let k, call, t, id, db;
before(async () => {
  k = await boot('roll-co'); ({ call, t, id } = k);
  db = await k.tenantDb();
  const doc = async (name, user) => (await call('/api/doctors', t.admin, 'POST', { name, category: 'A', assignTo: [user] })).body.id;
  id.d1 = await doc('Dr One', id.rep); id.d2 = await doc('Dr Two', id.rep2); id.d3 = await doc('Dr Three', id.lone);
  const visit = (u, d, date) => db.query('INSERT INTO dcr_visits (user_id, doctor_id, visit_date, visit_time) VALUES (?,?,?,?)', [u, d, date, '10:00:00']);
  const att = (u, date) => db.query("INSERT IGNORE INTO attendance (user_id, work_date, work_type, status) VALUES (?,?, 'Doctor Calls', 'Present')", [u, date]);
  // this month: rep 3 calls on 3 days, rep2 1 call, lone nothing. Same days last month: rep 1 call.
  const first = `${month}-01`;
  for (const [u, d, n] of [[id.rep, id.d1, 1], [id.rep, id.d1, 2], [id.rep, id.d1, 3], [id.rep2, id.d2, 1]]) { await visit(u, d, `${month}-0${n}`); await att(u, `${month}-0${n}`); }
  const prev = new Date(`${first}T00:00:00Z`); prev.setUTCMonth(prev.getUTCMonth() - 1);
  await visit(id.rep, id.d1, `${prev.toISOString().slice(0, 7)}-01`);
  // targets: rep achieved 120% of 1000, rep2 40% of 5000
  await call('/api/targets', t.admin, 'PUT', { userId: id.rep, productId: id.product, month, targetValue: 1000, achievedValue: 1200 });
  await call('/api/targets', t.admin, 'PUT', { userId: id.rep2, productId: id.product, month, targetValue: 5000, achievedValue: 2000 });
});
after(() => k.stop());

test('territories: admin assigns area, region and zone; managers only read their own people', async () => {
  const rows = [{ userId: id.rep, area: 'Hyderabad North', region: 'Telangana', zone: 'South' }, { userId: id.rep2, area: 'Hyderabad South', region: 'Telangana', zone: 'South' }, { userId: id.lone, area: 'Chennai', region: 'Tamil Nadu', zone: 'South' }];
  assert.equal((await call('/api/territories', t.mgr, 'PUT', { rows })).status, 403);
  assert.equal((await call('/api/territories', t.admin, 'PUT', { rows })).status, 200);
  const mine = (await call('/api/territories', t.mgr)).body.map((r) => r.full_name).sort();
  assert.deepEqual(mine, ['pmgr person', 'prep person', 'prep2 person']);
  assert.equal((await call('/api/territories', t.rep)).status, 403);
});

test('roll-up by region and area: totals, rank, coverage and trend against last month', async () => {
  const r = await call(`/api/rollup?level=region&month=${month}`, t.admin);
  assert.equal(r.status, 200);
  const tel = r.body.groups.find((g) => g.name === 'Telangana');
  assert.deepEqual([tel.reps, tel.calls, tel.daysWorked, tel.targetValue, tel.achievedValue], [2, 4, 4, 6000, 3200]);
  assert.equal(tel.achievementPct, 53.3);
  assert.equal(tel.coveragePct, 100); assert.equal(tel.doctors, 2);
  assert.equal(r.body.groups.find((g) => g.name === 'Tamil Nadu').calls, 0);
  assert.equal(r.body.groups[0].rank, 1);
  const area = (await call(`/api/rollup?level=area&month=${month}`, t.admin)).body;
  assert.deepEqual(area.groups.map((g) => g.name).sort(), ['Chennai', 'Hyderabad North', 'Hyderabad South', 'No area']); // the manager has no area
  const north = area.groups.find((g) => g.name === 'Hyderabad North');
  assert.equal(north.achievementPct, 120); assert.equal(north.rank, 1);
  // the rep was at 1 call last month on the same days, now 3
  if (today.slice(8) >= '01') assert.equal(north.trend.calls, 200);
  const byMgr = (await call(`/api/rollup?level=manager&month=${month}`, t.admin)).body.groups.map((g) => g.name).sort();
  assert.deepEqual(byMgr, ['No manager', 'pmgr person']);
  assert.match((await call(`/api/rollup?level=zone&month=${month}&format=csv`, t.admin)).body, /South/);
});

test('roll-up is for managers, limited to their team, and a Growth feature', async () => {
  assert.equal((await call('/api/rollup', t.rep)).status, 403);
  const m = (await call(`/api/rollup?level=region&month=${month}`, t.mgr)).body;
  assert.deepEqual(m.reps.map((r) => r.userId).sort(), [id.mgr, id.rep, id.rep2].sort());
  assert.equal(m.groups.find((g) => g.name === 'Tamil Nadu'), undefined); // the lone rep is outside this manager's team
  assert.equal((await call('/api/rollup?level=planet', t.admin)).status, 400);
  await k.addons('roll-co', []);
  const gated = await call('/api/rollup', t.admin);
  assert.equal(gated.status, 403); assert.equal(gated.body.code, 'ADDON_REQUIRED');
  assert.equal((await call('/api/incentives', t.rep)).status, 403);
  await k.addons('roll-co', ['insights']);
});

test('incentives: slabs by achievement decide the rate; none set means none paid', async () => {
  const none = (await call(`/api/incentives?month=${month}`, t.admin)).body;
  assert.equal(none.slabsSet, false); assert.equal(none.total, 0);
  assert.equal((await call('/api/incentive-slabs', t.mgr, 'PUT', { slabs: [] })).status, 403);
  assert.equal((await call('/api/incentive-slabs', t.admin, 'PUT', { slabs: [{ minPct: 50, ratePct: 1 }, { minPct: 50, ratePct: 2 }] })).status, 400);
  assert.equal((await call('/api/incentive-slabs', t.admin, 'PUT', { slabs: [{ minPct: 50, ratePct: 1 }, { minPct: 100, ratePct: 2, fixedAmount: 500 }, { minPct: 120, ratePct: 3 }] })).status, 200);
  const r = (await call(`/api/incentives?month=${month}`, t.mgr)).body;
  const rep = r.rows.find((x) => x.userId === id.rep), rep2 = r.rows.find((x) => x.userId === id.rep2);
  assert.equal(rep.achievementPct, 120); assert.equal(rep.slab.ratePct, 3); assert.equal(rep.incentive, 36); // 1200 x 3%
  assert.equal(rep2.achievementPct, 40); assert.equal(rep2.slab, null); assert.equal(rep2.incentive, 0);
  // a rep sees only their own line
  assert.deepEqual((await call(`/api/incentives?month=${month}`, t.rep)).body.rows.map((x) => x.userId), [id.rep]);
  assert.match((await call(`/api/incentives?month=${month}&format=csv`, t.mgr)).body, /prep person/);
});
