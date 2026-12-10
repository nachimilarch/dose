import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, today, PW } from './kit.js';

let k, call, t, id;
before(async () => { k = await boot('handover-co'); ({ call, t, id } = k); });
after(() => k.stop());

const rows = async (sql, args = []) => (await (await k.tenantDb()).query(sql, args))[0];
const count = async (table, where, args) => Number((await rows(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`, args))[0].n);
const insert = async (table, values) => (await (await k.tenantDb()).query(`INSERT INTO ${table} SET ?`, [values]))[0].insertId;
const seats = (n) => k.platform.query('UPDATE subscriptions SET seats = ? WHERE org_id = (SELECT id FROM organizations WHERE slug = ?)', [n, k.code]);
const activeUsers = async () => (await call('/api/billing', t.admin)).body.activeUsers;
const newUser = async (username, extra = {}) => (await call('/api/users', t.admin, 'POST', { username, password: PW, fullName: `${username} person`, role: 'L1', ...extra })).body.id;
const signIn = (username) => call('/api/auth/login', null, 'POST', { company: k.code, username, password: PW });

test('every kind of record a person owns has a handover rule', async () => {
  const { OWN } = await import('../src/lib/purgeUser.js');
  const { WORK, PERSONAL, SPECIAL, STAYS } = await import('../src/lib/handover.js');
  const ruled = [...WORK, ...PERSONAL].map(([table, col]) => `${table}.${col}`).concat(SPECIAL, STAYS);
  assert.equal(new Set(ruled).size, ruled.length, 'no table has two rules');
  assert.deepEqual(OWN.map(([table, col]) => `${table}.${col}`).filter((c) => !ruled.includes(c)), []);
});

test('admin moves everything to a person created on the spot, on a full plan, and the leaver frees their seat', async () => {
  const leaver = await newUser('leaver', { managerIds: [id.mgr] });
  const report = await newUser('report', { managerIds: [leaver] });
  await seats(await activeUsers()); // the plan is exactly full
  const doc = await insert('doctors', { name: 'Dr Moved' });
  await insert('doctor_assignments', { doctor_id: doc, user_id: leaver });
  const visit = await insert('dcr_visits', { user_id: leaver, doctor_id: doc, visit_date: today });
  const chemist = await insert('chemists', { name: 'Apollo Pharmacy' });
  const rcpa = await insert('rcpa_entries', { user_id: leaver, doctor_id: doc, chemist_id: chemist, product_id: id.product, entry_date: today, own_rx: 3 });
  const att = await insert('attendance', { user_id: leaver, work_date: today });
  await insert('location_pings', { user_id: leaver, attendance_id: att, latitude: 17, longitude: 78 });
  const claim = await insert('expenses', { user_id: leaver, expense_date: today, category: 'Food', amount: 10 });
  await insert('payslips', { user_id: leaver, month: '2026-11-01', net_pay: 100, snapshot: '{}' });
  const item = await insert('items', { kind: 'sample', name: 'Strip of 10' });
  await insert('item_stock', { user_id: leaver, item_id: item, qty: 7 });
  await insert('targets', { user_id: leaver, product_id: id.product, month: '2026-01-01', target_qty: 5, target_value: 500 });
  const before = await activeUsers();

  const full = await call('/api/reassign', t.admin, 'POST', { fromUserId: leaver, newUser: { username: 'newbie', password: PW, fullName: 'New Person', role: 'L1' }, markResigned: false });
  assert.equal(full.status, 402, 'without resigning the leaver there is no seat for the new person');
  assert.equal(await count('users', "username = 'newbie'"), 0);

  const r = await call('/api/reassign', t.admin, 'POST', {
    fromUserId: leaver, newUser: { username: 'newbie', password: PW, fullName: 'New Person', role: 'L1' },
    reason: 'Resigned', moveHistory: true, movePersonal: true });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const to = r.body.createdUserId;
  assert.ok(to);
  assert.equal(await activeUsers(), before, 'one seat freed, one taken');
  assert.equal((await signIn('leaver')).status, 401, 'the leaver can no longer sign in');
  assert.equal((await signIn('newbie')).status, 200, 'the new person can, and is in the directory');
  assert.deepEqual((await rows('SELECT manager_id FROM user_managers WHERE user_id = ?', [to])).map((x) => x.manager_id), [id.mgr], 'reports to the leaver\'s manager');
  assert.deepEqual((await rows('SELECT manager_id FROM user_managers WHERE user_id = ?', [report])).map((x) => x.manager_id), [to], 'the leaver\'s team reports to the new person');

  assert.equal(await count('dcr_visits', 'id = ? AND user_id = ?', [visit, to]), 1);
  assert.equal(await count('rcpa_entries', 'id = ? AND user_id = ?', [rcpa, to]), 1);
  assert.equal(await count('attendance', 'id = ? AND user_id = ?', [att, to]), 1);
  assert.equal(await count('location_pings', 'user_id = ?', [to]), 1);
  assert.equal(await count('expenses', 'id = ? AND user_id = ?', [claim, to]), 1);
  assert.equal(await count('targets', 'user_id = ?', [to]), 1, 'past targets move with the past work');
  assert.equal(await count('doctor_assignments', 'user_id = ?', [leaver]), 0);
  assert.equal(await count('doctor_assignments', 'user_id = ? AND doctor_id = ?', [to, doc]), 1);
  assert.equal(await count('item_stock', 'user_id = ? AND item_id = ? AND qty = 7', [to, item]), 1);
  assert.equal(await count('item_stock', 'user_id = ?', [leaver]), 0);
  assert.equal(await count('payslips', 'user_id = ?', [leaver]), 1, 'pay stays with the person who earned it');
  assert.equal(r.body.moved.doctorCalls, 1);
  assert.equal(r.body.moved.expenseClaims, 1);

  // auditable: who did it, when, and exactly which rows moved from whom
  const h = (await call('/api/reassign/history', t.admin)).body[0];
  assert.equal(h.from_name, 'leaver person');
  assert.equal(h.to_name, 'New Person');
  assert.equal(h.history_moved, 1); assert.equal(h.personal_moved, 1); assert.equal(h.successor_created, 1); assert.equal(h.marked_resigned, 1);
  assert.ok(h.by_name);
  const traced = (await call(`/api/reassign/${h.id}/rows`, t.admin)).body;
  assert.equal(traced.originalUserId, leaver);
  assert.deepEqual(traced.rows.dcr_visits, [String(visit)]);
  assert.deepEqual(traced.rows.expenses, [String(claim)]);
  assert.equal(await count('audit_log', "action = 'user.handover' AND entity_id = ?", [String(leaver)]), 1);
  await seats(100);
});

test('past work moves without personal records; rows the successor already has stay with the leaver', async () => {
  const leaver = await newUser('leaver2'), heir = await newUser('heir2');
  const doc = await insert('doctors', { name: 'Dr Both' });
  await insert('targets', { user_id: leaver, product_id: id.product, month: '2026-02-01', target_qty: 1, target_value: 1 });
  await insert('targets', { user_id: heir, product_id: id.product, month: '2026-02-01', target_qty: 9, target_value: 9 });
  const tour = await insert('tour_plans', { user_id: leaver, plan_date: '2026-03-02', work_type: 'Field Work' });
  const v = await insert('dcr_visits', { user_id: leaver, doctor_id: doc, visit_date: today });
  await insert('attendance', { user_id: leaver, work_date: today });
  const r = await call('/api/reassign', t.admin, 'POST', { fromUserId: leaver, toUserId: heir, moveHistory: true });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(await count('dcr_visits', 'id = ? AND user_id = ?', [v, heir]), 1);
  assert.equal(await count('tour_plans', 'id = ? AND user_id = ?', [tour, heir]), 1);
  assert.equal(await count('attendance', 'user_id = ?', [leaver]), 1, 'attendance stays unless asked');
  assert.equal(r.body.keptWithLeaver.targets, 1, 'the heir already had a February target');
  assert.equal(await count('targets', 'user_id = ? AND target_qty = 9', [heir]), 1, 'the heir\'s own target is untouched');
  assert.equal(await count('targets', 'user_id = ?', [leaver]), 1);
});

test('L2/L3 hand over people in their own team only; reps cannot; managers add people below their level', async () => {
  const inTeam = await newUser('teamrep', { managerIds: [id.mgr] });
  const outside = await newUser('outrep');
  assert.equal((await call('/api/reassign', t.rep, 'POST', { fromUserId: inTeam, toUserId: id.rep })).status, 403);
  assert.equal((await call('/api/reassign', t.mgr, 'POST', { fromUserId: outside, toUserId: id.rep })).status, 404);
  assert.equal((await call('/api/reassign', t.mgr, 'POST', { fromUserId: inTeam, toUserId: id.lone })).status, 404, 'the successor must be in their team too');
  const up = await call('/api/reassign', t.mgr, 'POST', { fromUserId: inTeam, newUser: { username: 'mgrpeer', password: PW, fullName: 'Peer', role: 'L2' } });
  assert.equal(up.status, 400);
  assert.match(up.body.error, /below your own level/);
  const r = await call('/api/reassign', t.mgr, 'POST', { fromUserId: inTeam, newUser: { username: 'teamnew', password: PW, fullName: 'Team New', role: 'L1' }, moveHistory: true });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual((await rows('SELECT manager_id FROM user_managers WHERE user_id = ?', [r.body.createdUserId])).map((x) => x.manager_id), [id.mgr]);
  assert.equal((await rows('SELECT status FROM users WHERE id = ?', [inTeam]))[0].status, 'resigned');
  const mine = (await call('/api/reassign/history', t.mgr)).body;
  assert.ok(mine.some((h) => h.from_name === 'teamrep person'));
  assert.ok(mine.every((h) => h.from_name !== 'leaver2 person'), 'not handovers outside their team');
  assert.equal((await call(`/api/reassign/${mine[0].id}/rows`, t.mgr)).status, 200);
});

test('admins can hand over another admin, never themselves; a taken username changes nothing', async () => {
  const [{ id: me }] = await rows("SELECT id FROM users WHERE role = 'admin' AND status = 'active'");
  const spare = await newUser('spareadm', { role: 'admin' });
  const tSpare = (await signIn('spareadm')).body.token;
  const two = await call('/api/reassign', tSpare, 'POST', { fromUserId: me, toUserId: spare });
  assert.equal(two.status, 201, 'with two admins one can hand over the other');
  const last = await call('/api/reassign', tSpare, 'POST', { fromUserId: spare, toUserId: id.mgr, markResigned: true });
  assert.equal(last.status, 400, 'cannot resign yourself');
  const dup = await call('/api/reassign', tSpare, 'POST', { fromUserId: id.rep2, newUser: { username: 'prep', password: PW, fullName: 'Dup', role: 'L1' } });
  assert.equal(dup.status, 409);
  assert.equal((await rows('SELECT status FROM users WHERE id = ?', [id.rep2]))[0].status, 'active', 'nothing changed');
});
