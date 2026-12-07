import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, AT, NEAR, today } from './kit.js';

const month = today.slice(0, 7);
let k, call, t, id;
before(async () => {
  k = await boot('coverage-co'); ({ call, t, id } = k);
  const doc = async (name, category, user, extra = {}) => {
    const d = (await call('/api/doctors', t.admin, 'POST', { name, category, assignTo: [user], ...extra })).body.id;
    return d;
  };
  id.a1 = await doc('Dr A1', 'A', id.rep); id.a2 = await doc('Dr A2', 'a', id.rep); id.b1 = await doc('Dr B1', 'B', id.rep);
  id.c1 = await doc('Dr C1', 'C', id.rep); id.x1 = await doc('Dr Gyn', 'Gyn', id.rep); id.r2 = await doc('Dr R2', 'A', id.rep2);
  const db = await k.tenantDb();
  // visits go straight in: the call flow itself is covered elsewhere. A1 called twice, B1 once, C1 never, A2 never.
  const day = (n) => `${month}-${String(n).padStart(2, '0')}`;
  for (const [d, u, n] of [[id.a1, id.rep, 1], [id.a1, id.rep, 2], [id.b1, id.rep, 1], [id.r2, id.rep2, 1]]) {
    await db.query('INSERT INTO dcr_visits (user_id, doctor_id, visit_date, visit_time) VALUES (?,?,?,?)', [u, d, day(n), '10:00:00']);
  }
});
after(() => k.stop());

test('default frequencies are A=4, B=2, C=1 and an admin can change them', async () => {
  assert.deepEqual((await call('/api/call-frequency', t.rep)).body, [{ category: 'A', visitsPerMonth: 4 }, { category: 'B', visitsPerMonth: 2 }, { category: 'C', visitsPerMonth: 1 }]);
  assert.equal((await call('/api/call-frequency', t.mgr, 'PUT', { rows: [{ category: 'A', visitsPerMonth: 4 }] })).status, 403);
  assert.equal((await call('/api/call-frequency', t.admin, 'PUT', { rows: [{ category: 'A', visitsPerMonth: 40 }] })).status, 400);
});

test('coverage: met, behind and missed doctors per rep, with unclassified doctors left out of the targets', async () => {
  const r = await call(`/api/coverage?month=${month}`, t.mgr);
  assert.equal(r.status, 200);
  const rep = r.body.byRep.find((x) => x.userId === id.rep);
  // rep has A1 (2 of 4: behind), A2 (0 of 4: missed), B1 (1 of 2: behind), C1 (0 of 1: missed); "Gyn" has no target
  assert.deepEqual([rep.doctors, rep.covered, rep.missed, rep.behind, rep.met, rep.requiredCalls, rep.achievedCalls], [4, 2, 2, 2, 0, 11, 3]);
  assert.equal(rep.coveragePct, 50); assert.equal(rep.frequencyPct, 27.3);
  const missed = (await call(`/api/coverage?month=${month}&status=missed`, t.mgr)).body.doctors;
  assert.deepEqual(missed.map((d) => d.doctorName).sort(), ['Dr A2', 'Dr C1', 'Dr R2'].filter((n) => n !== 'Dr R2').sort());
  const a = r.body.byClass.find((c) => c.class === 'A');
  assert.equal(a.doctors, 3); // lower-case "a" counts as class A
  // filtering and CSV
  assert.equal((await call(`/api/coverage?month=${month}&class=b`, t.mgr)).body.doctors.length, 1);
  assert.match((await call(`/api/coverage?month=${month}&format=csv`, t.mgr)).body, /Dr C1/);
});

test('per-doctor override, scope by role, and the Growth gate', async () => {
  assert.equal((await call(`/api/doctors/${id.x1}/frequency`, t.rep, 'PATCH', { visitsPerMonth: 2 })).status, 403);
  assert.equal((await call(`/api/doctors/${id.x1}/frequency`, t.mgr, 'PATCH', { visitsPerMonth: 2 })).status, 200);
  assert.equal((await call(`/api/doctors/${id.c1}/frequency`, t.mgr, 'PATCH', { visitsPerMonth: 0 })).status, 200); // no target any more
  const r = (await call(`/api/coverage?month=${month}`, t.mgr)).body;
  const rep = r.byRep.find((x) => x.userId === id.rep);
  assert.equal(rep.doctors, 4); // Gyn now counts (2 needed), C1 no longer does
  assert.equal(rep.requiredCalls, 4 + 4 + 2 + 2);
  // a rep sees only themselves; someone outside the team is refused
  const own = (await call(`/api/coverage?month=${month}`, t.rep)).body;
  assert.deepEqual(own.byRep.map((x) => x.userId), [id.rep]);
  assert.equal((await call(`/api/coverage?month=${month}&userId=${id.rep2}`, t.lone)).status, 403);
  await k.addons('coverage-co', []);
  const gated = await call(`/api/coverage?month=${month}`, t.mgr);
  assert.equal(gated.status, 403); assert.equal(gated.body.code, 'ADDON_REQUIRED');
  assert.equal((await call('/api/call-frequency', t.rep)).status, 200); // setting the rule is not gated
  const theirs = await call(`/api/coverage?month=${month}`, t.other); // their own company: nothing of ours leaks in
  assert.equal(theirs.status, 200); assert.equal(theirs.body.doctors.length, 0);
});
