import './setup.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import mysql from 'mysql2/promise';

const { createApp } = await import('../src/app.js');
const { dropLeftovers } = await import('./cleanup.js');
const { platform, provisionerConnection } = await import('../src/db/platform.js');
const { applyMigrations } = await import('../src/db/migrator.js');
const { destroyOrganization } = await import('../src/provisioning/provision.js');
const { closeAllTenantPools } = await import('../src/db/tenants.js');
const { decrypt } = await import('../src/crypto.js');

// 1x1 transparent PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

let server, base;
const A = { company: 'alpha-pharma', username: 'alice', password: 'a1pha-secret-pass' };
const B = { company: 'beta-remedies', username: 'bob', password: 'b3ta-secret-pass' };

const call = async (path, { token, method = 'GET', json, form } = {}) => {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let body;
  if (json) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
  if (form) body = form;
  const res = await fetch(base + path, { method, headers, body });
  const ct = res.headers.get('content-type') || '';
  return { status: res.status, body: ct.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()), headers: res.headers };
};
const signup = (c, name) => call('/api/signup', { method: 'POST', json: { companyName: name, companyCode: c.company, adminName: c.username, adminUsername: c.username, adminEmail: `${c.username}@example.com`, password: c.password } });
const login = async (c) => (await call('/api/auth/login', { method: 'POST', json: c })).body.token;
const imageForm = (field = 'images', n = 1) => { const f = new FormData(); for (let i = 0; i < n; i++) f.append(field, new Blob([PNG], { type: 'image/png' }), `slide${i}.png`); return f; };

before(async () => {
  const admin = await provisionerConnection();
  const [orgs] = await admin.query("SHOW DATABASES LIKE 'cipher_t_%'");
  await dropLeftovers(admin);
  await admin.query('DROP DATABASE IF EXISTS cipher_platform_test');
  await admin.query('CREATE DATABASE cipher_platform_test CHARACTER SET utf8mb4');
  await admin.query('USE cipher_platform_test');
  await applyMigrations(admin, 'platform');
  await admin.end();
  fs.rmSync(process.env.STORAGE_DIR, { recursive: true, force: true });
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
  void orgs;
});

after(async () => {
  const [orgs] = await platform.query('SELECT id FROM organizations');
  for (const o of orgs) await destroyOrganization(o.id);
  const admin = await provisionerConnection();
  await admin.query('DROP DATABASE IF EXISTS cipher_platform_test');
  await admin.end();
  await closeAllTenantPools();
  await platform.end();
  server.close();
});

test('two companies can register; each gets its own database', async () => {
  assert.equal((await signup(A, 'Alpha Pharma')).status, 201);
  assert.equal((await signup(B, 'Beta Remedies')).status, 201);
  const [orgs] = await platform.query('SELECT slug, db_name, status FROM organizations ORDER BY id');
  assert.equal(orgs.length, 2);
  assert.notEqual(orgs[0].db_name, orgs[1].db_name);
  assert.ok(orgs.every((o) => o.status === 'active'));
  // duplicate company code is refused
  assert.equal((await signup(A, 'Alpha Again')).status, 409);
});

test('weak passwords and reserved codes are rejected', async () => {
  const r = await call('/api/signup', { method: 'POST', json: { companyName: 'X Co', companyCode: 'gamma-co', adminName: 'G', adminUsername: 'gina', adminEmail: 'g@example.com', password: 'short' } });
  assert.equal(r.status, 400);
  const r2 = await call('/api/signup', { method: 'POST', json: { companyName: 'Admin Co', companyCode: 'admin', adminName: 'Gi', adminUsername: 'gina', adminEmail: 'g@example.com', password: 'long-enough-pass' } });
  assert.equal(r2.status, 400);
});

test('login is scoped to the company: alice cannot sign in to beta, wrong password fails', async () => {
  assert.equal((await call('/api/auth/login', { method: 'POST', json: { ...A, company: B.company } })).status, 401);
  assert.equal((await call('/api/auth/login', { method: 'POST', json: { ...A, password: 'wrong-wrong-wrong' } })).status, 401);
  assert.equal((await call('/api/auth/login', { method: 'POST', json: { ...A, company: 'no-such-co' } })).status, 401);
  assert.ok(await login(A));
});

test('products and doctors created by one company are invisible to the other', async () => {
  const ta = await login(A);
  const tb = await login(B);
  assert.equal((await call('/api/products', { token: ta, method: 'POST', json: { code: 'A-1', name: 'Alpha Tab', pts: 10, ptr: 12, mrp: 15 } })).status, 201);
  assert.equal((await call('/api/doctors', { token: ta, method: 'POST', json: { name: 'Dr Alpha Only' } })).status, 201);
  assert.deepEqual((await call('/api/products', { token: tb })).body, []);
  assert.deepEqual((await call('/api/doctors', { token: tb })).body, []);
  assert.equal((await call('/api/products', { token: ta })).body.length, 1);
  // same product code is allowed in another company (no cross-company uniqueness)
  assert.equal((await call('/api/products', { token: tb, method: 'POST', json: { code: 'A-1', name: 'Beta version' } })).status, 201);
});

test('detailing images: uploaded per company, ids never leak across companies', async () => {
  const ta = await login(A);
  const tb = await login(B);
  const [pa] = (await call('/api/products', { token: ta })).body;
  const up = await call(`/api/products/${pa.id}/detailing`, { token: ta, method: 'POST', form: imageForm() });
  assert.equal(up.status, 201);
  const assetId = up.body.saved[0].id;
  const own = await call(`/api/detailing/${assetId}/file`, { token: ta });
  assert.equal(own.status, 200);
  assert.deepEqual(own.body, PNG);
  // Company B asking for the same numeric id gets nothing
  assert.equal((await call(`/api/detailing/${assetId}/file`, { token: tb })).status, 404);
  // no token, no file
  assert.equal((await call(`/api/detailing/${assetId}/file`)).status, 401);
  // non-images are refused
  const bad = new FormData(); bad.append('images', new Blob(['<svg onload=alert(1)>'], { type: 'image/png' }), 'x.png');
  const r = await call(`/api/products/${pa.id}/detailing`, { token: ta, method: 'POST', form: bad });
  assert.equal(r.body.saved.length, 0);
  assert.equal(r.body.rejected.length, 1);
});

test('database-level isolation: company A\'s DB user is refused access to company B\'s database', async () => {
  const [orgs] = await platform.query("SELECT slug, db_name, db_user, db_pass_enc FROM organizations ORDER BY id");
  const [a, b] = orgs;
  const conn = await mysql.createConnection({ host: '127.0.0.1', port: Number(process.env.PLATFORM_DB_PORT) || 3306, user: a.db_user, password: decrypt(a.db_pass_enc), database: a.db_name });
  const [own] = await conn.query('SELECT COUNT(*) AS n FROM users');
  assert.equal(own[0].n, 1);
  await assert.rejects(conn.query(`SELECT * FROM \`${b.db_name}\`.users`), /denied/i);
  await assert.rejects(conn.query('SELECT * FROM cipher_platform_test.organizations'), /denied/i);
  await assert.rejects(conn.query('CREATE DATABASE hacked'), /denied/i);
  await conn.end();
});

test('branding: only admins edit; logo is validated, stored per company and served publicly', async () => {
  const ta = await login(A);
  const tb = await login(B);
  assert.equal((await call('/api/settings', { token: ta, method: 'PUT', json: { primary_color: '#112233', tagline: 'Care first' } })).status, 200);
  assert.equal((await call('/api/settings', { token: ta, method: 'PUT', json: { primary_color: 'red' } })).status, 400);
  const f = new FormData(); f.append('logo', new Blob([PNG], { type: 'image/png' }), 'logo.png');
  assert.equal((await call('/api/settings/logo', { token: ta, method: 'POST', form: f })).status, 200);
  const pub = await call(`/api/public/branding/${A.company}`);
  assert.equal(pub.body.primaryColor, '#112233');
  assert.ok(pub.body.logoUrl);
  assert.deepEqual((await call(pub.body.logoUrl)).body, PNG);
  // B has no logo and its own colours
  const pubB = await call(`/api/public/branding/${B.company}`);
  assert.equal(pubB.body.logoUrl, null);
  assert.equal(pubB.body.primaryColor, '#5B52A3');
  // SVG disguised as a logo is refused
  const bad = new FormData(); bad.append('logo', new Blob(['<svg xmlns="http://www.w3.org/2000/svg"></svg>'], { type: 'image/svg+xml' }), 'logo.svg');
  assert.equal((await call('/api/settings/logo', { token: tb, method: 'POST', form: bad })).status, 400);
});

test('roles: a field executive cannot manage products or users', async () => {
  const ta = await login(A);
  const create = await call('/api/users', { token: ta, method: 'POST', json: { username: 'eve', password: 'long-enough-pw-e2', fullName: 'Eve Exec', role: 'L1' } });
  assert.equal(create.status, 201);
  const te = await login({ company: A.company, username: 'eve', password: 'long-enough-pw-e2' });
  assert.equal((await call('/api/products', { token: te, method: 'POST', json: { code: 'X', name: 'X' } })).status, 403);
  assert.equal((await call('/api/users', { token: te })).status, 403);
  assert.equal((await call('/api/products', { token: te })).status, 200);
});

test('hierarchy: a manager sees doctors assigned to their team, a peer does not', async () => {
  const ta = await login(A);
  const mk = (username, role, managerIds = []) => call('/api/users', { token: ta, method: 'POST', json: { username, password: `long-enough-pw-${username[0]}`, fullName: username, role, managerIds } });
  const m = await mk('mona', 'L2');
  const e1 = await mk('ravi', 'L1', [m.body.id]);
  const e2 = await mk('sita', 'L1');
  await call('/api/doctors', { token: ta, method: 'POST', json: { name: 'Dr Ravi Patient', assignTo: [e1.body.id] } });
  await call('/api/doctors', { token: ta, method: 'POST', json: { name: 'Dr Sita Patient', assignTo: [e2.body.id] } });
  const tm = await login({ company: A.company, username: 'mona', password: 'long-enough-pw-m' });
  const tr = await login({ company: A.company, username: 'ravi', password: 'long-enough-pw-r' });
  const seenByManager = (await call('/api/doctors', { token: tm })).body.map((d) => d.name);
  assert.deepEqual(seenByManager, ['Dr Ravi Patient']);
  assert.deepEqual((await call('/api/doctors', { token: tr })).body.map((d) => d.name), ['Dr Ravi Patient']);
});

test('product import: preview changes nothing, commit upserts, bad rows are reported', async () => {
  const tb = await login(B);
  const csv = 'Product_Code,Product_Name,Packaging,HSN_Code,GST,PTS,PTR,MRP\nB-1,Beta One,10x10,3004,12,10,12,15\nB-2,Beta Two,,,,abc,,\nB-1,Duplicate,,,,,,\nB-3,Beta Three,1x10,3004,5,20,22,30\n';
  const send = (mode) => { const f = new FormData(); f.append('file', new Blob([csv], { type: 'text/csv' }), 'products.csv'); return call(`/api/products/import?mode=${mode}`, { token: tb, method: 'POST', form: f }); };
  const before = (await call('/api/products', { token: tb })).body.length; // 1 from earlier test (A-1)
  const prev = await send('preview');
  assert.equal(prev.body.validRows, 2);
  assert.equal(prev.body.errorRows, 2);
  assert.equal((await call('/api/products', { token: tb })).body.length, before);
  const done = await send('commit');
  assert.equal(done.body.inserted, 2);
  assert.equal((await call('/api/products', { token: tb })).body.length, before + 2);
  const again = await send('commit');
  assert.equal(again.body.updated, 2);
  assert.equal((await call('/api/products', { token: tb })).body.length, before + 2);
  const wrong = new FormData(); wrong.append('file', new Blob(['foo,bar\n1,2\n'], { type: 'text/csv' }), 'x.csv');
  assert.equal((await call('/api/products/import?mode=preview', { token: tb, method: 'POST', form: wrong })).status, 400);
});

test('lapsed subscription: data stays readable, writes are blocked', async () => {
  const { clearSubscriptionCache } = await import('../src/middleware/auth.js');
  const ta = await login(A);
  await platform.query("UPDATE subscriptions SET trial_ends_at = DATE_SUB(NOW(), INTERVAL 1 DAY) WHERE org_id = (SELECT id FROM organizations WHERE slug = ?)", [A.company]);
  clearSubscriptionCache();
  assert.equal((await call('/api/products', { token: ta })).status, 200);
  assert.equal((await call('/api/products', { token: ta, method: 'POST', json: { code: 'Z', name: 'Z' } })).status, 402);
  await platform.query("UPDATE subscriptions SET trial_ends_at = DATE_ADD(NOW(), INTERVAL 5 DAY) WHERE org_id = (SELECT id FROM organizations WHERE slug = ?)", [A.company]);
  clearSubscriptionCache();
  assert.equal((await call('/api/products', { token: ta, method: 'POST', json: { code: 'Z', name: 'Z' } })).status, 201);
});

test('a suspended company is locked out immediately', async () => {
  const { invalidateTenant } = await import('../src/db/tenants.js');
  const tb = await login(B);
  const [[o]] = await platform.query('SELECT id FROM organizations WHERE slug = ?', [B.company]);
  await platform.query("UPDATE organizations SET status = 'suspended' WHERE id = ?", [o.id]);
  invalidateTenant(o.id);
  assert.equal((await call('/api/products', { token: tb })).status, 401);
  assert.equal((await call('/api/auth/login', { method: 'POST', json: B })).status, 401);
  await platform.query("UPDATE organizations SET status = 'active' WHERE id = ?", [o.id]);
  invalidateTenant(o.id);
});

test('product import accepts an Excel (.xlsx) file', async () => {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Products');
  ws.addRow(['Product Code', 'Product Name', 'Packaging', 'HSN Code', 'GST', 'PTS', 'PTR', 'MRP']);
  ws.addRow(['X-100', 'Excel Product', '10x10', '3004', 12, 50, 55, 70]);
  ws.addRow(['X-101', 'Excel Product Two', '1x10', '3004', 5, 20, 22, 30]);
  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  const ta = await login(A);
  const f = new FormData();
  f.append('file', new Blob([buf]), 'products.xlsx');
  const r = await call('/api/products/import?mode=commit', { token: ta, method: 'POST', form: f });
  assert.equal(r.status, 200);
  assert.equal(r.body.inserted, 2);
  assert.equal(r.body.errorRows, 0);
});

test('dashboard summary reflects only the caller\'s company', async () => {
  const ta = await login(A);
  const tb = await login(B);
  const a = (await call('/api/summary', { token: ta })).body;
  const b = (await call('/api/summary', { token: tb })).body;
  assert.equal(a.hasLogo, true);
  assert.equal(b.hasLogo, false);
  assert.equal(a.productsWithDetailing, 1);
  assert.equal(b.productsWithDetailing, 0);
  assert.equal(a.subscription.status, 'trialing');
  assert.ok(a.subscription.trialDaysLeft >= 1);
});
