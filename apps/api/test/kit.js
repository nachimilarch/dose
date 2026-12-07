// Shared setup for the pharma-workflow suites: one company with an admin, a manager, two reps under them and one lone rep,
// plus a second company to prove nothing leaks across.
import './setup.js';
import assert from 'node:assert/strict';

const { createApp } = await import('../src/app.js');
const { dropLeftovers } = await import('./cleanup.js');
const { platform, provisionerConnection } = await import('../src/db/platform.js');
const { applyMigrations } = await import('../src/db/migrator.js');
const { destroyOrganization } = await import('../src/provisioning/provision.js');
const { closeAllTenantPools } = await import('../src/db/tenants.js');

export const PW = 'password-12345';
export const IST = (d = new Date()) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
export const today = IST();
export const daysAgo = (n) => IST(new Date(Date.now() - n * 86400000));
export const AT = { lat: 17.44, lng: 78.38 };
export const NEAR = { lat: 17.4404, lng: 78.38, accuracy: 12 };
export const FAR = { lat: 17.4445, lng: 78.38, accuracy: 12 };

export async function boot(code = 'pharma-co') {
  const conn = await provisionerConnection();
  await dropLeftovers(conn);
  await conn.query('DROP DATABASE IF EXISTS cipher_platform_test');
  await conn.query('CREATE DATABASE cipher_platform_test CHARACTER SET utf8mb4');
  await conn.query('USE cipher_platform_test');
  await applyMigrations(conn, 'platform');
  await conn.end();
  const server = createApp().listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, token, method = 'GET', json, extra = {}) => {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    let body;
    if (json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
    if (extra.form) body = extra.form;
    const res = await fetch(base + path, { method, headers, body });
    if (extra.raw) return res;
    const isText = (res.headers.get('content-type') || '').includes('text/');
    return { status: res.status, body: isText ? await res.text() : await res.json().catch(() => null) };
  };
  const login = async (c, u) => (await call('/api/auth/login', null, 'POST', { company: c, username: u, password: PW })).body.token;
  const su = (c, user) => call('/api/signup', null, 'POST', { companyName: c, companyCode: c, adminName: user, adminUsername: user, adminEmail: `${user}@example.com`, password: PW });
  assert.equal((await su(code, 'padmin')).status, 201);
  assert.equal((await su(`${code}-two`, 'oadmin')).status, 201);
  const t = { admin: await login(code, 'padmin'), other: await login(`${code}-two`, 'oadmin') };
  const id = {};
  const mk = async (username, role, managerIds = []) => (await call('/api/users', t.admin, 'POST', { username, password: PW, fullName: `${username} person`, role, managerIds })).body.id;
  id.mgr = await mk('pmgr', 'L2');
  id.rep = await mk('prep', 'L1', [id.mgr]);
  id.rep2 = await mk('prep2', 'L1', [id.mgr]);
  id.lone = await mk('plone', 'L1');
  t.mgr = await login(code, 'pmgr'); t.rep = await login(code, 'prep'); t.rep2 = await login(code, 'prep2'); t.lone = await login(code, 'plone');
  id.product = (await call('/api/products', t.admin, 'POST', { name: 'Cardio Plus', code: 'CP1', pts: 80, ptr: 100, mrp: 120 })).body.id;
  id.product2 = (await call('/api/products', t.admin, 'POST', { name: 'Neuro Max', code: 'NM1', pts: 40, ptr: 50, mrp: 60 })).body.id;
  const addons = async (slug, codes) => {
    await platform.query('DELETE a FROM org_addons a JOIN organizations o ON o.id = a.org_id WHERE o.slug = ?', [slug]);
    for (const c of codes) await platform.query('INSERT IGNORE INTO org_addons (org_id, addon_code) SELECT id, ? FROM organizations WHERE slug = ?', [c, slug]);
    (await import('../src/billing/pricing.js')).clearAddonCache();
  };
  async function stop() {
    const [orgs] = await platform.query('SELECT id FROM organizations');
    for (const o of orgs) await destroyOrganization(o.id);
    const c = await provisionerConnection();
    await c.query('DROP DATABASE IF EXISTS cipher_platform_test');
    await c.end();
    await closeAllTenantPools(); await platform.end(); server.close();
  }
  const tenantDb = async (slug = code) => {
    const [[o]] = await platform.query('SELECT id FROM organizations WHERE slug = ?', [slug]);
    return (await (await import('../src/db/tenants.js')).getTenant(o.id)).db;
  };
  return { call, t, id, stop, addons, tenantDb, code, platform };
}
