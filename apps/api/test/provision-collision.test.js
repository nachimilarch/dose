import './setup.js';
import { test, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import nodeCrypto from 'node:crypto';

// Sign-up must still work when a database or MySQL user with the next company's default name
// already exists on the server (left behind by an older install, a test run, or another app).
const { createApp } = await import('../src/app.js');
const { config } = await import('../src/config.js');
const { dropLeftovers } = await import('./cleanup.js');
const { platform, provisionerConnection } = await import('../src/db/platform.js');
const { applyMigrations } = await import('../src/db/migrator.js');
const { destroyOrganization } = await import('../src/provisioning/provision.js');
const { closeAllTenantPools } = await import('../src/db/tenants.js');
const { decrypt } = await import('../src/crypto.js');

let server, base;
const PW = 'password-12345';
const signup = async (code) => {
  const res = await fetch(base + '/api/signup', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ companyName: `Co ${code}`, companyCode: code, adminName: 'Asha', adminUsername: 'asha', adminEmail: 'asha@example.com', password: PW }),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const login = async (code) => {
  const res = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ company: code, username: 'asha', password: PW }) });
  return res.status;
};

before(async () => {
  config.ONBOARDING_REQUIRED = true;
  const conn = await provisionerConnection();
  await dropLeftovers(conn);
  await conn.query('DROP DATABASE IF EXISTS cipher_platform_test');
  await conn.query('CREATE DATABASE cipher_platform_test CHARACTER SET utf8mb4');
  await conn.query('USE cipher_platform_test');
  await applyMigrations(conn, 'platform');
  await conn.end();
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  const [orgs] = await platform.query('SELECT id FROM organizations');
  for (const o of orgs) await destroyOrganization(o.id);
  const conn = await provisionerConnection();
  await dropLeftovers(conn);
  await conn.end();
  await closeAllTenantPools();
  await platform.end();
  server.close();
});

test('sign-up works when leftover databases and users clash with the default names', async () => {
  const [[{ AUTO_INCREMENT: next }]] = await platform.query(
    "SELECT AUTO_INCREMENT FROM information_schema.TABLES WHERE TABLE_SCHEMA = 'cipher_platform_test' AND TABLE_NAME = 'organizations'"
  );
  const conn = await provisionerConnection();
  // A stray database for the next id, a stray user for the id after it.
  await conn.query(`CREATE DATABASE cipher_t_${next}`);
  await conn.query(`CREATE TABLE cipher_t_${next}.keepme (id INT)`);
  await conn.query(`INSERT INTO cipher_t_${next}.keepme VALUES (42)`);
  await conn.query(`CREATE USER 'ct_${next + 1}'@'${config.TENANT_DB_USER_HOST}' IDENTIFIED BY 'x-Leftover-1-x'`);

  const a = await signup('clash-one');
  assert.equal(a.status, 201, JSON.stringify(a.body));
  assert.equal(await login('clash-one'), 200);
  const b = await signup('clash-two');
  assert.equal(b.status, 201, JSON.stringify(b.body));
  assert.equal(await login('clash-two'), 200);

  // The leftovers were not touched.
  const [[row]] = await conn.query(`SELECT id FROM cipher_t_${next}.keepme`);
  assert.equal(row.id, 42);
  const [u] = await conn.query(`SELECT user FROM mysql.user WHERE user = 'ct_${next + 1}'`);
  assert.equal(u.length, 1);
  // Each new company got its own database, different from the leftovers.
  const [orgs] = await platform.query("SELECT db_name, db_user FROM organizations WHERE slug IN ('clash-one','clash-two')");
  assert.equal(orgs.length, 2);
  for (const o of orgs) {
    assert.notEqual(o.db_name, `cipher_t_${next}`);
    assert.notEqual(o.db_user, `ct_${next + 1}`);
  }
  await conn.end();
});

// Production MySQL runs validate_password (MEDIUM), which a random token passes only when it happens to hold every kind of character.
test('the database password made at sign-up always meets a strict MySQL password policy', async () => {
  const real = nodeCrypto.randomBytes;
  // the worst token possible: nothing but capital letters
  const stub = mock.method(nodeCrypto, 'randomBytes', (n, ...rest) => (n === 24 ? Buffer.alloc(24) : real(n, ...rest)));
  try {
    const r = await signup('strict-policy');
    assert.equal(r.status, 201, JSON.stringify(r.body));
  } finally {
    stub.mock.restore();
  }
  const [[org]] = await platform.query("SELECT db_pass_enc FROM organizations WHERE slug = 'strict-policy'");
  const pass = decrypt(org.db_pass_enc);
  for (const kind of [/[a-z]/, /[A-Z]/, /[0-9]/, /[^a-zA-Z0-9]/]) assert.match(pass, kind);
  assert.equal(await login('strict-policy'), 200);
});
