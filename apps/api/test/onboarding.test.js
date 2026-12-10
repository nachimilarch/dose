import './setup.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

const { createApp } = await import('../src/app.js');
const { config } = await import('../src/config.js');
const { dropLeftovers } = await import('./cleanup.js');
const { platform, provisionerConnection } = await import('../src/db/platform.js');
const { applyMigrations } = await import('../src/db/migrator.js');
const { destroyOrganization } = await import('../src/provisioning/provision.js');
const { closeAllTenantPools } = await import('../src/db/tenants.js');

let server, base, admin, rep;
const PW = 'password-12345';
const call = async (path, { token, method = 'GET', json } = {}) => {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let body;
  if (json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
  const res = await fetch(base + path, { method, headers, body });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const post = (path, token, json) => call(path, { token, method: 'POST', json });
const login = async (u) => (await post('/api/auth/login', null, { company: 'setup-co', username: u, password: PW })).body.token;

before(async () => {
  config.ONBOARDING_REQUIRED = true; // a real self sign-up
  const conn = await provisionerConnection();
  await dropLeftovers(conn);
  await conn.query('DROP DATABASE IF EXISTS cipher_platform_test');
  await conn.query('CREATE DATABASE cipher_platform_test CHARACTER SET utf8mb4');
  await conn.query('USE cipher_platform_test');
  await applyMigrations(conn, 'platform');
  await conn.end();
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await post('/api/signup', null, { companyName: 'Setup Co', companyCode: 'setup-co', adminName: 'Asha', adminUsername: 'asha', adminEmail: 'asha@example.com', password: PW })).status, 201);
  admin = await login('asha');
});
after(async () => {
  config.ONBOARDING_REQUIRED = false;
  const [orgs] = await platform.query('SELECT id FROM organizations');
  for (const o of orgs) await destroyOrganization(o.id);
  const conn = await provisionerConnection();
  await conn.query('DROP DATABASE IF EXISTS cipher_platform_test');
  await conn.end();
  await closeAllTenantPools(); await platform.end(); server.close();
});

test('sign-up starts in setup: no trial clock yet, admin only, 30-day trial once products, slides, team and doctors are in', async () => {
  const me = (await call('/api/auth/me', { token: admin })).body;
  assert.equal(me.setupPending, true);
  let o = (await call('/api/onboarding', { token: admin })).body;
  assert.equal(o.inSetup, true); assert.equal(o.trialEndsAt, null); assert.equal(o.trialDays, 30);
  assert.deepEqual(o.pricing.tiers.map((t) => [t.code, t.userListPaise, t.minUsers, t.maxUsers]), [['starter', 29900, 5, 15], ['growth', 49900, 10, null], ['enterprise', 79900, 50, null]]);
  assert.deepEqual(o.pricing.addons.map((a) => [a.code, a.userListPaise]), [['billing', 9900], ['payslips', 9900]]);
  assert.equal(o.pricing.annualDiscountPercent, 15);
  assert.deepEqual(Object.fromEntries(Object.entries(o.steps).map(([k, v]) => [k, v.done])), { company: true, products: false, detailing: false, team: false, doctors: false });
  let r = await post('/api/onboarding/complete', admin, {});
  assert.equal(r.status, 409); assert.deepEqual(r.body.missing, ['products', 'detailing', 'team', 'doctors']);
  assert.equal((await post('/api/billing/subscribe', admin, { tier: 'starter', users: 5 })).status, 409, 'no subscribing before setup is done');

  // products + a slide
  const pid = (await post('/api/products', admin, { name: 'Folicare', code: 'FOL' })).body.id;
  const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
  const fd = new FormData(); fd.append('images', new Blob([png], { type: 'image/png' }), 's1.png');
  assert.equal((await fetch(`${base}/api/products/${pid}/detailing`, { method: 'POST', headers: { Authorization: `Bearer ${admin}` }, body: fd })).status, 201);
  await post('/api/products', admin, { name: 'Calcium', code: 'CAL' });
  // team: a rep who cannot use DOSE until the trial starts
  const repId = (await post('/api/users', admin, { username: 'ravi', password: PW, fullName: 'Ravi Rep', role: 'L1' })).body.id;
  rep = await login('ravi');
  assert.equal((await call('/api/auth/me', { token: rep })).body.setupPending, true);
  const blocked = await call('/api/doctors', { token: rep });
  assert.equal(blocked.status, 403); assert.equal(blocked.body.code, 'SETUP_PENDING');
  o = (await call('/api/onboarding', { token: admin })).body;
  assert.deepEqual(o.steps.detailing.productsWithout, ['Calcium']);
  assert.deepEqual(o.steps.doctors.repsWithout, ['Ravi Rep']);
  assert.equal(o.ready, false);
  assert.equal((await call('/api/onboarding', { token: rep })).status, 403);
  // doctors assigned to the rep
  await post('/api/doctors', admin, { name: 'Dr Rao', category: 'Gyn', assignTo: [repId] });
  o = (await call('/api/onboarding', { token: admin })).body;
  assert.equal(o.ready, true);

  r = await post('/api/onboarding/complete', admin, {});
  assert.equal(r.status, 200);
  const days = (r.body.trialEndsAt - Date.now()) / 86400000;
  assert.ok(days > 29.9 && days <= 30.01, `trial of ${days} days`);
  assert.equal((await post('/api/onboarding/complete', admin, {})).status, 409, 'only once');
  assert.deepEqual((await call('/api/auth/me', { token: admin })).body.addons, ['billing', 'insights', 'payslips'], 'the trial has every feature, add-ons included');
  assert.equal((await call('/api/auth/me', { token: admin })).body.setupPending, false);
  assert.equal((await call('/api/doctors', { token: rep })).status, 200, 'the team is in once the trial starts');
  const b = (await call('/api/billing', { token: admin })).body;
  assert.equal(b.status, 'trialing'); assert.equal(b.tier, null);
});
