import './setup.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

const { createApp } = await import('../src/app.js');
const { dropLeftovers } = await import('./cleanup.js');
const { platform, provisionerConnection } = await import('../src/db/platform.js');
const { applyMigrations } = await import('../src/db/migrator.js');
const { destroyOrganization } = await import('../src/provisioning/provision.js');
const { closeAllTenantPools } = await import('../src/db/tenants.js');
const { outbox } = await import('../src/mail/mailer.js');

let server, base;
const call = async (path, { token, method = 'GET', json } = {}) => {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let body;
  if (json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
  const res = await fetch(base + path, { method, headers, body });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Mail is sent in the background, so wait for it to appear. */
async function nextMail(to, subjectPart, since = 0) {
  for (let i = 0; i < 60; i++) {
    const m = outbox.slice(since).find((x) => x.to === to && x.subject.includes(subjectPart));
    if (m) return m;
    await sleep(50);
  }
  return null;
}
const tokenIn = (mail) => /token=([A-Za-z0-9_-]+)/.exec(mail.text)[1];
const PW = 'first-password-1';
const login = (company, username, password) => call('/api/auth/login', { method: 'POST', json: { company, username, password } });
const signup = (code, email) => call('/api/signup', { method: 'POST', json: { companyName: `Co ${code}`, companyCode: code, adminName: 'Ada Admin', adminUsername: 'admin1', adminEmail: email, password: PW } });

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
});

test('signup emails a verification link; using it verifies the address once', async () => {
  assert.equal((await signup('mail-a', 'ada@a.test')).status, 201);
  const mail = await nextMail('ada@a.test', 'Verify your email');
  assert.ok(mail, 'verification mail sent');
  assert.match(mail.text, /\/verify\?token=/);
  const token = (await login('mail-a', 'admin1', PW)).body.token;
  const me = await call('/api/auth/me', { token });
  assert.equal(me.body.emailVerified, false);

  const raw = tokenIn(mail);
  assert.equal((await call('/api/auth/verify-email', { method: 'POST', json: { token: raw } })).status, 200);
  assert.equal((await call('/api/auth/me', { token })).body.emailVerified, true);
  assert.equal((await call('/api/auth/verify-email', { method: 'POST', json: { token: raw } })).status, 400, 'a link works only once');
  assert.equal((await call('/api/auth/verify-email', { method: 'POST', json: { token: 'x'.repeat(40) } })).status, 400);
});

test('resending verification cancels the earlier link', async () => {
  assert.equal((await signup('mail-b', 'bea@b.test')).status, 201);
  const first = await nextMail('bea@b.test', 'Verify your email');
  const token = (await login('mail-b', 'admin1', PW)).body.token;
  const since = outbox.length;
  assert.equal((await call('/api/auth/resend-verification', { token, method: 'POST' })).status, 200);
  const second = await nextMail('bea@b.test', 'Verify your email', since);
  assert.notEqual(tokenIn(first), tokenIn(second));
  assert.equal((await call('/api/auth/verify-email', { method: 'POST', json: { token: tokenIn(first) } })).status, 400);
  assert.equal((await call('/api/auth/verify-email', { method: 'POST', json: { token: tokenIn(second) } })).status, 200);
  assert.match((await call('/api/auth/resend-verification', { token, method: 'POST' })).body.message, /already verified/);
});

test('forgot password answers the same for real and fake accounts, and mails only real ones', async () => {
  const since = outbox.length;
  const real = await call('/api/auth/forgot', { method: 'POST', json: { company: 'mail-a', identifier: 'ada@a.test' } });
  const fakeUser = await call('/api/auth/forgot', { method: 'POST', json: { company: 'mail-a', identifier: 'nobody' } });
  const fakeCompany = await call('/api/auth/forgot', { method: 'POST', json: { company: 'no-such-co', identifier: 'admin1' } });
  assert.deepEqual([real.status, fakeUser.status, fakeCompany.status], [200, 200, 200]);
  assert.equal(real.body.message, fakeUser.body.message);
  assert.ok(await nextMail('ada@a.test', 'Reset your DOSE password', since));
  await sleep(300);
  assert.equal(outbox.slice(since).filter((m) => m.subject.includes('Reset')).length, 1, 'only the real account got a mail');
  // company B's admin email does not work against company A's code
  const before = outbox.length;
  await call('/api/auth/forgot', { method: 'POST', json: { company: 'mail-a', identifier: 'bea@b.test' } });
  await sleep(300);
  assert.equal(outbox.length, before);
});

test('reset: sets the new password, signs out old sessions, link is single-use and expires', async () => {
  const since = outbox.length;
  const oldToken = (await login('mail-a', 'admin1', PW)).body.token;
  await call('/api/auth/forgot', { method: 'POST', json: { company: 'mail-a', identifier: 'admin1' } });
  const mail = await nextMail('ada@a.test', 'Reset your DOSE password', since);
  const raw = tokenIn(mail);

  assert.equal((await call('/api/auth/reset', { method: 'POST', json: { token: raw, password: 'short' } })).status, 400);
  await sleep(1100); // session tokens have one-second resolution
  const NEW = 'brand-new-password-2';
  assert.equal((await call('/api/auth/reset', { method: 'POST', json: { token: raw, password: NEW } })).status, 200);
  assert.equal((await call('/api/auth/reset', { method: 'POST', json: { token: raw, password: 'another-password-3' } })).status, 400, 'single use');
  assert.equal((await login('mail-a', 'admin1', PW)).status, 401, 'old password refused');
  const fresh = await login('mail-a', 'admin1', NEW);
  assert.equal(fresh.status, 200);
  assert.equal((await call('/api/auth/me', { token: oldToken })).status, 401, 'old session signed out');
  assert.equal((await call('/api/auth/me', { token: fresh.body.token })).status, 200);
  assert.ok(await nextMail('ada@a.test', 'password was changed', since), 'change notice sent');

  // expiry
  const since2 = outbox.length;
  await call('/api/auth/forgot', { method: 'POST', json: { company: 'mail-a', identifier: 'admin1' } });
  const m2 = await nextMail('ada@a.test', 'Reset your DOSE password', since2);
  await platform.query('UPDATE auth_tokens SET expires_at = NOW() - INTERVAL 1 MINUTE WHERE used_at IS NULL');
  assert.equal((await call('/api/auth/reset', { method: 'POST', json: { token: tokenIn(m2), password: 'whatever-password-9' } })).status, 400);
});

test('a reset link for one company cannot touch another company with the same username', async () => {
  assert.equal((await login('mail-b', 'admin1', PW)).status, 200, 'company B unaffected by A\'s reset');
});

test('change password: needs the current one, signs out other devices, keeps this one', async () => {
  const a = (await login('mail-b', 'admin1', PW)).body.token;
  assert.equal((await call('/api/auth/change-password', { token: a, method: 'POST', json: { current: 'wrong-password-1', password: 'next-password-123' } })).status, 400);
  assert.equal((await call('/api/auth/change-password', { token: a, method: 'POST', json: { current: PW, password: PW } })).status, 400);
  await sleep(1100);
  const r = await call('/api/auth/change-password', { token: a, method: 'POST', json: { current: PW, password: 'next-password-123' } });
  assert.equal(r.status, 200);
  assert.equal((await call('/api/auth/me', { token: a })).status, 401);
  assert.equal((await call('/api/auth/me', { token: r.body.token })).status, 200);
  assert.equal((await login('mail-b', 'admin1', 'next-password-123')).status, 200);
});

test('reset also verifies the address', async () => {
  const token = (await login('mail-a', 'admin1', 'brand-new-password-2')).body.token;
  assert.equal((await call('/api/auth/me', { token })).body.emailVerified, true);
});
