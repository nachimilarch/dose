import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, today } from './kit.js';

let k, call, t, id;
const day = (n) => new Date(Date.now() + n * 86400000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
before(async () => {
  k = await boot('admin-ctl-co'); ({ call, t, id } = k);
  await k.platform.query('UPDATE subscriptions SET seats = 100'); // these tests add more people than a trial allows
});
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
const made = (username, r) => r.body.id ?? assert.fail(`could not create ${username}: ${r.status} ${r.body.error}`);
const newUser = async (username, over = {}) => made(username, await call('/api/users', t.admin, 'POST', { username, password: 'password-12345', fullName: `${username} person`, role: 'L1', ...over }));
const newUserAs = async (token, username, over = {}) => made(username, await call('/api/users', token, 'POST', { username, password: 'password-12345', fullName: `${username} person`, role: 'L1', ...over }));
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
  // Either may have won. The tests below work as the first admin, so put that right.
  const db = await k.tenantDb();
  await db.query("UPDATE users SET role = IF(id = ?, 'admin', 'L1') WHERE id IN (?, ?)", [me, me, second]);
});

// ---- removing someone who has history ----
const rows = async (sql, args = []) => (await (await k.tenantDb()).query(sql, args))[0];
const count = async (table, where, args) => Number((await rows(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`, args))[0].n);
const insert = async (table, values) => (await (await k.tenantDb()).query(`INSERT INTO ${table} SET ?`, [values]))[0].insertId;

test('removing a person with history asks first, and only an admin with the right username can go ahead', async () => {
  const uid = await newUser('historyrep', { managerIds: [id.mgr], email: 'history@example.com' });
  const doc = await insert('doctors', { name: 'Dr History' });
  await insert('dcr_visits', { user_id: uid, doctor_id: doc, visit_date: today });
  await insert('leaves', { user_id: uid, from_date: today, to_date: today, leave_type: 'Casual', days: 1 });

  for (const who of [t.mgr, t.rep]) {
    assert.equal((await call(`/api/users/${uid}`, who, 'DELETE')).status, 403);
    assert.equal((await call(`/api/users/${uid}?purge=true`, who, 'DELETE', { confirmUsername: 'historyrep' })).status, 403);
  }
  const ask = await call(`/api/users/${uid}`, t.admin, 'DELETE');
  assert.equal(ask.status, 409);
  assert.equal(ask.body.code, 'HAS_HISTORY');
  assert.deepEqual(ask.body.history, [{ label: 'Doctor call reports', count: 1 }, { label: 'Leave requests', count: 1 }]);

  assert.equal((await call(`/api/users/${uid}?purge=true`, t.admin, 'DELETE')).status, 400);
  assert.equal((await call(`/api/users/${uid}?purge=true`, t.admin, 'DELETE', { confirmUsername: 'prep' })).status, 400);
  assert.equal(await count('dcr_visits', 'user_id = ?', [uid]), 1);
  assert.equal((await person(uid)).status, 'active');
});

test('leave or payslips alone count as history, so they are never lost without a warning', async () => {
  const uid = await newUser('onlyslip');
  await insert('payslips', { user_id: uid, month: '2026-11-01', net_pay: 100, snapshot: '{}' });
  const r = await call(`/api/users/${uid}`, t.admin, 'DELETE');
  assert.equal(r.status, 409);
  assert.equal(await count('payslips', 'user_id = ?', [uid]), 1);
});

test('confirmed removal deletes the person and their own records, and keeps everyone else\'s', async () => {
  const uid = await newUser('leaver', { role: 'L2', email: 'leaver@example.com' });
  const other = await newUser('stayer', { managerIds: [uid] });
  const doc = await insert('doctors', { name: 'Dr Shared', added_by: uid, location_set_by: uid });
  const [product] = await rows('SELECT id FROM products LIMIT 1');
  const party = await insert('parties', { type: 'customer', name: 'Stockist One' });
  const invoice = await insert('invoices', { invoice_no: 'INV-PURGE-1', invoice_date: today, party_id: party, taxable: 100, gst: 12, grand: 112, created_by: uid });
  await insert('collections', { invoice_id: invoice, party_id: party, amount: 50, pay_date: today, recorded_by: uid, decided_by: uid });
  const item = await insert('items', { kind: 'gift', name: 'Pen' });

  const visit = await insert('dcr_visits', { user_id: uid, doctor_id: doc, visit_date: today });
  await insert('dcr_visit_items', { visit_id: visit, item_id: item, qty: 1 });
  const theirVisit = await insert('dcr_visits', { user_id: other, doctor_id: doc, visit_date: today, joint_work_user_id: uid });
  const att = await insert('attendance', { user_id: uid, work_date: today });
  await insert('location_pings', { user_id: uid, attendance_id: att, latitude: 17, longitude: 78 });
  await insert('expenses', { user_id: uid, expense_date: today, category: 'Food', amount: 10 });
  await insert('expenses', { user_id: other, expense_date: today, category: 'Food', amount: 20, status: 'Approved', decided_by: uid });
  await insert('item_moves', { user_id: uid, item_id: item, qty: 5, kind: 'issue' });
  await insert('item_moves', { user_id: other, item_id: item, qty: 5, kind: 'issue', created_by: uid });
  await insert('exstation_rates', { scope_user_id: uid, area: 'North', distance_km: 10, cost_per_km: 2 });
  await insert('reassignments', { from_user_id: uid, to_user_id: other, effective_month: '2026-12-01', moved_json: '{}' });
  const kept = await insert('reassignments', { from_user_id: other, to_user_id: uid, initiated_by: uid, effective_month: '2026-12-01', moved_json: '{}' });
  const token = (await signIn('leaver', 'password-12345')).body.token;
  await k.platform.query("INSERT INTO auth_tokens (org_id, username, purpose, token_hash, expires_at) SELECT id, 'leaver', 'reset_password', REPEAT('a', 64), NOW() + INTERVAL 1 HOUR FROM organizations WHERE slug = 'admin-ctl-co'");

  const ask = await call(`/api/users/${uid}`, t.admin, 'DELETE');
  assert.equal(ask.status, 409);
  assert.equal(ask.body.reports, 1);
  const r = await call(`/api/users/${uid}?purge=true`, t.admin, 'DELETE', { confirmUsername: 'leaver' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.removed, true);

  assert.equal(await person(uid), undefined);
  for (const [table, col] of [['dcr_visits', 'user_id'], ['attendance', 'user_id'], ['location_pings', 'user_id'], ['expenses', 'user_id'], ['item_moves', 'user_id'], ['exstation_rates', 'scope_user_id'], ['reassignments', 'from_user_id'], ['user_managers', 'manager_id']]) {
    assert.equal(await count(table, `${col} = ?`, [uid]), 0, `${table}.${col}`);
  }
  assert.equal(await count('dcr_visit_items', 'visit_id = ?', [visit]), 0);
  assert.equal(await directory('leaver'), undefined);
  assert.equal(Number((await k.platform.query("SELECT COUNT(*) AS n FROM auth_tokens WHERE username = 'leaver'"))[0][0].n), 0);
  assert.equal((await call('/api/auth/me', token)).status, 401);

  // company records and other people's records stay, with this person's name taken off
  assert.deepEqual((await rows('SELECT grand, created_by FROM invoices WHERE id = ?', [invoice])).map((x) => [Number(x.grand), x.created_by]), [[112, null]]);
  assert.equal(await count('collections', 'invoice_id = ? AND amount = 50 AND recorded_by IS NULL AND decided_by IS NULL', [invoice]), 1);
  assert.equal(await count('doctors', 'id = ? AND added_by IS NULL AND location_set_by IS NULL', [doc]), 1);
  assert.equal(await count('dcr_visits', 'id = ? AND joint_work_user_id IS NULL', [theirVisit]), 1);
  assert.equal(await count('expenses', "user_id = ? AND status = 'Approved' AND decided_by IS NULL", [other]), 1);
  assert.equal(await count('item_moves', 'user_id = ? AND created_by IS NULL', [other]), 1);
  assert.equal(await count('reassignments', 'id = ? AND to_user_id IS NULL AND initiated_by IS NULL', [kept]), 1);
  const history = await call('/api/reassign/history', t.admin);
  assert.equal(history.body.find((h) => h.id === kept).to_name, 'Removed user');
  assert.equal(await count('audit_log', "action = 'user.purge' AND entity_id = ?", [String(uid)]), 1);
});

test('confirmed removal still cannot be used on yourself or the last admin', async () => {
  const [{ username, id: me }] = await rows("SELECT id, username FROM users WHERE role = 'admin' AND status = 'active'");
  const token = (await signIn(username, 'password-12345')).body.token;
  assert.equal((await call(`/api/users/${me}?purge=true`, token, 'DELETE', { confirmUsername: username })).status, 400);
  assert.equal(await count('users', 'id = ?', [me]), 1);
  const spare = await newUserAs(token, 'sparea', { role: 'admin' });
  const t2 = (await signIn('sparea', 'password-12345')).body.token;
  // two admins removing each other at the same moment: only one can win
  const both = await Promise.all([
    call(`/api/users/${spare}?purge=true`, token, 'DELETE', { confirmUsername: 'sparea' }),
    call(`/api/users/${me}?purge=true`, t2, 'DELETE', { confirmUsername: username }),
  ]);
  assert.equal(both.filter((r) => r.status === 200).length, 1);
  assert.equal(await count('users', "role = 'admin' AND status = 'active'"), 1);
});

// If a later migration adds a column pointing at users, removal has to decide what happens to it.
test('every column that points at a user is either deleted or cleared on removal', async () => {
  const { OWN, KEEP } = await import('../src/lib/purgeUser.js');
  const found = await rows(
    `SELECT DISTINCT CONCAT(TABLE_NAME, '.', COLUMN_NAME) AS col FROM information_schema.KEY_COLUMN_USAGE
      WHERE TABLE_SCHEMA = DATABASE() AND REFERENCED_TABLE_NAME = 'users'
     UNION SELECT CONCAT(TABLE_NAME, '.', COLUMN_NAME) FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND COLUMN_NAME REGEXP 'user_id|_by$'`);
  const handled = new Set([...OWN.map(([table, col]) => `${table}.${col}`), ...KEEP]);
  assert.deepEqual(found.map((f) => f.col).filter((c) => !handled.has(c)), []);
});
