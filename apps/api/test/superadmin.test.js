import './setup.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';

const { createApp } = await import('../src/app.js');
const { dropLeftovers } = await import('./cleanup.js');
const { platform, provisionerConnection } = await import('../src/db/platform.js');
const { applyMigrations } = await import('../src/db/migrator.js');
const { destroyOrganization } = await import('../src/provisioning/provision.js');
const { closeAllTenantPools, getTenant } = await import('../src/db/tenants.js');
const { codeAt, currentStep } = await import('../src/auth/totp.js');

let server, base, op, orgA, orgB, secret;
const PW = 'password-12345';
const OP = { email: 'boss@example.com', password: 'operator-password-1' };
const call = async (p, { token, method = 'GET', json } = {}) => {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (json !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(base + p, { method, headers, body: json !== undefined ? JSON.stringify(json) : undefined });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const login = (c, u, pw = PW) => call('/api/auth/login', { method: 'POST', json: { company: c, username: u, password: pw } });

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
  const su = (code, user) => call('/api/signup', { method: 'POST', json: { companyName: code, companyCode: code, adminName: user, adminUsername: user, adminEmail: `${user}@example.com`, password: PW } });
  assert.equal((await su('sa-one', 'sone')).status, 201);
  assert.equal((await su('sa-two', 'stwo')).status, 201);
  [[{ id: orgA }]] = await platform.query("SELECT id FROM organizations WHERE slug='sa-one'");
  [[{ id: orgB }]] = await platform.query("SELECT id FROM organizations WHERE slug='sa-two'");
  const admin = (await login('sa-one', 'sone')).body.token;
  assert.equal((await call('/api/users', { token: admin, method: 'POST', json: { username: 'srep', password: PW, fullName: 'Field Rep', role: 'L1' } })).status, 201);
  await platform.query('INSERT INTO platform_admins (email, password_hash) VALUES (?, ?)', [OP.email, await bcrypt.hash(OP.password, 4)]);
});

after(async () => {
  const [orgs] = await platform.query('SELECT id FROM organizations');
  for (const o of orgs) await destroyOrganization(o.id);
  const conn = await provisionerConnection();
  await conn.query('DROP DATABASE IF EXISTS cipher_platform_test');
  await conn.end();
  await closeAllTenantPools(); await platform.end(); server.close();
});

test('first sign-in requires setting up two-factor; the console refuses until it is on', async () => {
  const r = await call('/api/platform/login', { method: 'POST', json: OP });
  assert.equal(r.status, 200);
  assert.equal(r.body.enroll, true);
  assert.equal(r.body.token, undefined, 'no console token before two-factor');
  assert.equal((await call('/api/platform/overview', { token: r.body.enrollToken })).status, 401, 'an enrolment token is not a console token');
  const s = await call('/api/platform/2fa/start', { token: r.body.enrollToken, method: 'POST' });
  assert.equal(s.status, 200);
  assert.match(s.body.uri, /^otpauth:\/\/totp\//);
  secret = s.body.secret;
  assert.equal((await call('/api/platform/2fa/confirm', { token: r.body.enrollToken, method: 'POST', json: { code: '000000' } })).status, 400);
  const c = await call('/api/platform/2fa/confirm', { token: r.body.enrollToken, method: 'POST', json: { code: codeAt(secret, currentStep()) } });
  assert.equal(c.status, 200);
  op = c.body.token;
  assert.equal((await call('/api/platform/me', { token: op })).body.admin.twoFactor, true);
  assert.equal((await call('/api/platform/2fa/start', { token: op, method: 'POST' })).status, 409, 'two-factor cannot be silently replaced');
});

test('after setup, sign-in needs the password and a fresh code; a used code cannot be replayed', async () => {
  const noCode = await call('/api/platform/login', { method: 'POST', json: OP });
  assert.equal(noCode.status, 401);
  assert.equal(noCode.body.code, 'TOTP_REQUIRED');
  assert.equal((await call('/api/platform/login', { method: 'POST', json: { ...OP, code: '123456' } })).status, 401);
  // The code used at setup is consumed; the next step's code works once.
  const next = codeAt(secret, currentStep() + 1);
  const ok = await call('/api/platform/login', { method: 'POST', json: { ...OP, code: next } });
  assert.equal(ok.status, 200);
  assert.ok(ok.body.token);
  assert.equal((await call('/api/platform/login', { method: 'POST', json: { ...OP, code: next } })).status, 401, 'replay refused');
  assert.equal((await call('/api/platform/login', { method: 'POST', json: { ...OP, password: 'wrong-password-9', code: next } })).status, 401);
});

test('a company token never opens the console', async () => {
  const admin = (await login('sa-one', 'sone')).body.token;
  assert.equal((await call('/api/platform/dashboard', { token: admin })).status, 401);
  assert.equal((await call(`/api/platform/orgs/${orgB}/users`, { token: admin })).status, 401);
});

test('dashboard, user search and payments answer', async () => {
  const d = await call('/api/platform/dashboard', { token: op });
  assert.equal(d.status, 200);
  assert.ok(d.body.totalUsers >= 3);
  assert.ok(d.body.recentCompanies.some((c) => c.slug === 'sa-one'));
  const u = await call('/api/platform/users?q=srep', { token: op });
  assert.deepEqual(u.body.map((r) => [r.slug, r.username]), [['sa-one', 'srep']]);
  const p = await call('/api/platform/payments', { token: op });
  assert.equal(p.status, 200);
  assert.ok(Array.isArray(p.body.payments));
});

test('superadmin edits, deactivates and resets a user inside a company, and it is logged in both places', async () => {
  const list = (await call(`/api/platform/orgs/${orgA}/users`, { token: op })).body;
  const rep = list.find((u) => u.username === 'srep');
  const boss = list.find((u) => u.username === 'sone');
  assert.ok(rep && boss);
  // The other company's users are its own: the list comes from each company's database.
  assert.ok(!(await call(`/api/platform/orgs/${orgB}/users`, { token: op })).body.some((u) => u.username === 'srep'));

  const e = await call(`/api/platform/orgs/${orgA}/users/${rep.id}`, { token: op, method: 'PUT', json: { fullName: 'Field Rep Two', role: 'L2' } });
  assert.equal(e.status, 200);
  assert.equal(e.body.changed.length, 2);
  assert.equal((await call(`/api/platform/orgs/${orgA}/users/${boss.id}`, { token: op, method: 'PUT', json: { status: 'inactive' } })).status, 400, 'the last admin stays');

  const r = await call(`/api/platform/orgs/${orgA}/users/${rep.id}/reset-password`, { token: op, method: 'POST' });
  assert.equal(r.status, 200);
  assert.equal((await login('sa-one', 'srep')).status, 401, 'old password stops working');
  assert.equal((await login('sa-one', 'srep', r.body.temporaryPassword)).status, 200);

  assert.equal((await call(`/api/platform/orgs/${orgA}/users/${rep.id}`, { token: op, method: 'PUT', json: { status: 'inactive' } })).status, 200);
  assert.equal((await login('sa-one', 'srep', r.body.temporaryPassword)).status, 401, 'deactivated user cannot sign in');

  const log = (await call(`/api/platform/audit?q=srep`, { token: op })).body;
  for (const a of ['user.edit', 'user.password_reset']) assert.ok(log.some((l) => l.action === a && l.target_user === 'srep'), a);
  assert.ok(!JSON.stringify(log).includes(r.body.temporaryPassword), 'the password is never logged');
  const tdb = (await getTenant(orgA)).db;
  const [rows] = await tdb.query("SELECT action FROM audit_log WHERE action LIKE 'support.%'");
  assert.ok(rows.some((x) => x.action === 'support.password_reset'));
});

test('an operator can remove a lost second step, and only when there is one', async () => {
  const tdb = (await getTenant(orgA)).db;
  const [[u]] = await tdb.query("SELECT id, username FROM users WHERE role = 'admin' AND status = 'active' LIMIT 1");
  const reset = () => call(`/api/platform/orgs/${orgA}/users/${u.id}/reset-2fa`, { token: op, method: 'POST' });
  assert.equal((await reset()).status, 409);
  await tdb.query("UPDATE users SET totp_secret_enc = 'x', totp_enabled_at = NOW(), totp_recovery = '[]' WHERE id = ?", [u.id]);
  assert.equal((await reset()).status, 200);
  const [[after]] = await tdb.query('SELECT totp_secret_enc, totp_enabled_at FROM users WHERE id = ?', [u.id]);
  assert.deepEqual([after.totp_secret_enc, after.totp_enabled_at], [null, null]);
  const log = (await call(`/api/platform/audit?q=${u.username}`, { token: op })).body;
  assert.ok(log.some((l) => l.action === 'user.2fa_reset'));
});

test('subscription and user limit can be set by hand, and are audited', async () => {
  const r = await call(`/api/platform/orgs/${orgB}/subscription`, { token: op, method: 'PUT', json: { status: 'active', seats: 25, currentPeriodEnd: '2030-01-31' } });
  assert.equal(r.status, 200);
  const [[s]] = await platform.query('SELECT status, seats FROM subscriptions WHERE org_id = ?', [orgB]);
  assert.deepEqual([s.status, s.seats], ['active', 25]);
  assert.equal((await call(`/api/platform/orgs/${orgB}/subscription`, { token: op, method: 'PUT', json: { status: 'free' } })).status, 400);
  assert.ok((await call(`/api/platform/audit?org=${orgB}`, { token: op })).body.some((a) => a.action === 'subscription.edit'));
});

test('entering a company as a chosen user is logged, and changes made there are logged too', async () => {
  const users = (await call(`/api/platform/orgs/${orgA}/users`, { token: op })).body;
  const boss = users.find((u) => u.username === 'sone');
  const imp = await call(`/api/platform/orgs/${orgA}/impersonate`, { token: op, method: 'POST', json: { userId: boss.id } });
  assert.equal(imp.status, 200);
  const me = await call('/api/auth/me', { token: imp.body.token });
  assert.equal(me.body.impersonating, OP.email);
  assert.equal(me.body.company.slug, 'sa-one');
  await call('/api/products', { token: imp.body.token, method: 'POST', json: { name: 'Support Added', code: 'SA1', pts: 1, ptr: 2, mrp: 3 } });
  const log = (await call(`/api/platform/audit?org=${orgA}`, { token: op })).body;
  assert.ok(log.some((a) => a.action === 'impersonate' && a.target_user === 'sone'));
  await new Promise((r) => setTimeout(r, 100));
  const after = (await call(`/api/platform/audit?org=${orgA}`, { token: op })).body;
  assert.ok(after.some((a) => a.action === 'support.request' && a.detail.startsWith('POST /api/products')), 'support writes are logged');
  // The support token belongs to company A only.
  assert.equal((await call(`/api/platform/orgs/${orgB}/users`, { token: imp.body.token })).status, 401);
});

test('a disabled operator is signed out at once; operators cannot disable themselves', async () => {
  const [[me]] = await platform.query('SELECT id FROM platform_admins WHERE email = ?', [OP.email]);
  assert.equal((await call(`/api/platform/admins/${me.id}/disable`, { token: op, method: 'POST' })).status, 400);
  await platform.query('UPDATE platform_admins SET disabled_at = NOW() WHERE id = ?', [me.id]);
  assert.equal((await call('/api/platform/dashboard', { token: op })).status, 401);
  await platform.query('UPDATE platform_admins SET disabled_at = NULL WHERE id = ?', [me.id]);
  assert.equal((await call('/api/platform/dashboard', { token: op })).status, 200);
});
