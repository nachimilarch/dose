import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, PW } from './kit.js';

const { codeAt, currentStep } = await import('../src/auth/totp.js');
const { config } = await import('../src/config.js');
const jwt = (await import('jsonwebtoken')).default;
const C = 'twofa-co';
let k, call, t, id, secret, codes;
before(async () => { k = await boot(C); ({ call, t, id } = k); });
after(() => k.stop());

const login = (username, code, password = PW) => call('/api/auth/login', null, 'POST', { company: C, username, password, ...(code && { code }) });
const settle = () => new Promise((r) => setTimeout(r, 150)); // the audit log is written after the answer

test('setup: password first, then a right code turns it on, shows ten recovery codes and signs out other devices', async () => {
  assert.equal((await call('/api/auth/2fa', t.admin)).body.enabled, false);
  assert.equal((await call('/api/auth/2fa/confirm', t.admin, 'POST', { code: '123456' })).status, 409, 'not started');
  assert.equal((await call('/api/auth/2fa/start', t.admin, 'POST', { password: 'wrong-password' })).status, 400);
  const s = await call('/api/auth/2fa/start', t.admin, 'POST', { password: PW });
  assert.equal(s.status, 200); secret = s.body.secret;
  assert.match(s.body.otpauth, /^otpauth:\/\/totp\/DOSE:twofa-co%2Fpadmin\?secret=/);
  const db = await k.tenantDb();
  const [[row]] = await db.query('SELECT totp_secret_enc FROM users WHERE id = ?', [(await call('/api/auth/me', t.admin)).body.user.id]);
  assert.ok(!row.totp_secret_enc.includes(secret), 'the secret is stored encrypted');
  assert.ok((await login('padmin')).body.token, 'an unfinished setup does not lock anyone out');
  assert.equal((await call('/api/auth/2fa/confirm', t.admin, 'POST', { code: '000000' })).status, 400);
  const old = jwt.sign({ sub: jwt.decode(t.admin).sub, org: jwt.decode(t.admin).org, role: 'admin', iat: Math.floor(Date.now() / 1000) - 60 }, config.JWT_SECRET, { expiresIn: '1h' });
  assert.equal((await call('/api/auth/me', old)).status, 200);
  const c = await call('/api/auth/2fa/confirm', t.admin, 'POST', { code: codeAt(secret, currentStep() - 1) });
  assert.equal(c.status, 200, JSON.stringify(c.body));
  codes = c.body.recoveryCodes; t.admin = c.body.token;
  assert.equal(codes.length, 10); assert.match(codes[0], /^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
  assert.equal((await call('/api/auth/me', old)).status, 401, 'other sessions are signed out');
  assert.deepEqual((await call('/api/auth/me', t.admin)).body.twoFactor, { enabled: true, mustSetUp: false });
});

test('sign-in: asks for the code, refuses a wrong or used one, takes each recovery code once', async () => {
  const ask = await login('padmin');
  assert.deepEqual([ask.status, ask.body], [200, { totpRequired: true }], 'no token with the password alone');
  assert.equal((await login('padmin', '111111', 'wrong-password')).status, 401);
  assert.equal((await login('padmin', '000000')).status, 401);
  const code = codeAt(secret, currentStep());
  const both = await Promise.all([login('padmin', code), login('padmin', code)]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 401], 'one code signs in once, even in parallel');
  assert.equal((await login('padmin', code)).status, 401);
  const rec = await login('padmin', codes[0].toLowerCase());
  assert.ok(rec.body.token);
  assert.equal((await login('padmin', codes[0])).status, 401);
  assert.equal((await call('/api/auth/2fa', t.admin)).body.recoveryLeft, 9);
  assert.ok((await login('prep')).body.token, 'people without it sign in as before');
});

test('the company rule: only an admin who uses it can switch it on; other admins must then set it up before anything else', async () => {
  const second = await call('/api/users', t.admin, 'POST', { username: 'second', password: PW, fullName: 'Second Admin', role: 'admin' });
  assert.equal(second.status, 201);
  const t2 = (await login('second')).body.token;
  assert.equal((await call('/api/auth/2fa/policy', t2, 'PUT', { requireForAdmins: true })).status, 409);
  assert.equal((await call('/api/auth/2fa/policy', t.rep, 'PUT', { requireForAdmins: true })).status, 403);
  assert.equal((await call('/api/auth/2fa/policy', t.admin, 'PUT', { requireForAdmins: true })).status, 200);
  const blocked = await call('/api/users', t2);
  assert.deepEqual([blocked.status, blocked.body.code], [403, 'TWO_FACTOR_SETUP']);
  assert.equal((await call('/api/auth/me', t2)).body.twoFactor.mustSetUp, true);
  assert.equal((await call(`/api/auth/2fa/reset/${jwt.decode(t.admin).sub}`, t2, 'POST', {})).status, 403, 'an admin who has not set it up cannot strip another');
  assert.equal((await call('/api/products', t.rep)).status, 200, 'the rule is for admins only');
  assert.equal((await call('/api/auth/2fa/disable', t.admin, 'POST', { password: PW, code: codes[1] })).status, 409, 'cannot turn it off while required');
  const s2 = (await call('/api/auth/2fa/start', t2, 'POST', { password: PW })).body.secret;
  const on = await call('/api/auth/2fa/confirm', t2, 'POST', { code: codeAt(s2, currentStep()) });
  assert.equal((await call('/api/users', on.body.token)).status, 200);
  // support staff working inside the company can neither be stopped by the rule nor touch anyone's second step
  const org = jwt.decode(t.admin).org;
  const imp = jwt.sign({ sub: second.body.id, org, role: 'admin', imp: 'op@example.com' }, config.JWT_SECRET, { expiresIn: '1h' });
  assert.equal((await call('/api/auth/2fa/disable', imp, 'POST', { password: PW, code: codes[2] })).status, 403);
  assert.equal((await call(`/api/auth/2fa/reset/${jwt.decode(t.admin).sub}`, imp, 'POST', {})).status, 403);
  // lost phone: another admin resets it, which signs the person out
  assert.equal((await call(`/api/auth/2fa/reset/${second.body.id}`, t.admin, 'POST', {})).status, 200);
  assert.ok((await login('second')).body.token);
  assert.equal((await call('/api/auth/2fa/policy', t.admin, 'PUT', { requireForAdmins: false })).status, 200);
});

test('sign-in log: good and failed sign-ins with the address, admin only; nothing typed is stored', async () => {
  await login('prep', null, 'my-other-password'); await login('nobody-here'); await settle();
  const log = (await call('/api/privacy/audit?show=signins&limit=500', t.admin)).body;
  assert.ok(log.every((r) => r.action.startsWith('auth.')));
  assert.ok(log.some((r) => r.action === 'auth.login' && /"ip"/.test(r.meta)));
  assert.ok(log.some((r) => r.action === 'auth.login' && /"secondStep":"recovery"/.test(r.meta)));
  assert.ok(log.some((r) => r.action === 'auth.login_failed' && /wrong password/.test(r.meta)));
  assert.ok(log.some((r) => r.action === 'auth.login_failed' && /wrong code/.test(r.meta)));
  assert.ok(!JSON.stringify(log).includes('my-other-password') && !JSON.stringify(log).includes('nobody-here'));
  const changes = (await call('/api/privacy/audit?show=changes&limit=500', t.admin)).body;
  assert.ok(changes.length && changes.every((r) => !r.action.startsWith('auth.login')));
});

test('turning it off needs the password and a code; weak passwords from admins are refused', async () => {
  assert.equal((await call('/api/auth/2fa/disable', t.admin, 'POST', { password: PW, code: '000000' })).status, 400);
  const fresh = await call('/api/auth/2fa/recovery', t.admin, 'POST', { password: PW, code: codes[3] });
  assert.equal(fresh.body.recoveryCodes.length, 10);
  assert.equal((await call('/api/auth/2fa/disable', t.admin, 'POST', { password: PW, code: codes[4] })).status, 400, 'old recovery codes stop working');
  assert.equal((await call('/api/auth/2fa/disable', t.admin, 'POST', { password: PW, code: fresh.body.recoveryCodes[0] })).status, 200);
  assert.ok((await login('padmin')).body.token);
  assert.equal((await call('/api/users', t.admin, 'POST', { username: 'weakling', password: 'password123', fullName: 'Weak Pw', role: 'L1' })).status, 400);
  const u = (await call('/api/users', t.admin)).body.find((x) => x.username === 'prep');
  assert.equal(u.two_factor, false);
  assert.equal((await call(`/api/users/${id.rep}`, t.admin, 'PUT', { fullName: 'prep person', role: 'L1', password: 'prep-is-my-name' })).status, 400);
});
