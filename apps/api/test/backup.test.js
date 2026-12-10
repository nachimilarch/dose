import './setup.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';

const { createApp } = await import('../src/app.js');
const { dropLeftovers } = await import('./cleanup.js');
const { platform, provisionerConnection } = await import('../src/db/platform.js');
const { applyMigrations } = await import('../src/db/migrator.js');
const { destroyOrganization } = await import('../src/provisioning/provision.js');
const { closeAllTenantPools } = await import('../src/db/tenants.js');
const { createBackup, restoreBackup, pruneBackups, backupDir } = await import('../src/backup/backup.js');

let server, base;
const call = async (p, { token, method = 'GET', json, raw } = {}) => {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let body;
  if (json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
  const res = await fetch(base + p, { method, headers, body });
  if (raw) return res;
  return { status: res.status, body: await res.json().catch(() => null) };
};
const PW = 'password-12345';
let admin, other, op, orgA, orgB;

before(async () => {
  fs.rmSync(backupDir(), { recursive: true, force: true });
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
  assert.equal((await su('bk-one', 'aone')).status, 201);
  assert.equal((await su('bk-two', 'atwo')).status, 201);
  [[{ id: orgA }], [{ id: orgB }]] = await Promise.all([platform.query("SELECT id FROM organizations WHERE slug='bk-one'").then((r) => r[0]), platform.query("SELECT id FROM organizations WHERE slug='bk-two'").then((r) => r[0])]);
  admin = (await call('/api/auth/login', { method: 'POST', json: { company: 'bk-one', username: 'aone', password: PW } })).body.token;
  other = (await call('/api/auth/login', { method: 'POST', json: { company: 'bk-two', username: 'atwo', password: PW } })).body.token;
  await platform.query('INSERT INTO platform_admins (email, password_hash) VALUES (?, ?)', ['ops@example.com', await bcrypt.hash('operator-password-1', 4)]);
  // First sign-in sets up two-factor, then the code from the new secret signs in.
  const enrol = (await call('/api/platform/login', { method: 'POST', json: { email: 'ops@example.com', password: 'operator-password-1' } })).body;
  const { secret } = (await call('/api/platform/2fa/start', { token: enrol.enrollToken, method: 'POST' })).body;
  const { codeAt, currentStep } = await import('../src/auth/totp.js');
  op = (await call('/api/platform/2fa/confirm', { token: enrol.enrollToken, method: 'POST', json: { code: codeAt(secret, currentStep()) } })).body.token;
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
  fs.rmSync(backupDir(), { recursive: true, force: true });
});

const add = (token, p, json) => call(p, { token, method: 'POST', json });

test('operator login is separate from company login', async () => {
  assert.ok(op);
  assert.equal((await call('/api/platform/login', { method: 'POST', json: { email: 'ops@example.com', password: 'wrong-password-1' } })).status, 401);
  assert.equal((await call('/api/platform/overview')).status, 401);
  assert.equal((await call('/api/platform/overview', { token: admin })).status, 401, 'a company admin token is not an operator token');
  assert.equal((await call('/api/auth/me', { token: op })).status, 401, 'an operator token is not a company token');
  const o = await call('/api/platform/overview', { token: op });
  assert.equal(o.status, 200);
  assert.equal(o.body.companies.active, 2);
});

test('backup then restore returns a company to its earlier state, and never touches another company', async () => {
  await add(admin, '/api/products', { name: 'Original', code: 'O1', price: 10 });
  await add(other, '/api/products', { name: 'Other co product', code: 'X1', price: 5 });
  const b = await call(`/api/platform/orgs/${orgA}/backup`, { token: op, method: 'POST' });
  assert.equal(b.status, 201);
  const [[row]] = await platform.query('SELECT file_name FROM backups WHERE id = ?', [b.body.id]);
  const raw = fs.readFileSync(path.join(backupDir(), row.file_name));
  assert.equal(raw.subarray(0, 4).toString(), 'CBK1', 'encrypted at rest');
  assert.ok(!raw.includes('Original'), 'no readable data in the file');

  // damage: add a product, remove the original
  await add(admin, '/api/products', { name: 'Added later', code: 'L1', price: 1 });
  const before_ = (await call('/api/products', { token: admin })).body;
  assert.equal(before_.length, 2);
  await call(`/api/products/${before_.find((p) => p.name === 'Original').id}`, { token: admin, method: 'DELETE' });

  const r = await call(`/api/platform/orgs/${orgA}/restore`, { token: op, method: 'POST', json: { backupId: b.body.id, confirm: 'bk-one' } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const after_ = (await call('/api/products', { token: admin })).body;
  assert.deepEqual(after_.map((p) => p.name), ['Original']);
  // login still works (password hashes restored) and the other company is untouched
  assert.equal((await call('/api/auth/login', { method: 'POST', json: { company: 'bk-one', username: 'aone', password: PW } })).status, 200);
  assert.deepEqual((await call('/api/products', { token: other })).body.map((p) => p.name), ['Other co product']);
  // a safety copy of the state before the restore exists
  const [[safe]] = await platform.query("SELECT COUNT(*) AS n FROM backups WHERE org_id = ? AND kind = 'pre_restore'", [orgA]);
  assert.equal(Number(safe.n), 1);
});

test('restore refuses wrong confirmation, other companies\' backups, tampered and exported files', async () => {
  assert.equal((await call(`/api/platform/orgs/${orgA}/restore`, { token: op, method: 'POST', json: { backupId: 1, confirm: 'nope' } })).status, 400);
  const bB = await createBackup(orgB, { kind: 'manual' });
  await assert.rejects(restoreBackup(orgA, bB.file), /belongs to "bk-two"/);
  // flip a byte -> authentication fails, data untouched
  const bA = await createBackup(orgA, { kind: 'manual' });
  const buf = fs.readFileSync(bA.file); buf[buf.length >> 1] ^= 0xff; fs.writeFileSync(bA.file, buf);
  const names = async () => (await call('/api/products', { token: admin })).body.map((p) => p.name);
  const was = await names();
  await assert.rejects(restoreBackup(orgA, bA.file));
  assert.deepEqual(await names(), was);
});

test('company data export: admin only, no password hashes, not restorable', async () => {
  assert.equal((await call('/api/export')).status, 401);
  const res = await call('/api/export', { token: admin, raw: true });
  assert.equal(res.status, 200);
  const dir = fs.mkdtempSync('/tmp/exp-');
  const f = path.join(dir, 'x.tgz');
  fs.writeFileSync(f, Buffer.from(await res.arrayBuffer()));
  const tar = await import('tar');
  const names = [];
  await tar.t({ file: f, onReadEntry: (e) => names.push(e.path) });
  assert.ok(names.some((n) => n.endsWith('data/products.ndjson')));
  assert.ok(names.some((n) => n.endsWith('manifest.json')));
  await tar.x({ file: f, cwd: dir });
  const users = fs.readFileSync(path.join(dir, 'data/users.ndjson'), 'utf8');
  assert.ok(!users.includes('$2'), 'no bcrypt hashes in the export');
  assert.ok(!fs.readFileSync(path.join(dir, 'data/products.ndjson'), 'utf8').includes('Other co'), 'only this company');
  await assert.rejects(restoreBackup(orgA, f), /data export/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('suspend locks a company out; activate brings it back; every step is audited', async () => {
  assert.equal((await call(`/api/platform/orgs/${orgB}/suspend`, { token: op, method: 'POST' })).status, 200);
  assert.equal((await call('/api/auth/login', { method: 'POST', json: { company: 'bk-two', username: 'atwo', password: PW } })).status, 401);
  assert.equal((await call(`/api/platform/orgs/${orgB}/suspend`, { token: op, method: 'POST' })).status, 409);
  assert.equal((await call(`/api/platform/orgs/${orgB}/activate`, { token: op, method: 'POST' })).status, 200);
  assert.equal((await call('/api/auth/login', { method: 'POST', json: { company: 'bk-two', username: 'atwo', password: PW } })).status, 200);
  const log = (await call('/api/platform/audit', { token: op })).body.map((a) => a.action);
  for (const a of ['login', 'suspend', 'activate', 'backup', 'restore']) assert.ok(log.includes(a), a);
});

test('extend trial pushes the end date and reopens writes', async () => {
  await platform.query("UPDATE subscriptions SET trial_ends_at = DATE_SUB(NOW(), INTERVAL 3 DAY), status='expired' WHERE org_id = ?", [orgB]);
  const { clearSubscriptionCache } = await import('../src/middleware/auth.js'); clearSubscriptionCache();
  assert.equal((await add(other, '/api/products', { name: 'late', code: 'L', price: 1 })).status, 402);
  assert.equal((await call(`/api/platform/orgs/${orgB}/extend-trial`, { token: op, method: 'POST', json: { days: 14 } })).status, 200);
  assert.equal((await add(other, '/api/products', { name: 'late', code: 'L', price: 1 })).status, 201);
  assert.equal((await call(`/api/platform/orgs/${orgB}/extend-trial`, { token: op, method: 'POST', json: { days: 400 } })).status, 400);
});

test('operator sets add-on prices and can switch an add-on for a company', async () => {
  const list = (await call('/api/platform/addons', { token: op })).body;
  assert.deepEqual(list.tiers.map((t) => [t.code, t.userListPaise, t.minUsers, t.maxUsers]), [['starter', 29900, 1, 15], ['growth', 49900, 10, null], ['enterprise', 79900, 50, null]]);
  assert.equal(list.annualDiscountPercent, 15);
  assert.equal(list.trialDays, 30);
  assert.deepEqual(list.addons.map((a) => [a.code, a.price_per_user_paise, a.per]), [['billing', 9900, 'user'], ['payslips', 9900, 'user'], ['insights', 0, 'company']]);
  assert.equal((await call('/api/platform/addons/billing', { token: admin, method: 'PUT', json: { pricePaise: 1 } })).status, 401);
  assert.equal((await call('/api/platform/addons/payslips', { token: op, method: 'PUT', json: { pricePaise: 14900 } })).status, 200);
  assert.equal((await call('/api/platform/addons/nope', { token: op, method: 'PUT', json: { pricePaise: 1 } })).status, 404);
  assert.equal((await call(`/api/platform/orgs/${orgA}/addons`, { token: op, method: 'POST', json: { code: 'payslips', enabled: false } })).status, 200);
  let d = (await call(`/api/platform/orgs/${orgA}`, { token: op })).body;
  assert.deepEqual(d.addons.map((a) => [a.code, a.enabled]), [['billing', true], ['payslips', false], ['insights', true]]);
  // Enterprise is set by the operator: Growth features, Billing and Payslips on, annual, list price, no Razorpay.
  const ent = await call(`/api/platform/orgs/${orgA}/plan`, { token: op, method: 'POST', json: { tier: 'enterprise', users: 60 } });
  assert.equal(ent.status, 200);
  assert.equal(ent.body.amountPaise, Math.round(79900 * 12 * 1.18) * 60, 'Enterprise: annual contract at Rs 799 x 12, no annual discount');
  d = (await call(`/api/platform/orgs/${orgA}`, { token: op })).body;
  assert.deepEqual(d.addons.map((a) => [a.code, a.enabled]), [['billing', true], ['payslips', true], ['insights', true]]);
  assert.deepEqual([d.subscription.seats, d.subscription.plan, d.subscription.tier, d.subscription.billing_cycle], [60, 'Enterprise', 'enterprise', 'annual']);
  // A manual Starter drops the Growth features and any add-on not bought with it.
  assert.equal((await call(`/api/platform/orgs/${orgA}/plan`, { token: op, method: 'POST', json: { tier: 'starter', users: 8, addons: ['payslips'] } })).status, 200);
  d = (await call(`/api/platform/orgs/${orgA}`, { token: op })).body;
  assert.deepEqual(d.addons.map((a) => [a.code, a.enabled]), [['billing', false], ['payslips', true], ['insights', false]]);
  assert.equal(d.subscription.plan_addons, 'payslips');
  assert.equal((await call(`/api/platform/orgs/${orgA}/plan`, { token: op, method: 'POST', json: { tier: 'enterprise', users: 60 } })).status, 200);
  await call('/api/platform/addons/payslips', { token: op, method: 'PUT', json: { pricePaise: 9900 } });
});

test('impersonation gives a time-boxed admin session that is marked as support access', async () => {
  const r = await call(`/api/platform/orgs/${orgA}/impersonate`, { token: op, method: 'POST' });
  assert.equal(r.status, 200);
  const me = await call('/api/auth/me', { token: r.body.token });
  assert.equal(me.body.company.slug, 'bk-one');
  assert.equal(me.body.impersonating, 'ops@example.com');
  assert.equal((await call('/api/auth/me', { token: admin })).body.impersonating, null);
});

test('closing a company needs its code, keeps a final backup and payments, and blocks sign-in', async () => {
  assert.equal((await call(`/api/platform/orgs/${orgB}/close`, { token: op, method: 'POST', json: { confirm: 'wrong' } })).status, 400);
  assert.equal((await call(`/api/platform/orgs/${orgB}/close`, { token: op, method: 'POST', json: { confirm: 'bk-two' } })).status, 200);
  assert.equal((await call('/api/auth/login', { method: 'POST', json: { company: 'bk-two', username: 'atwo', password: PW } })).status, 401);
  const [[b]] = await platform.query("SELECT COUNT(*) AS n FROM backups WHERE org_id = ? AND kind = 'pre_close'", [orgB]);
  assert.equal(Number(b.n), 1);
  const d = await call(`/api/platform/orgs/${orgB}`, { token: op });
  assert.equal(d.body.org.status, 'deleted');
});

test('pruning removes old backups but always keeps each company\'s newest three', async () => {
  for (let i = 0; i < 5; i++) await createBackup(orgA, { kind: 'scheduled' });
  await platform.query("UPDATE backups SET created_at = DATE_SUB(NOW(), INTERVAL 60 DAY) WHERE org_id = ? AND kind = 'scheduled'", [orgA]);
  await pruneBackups();
  const [[left]] = await platform.query("SELECT COUNT(*) AS n FROM backups WHERE org_id = ? AND kind = 'scheduled'", [orgA]);
  assert.ok(Number(left.n) <= 3, `kept ${left.n}`);
  const [[rec]] = await platform.query("SELECT COUNT(*) AS n FROM backups WHERE org_id = ? AND status='ok'", [orgA]);
  assert.ok(Number(rec.n) >= 3);
});
