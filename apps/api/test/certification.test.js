import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import express from 'express';
import dotenv from 'dotenv';
import { boot, PW } from './kit.js';

const { codeAt, currentStep } = await import('../src/auth/totp.js');
const { createBackup, drillBackup } = await import('../src/backup/backup.js');
const { findProblems } = await import('../src/ops/checks.js');
const { TRUSTED_PROXIES } = await import('../src/lib/proxies.js');
const { createApp } = await import('../src/app.js');
const { default: incidents } = await import('../src/routes/incidents.js');
const { setEnv } = await import('../scripts/lib/envFile.js');
const bcrypt = (await import('bcryptjs')).default;
const run = promisify(execFile);
const cwd = path.resolve(import.meta.dirname, '..');
const C = 'cert-co';
let k, call, t, op;
const login = async (username) => (await call('/api/auth/login', null, 'POST', { company: C, username, password: PW })).body.token;
const problems = async (now) => (await findProblems({ url: 'data:,ok', minFreePct: 0, ...(now && { now }) })).map((p) => p.key);

before(async () => {
  k = await boot(C); ({ call, t } = k);
  await k.platform.query('INSERT INTO platform_admins (email, password_hash) VALUES (?, ?)', ['op@example.com', await bcrypt.hash('operator-password-1', 4)]);
  const e = await call('/api/platform/login', null, 'POST', { email: 'op@example.com', password: 'operator-password-1' });
  const { body } = await call('/api/platform/2fa/start', e.body.enrollToken, 'POST', {});
  op = (await call('/api/platform/2fa/confirm', e.body.enrollToken, 'POST', { code: codeAt(body.secret, currentStep()) })).body.token;
  assert.ok(op);
});
after(() => k.stop());

test('signing out ends that session on the server, and only that one', async () => {
  const a = await login('prep');
  await new Promise((r) => setTimeout(r, 1100)); // tokens made in the same second are identical
  const b = await login('prep');
  assert.equal((await call('/api/auth/logout', a, 'POST')).status, 200);
  assert.equal((await call('/api/auth/me', a)).status, 401, 'a copied token is dead');
  assert.equal((await call('/api/auth/me', b)).status, 200, 'the other device stays signed in');
  assert.equal((await call('/api/auth/logout', a, 'POST')).status, 200, 'twice is fine');
  assert.equal((await call('/api/auth/logout', 'nonsense', 'POST')).status, 200);
  const [rows] = await k.platform.query('SELECT token_hash FROM revoked_sessions');
  assert.equal(rows.length, 1); assert.ok(!rows[0].token_hash.includes(a), 'the token itself is not stored');
  const db = await k.tenantDb();
  assert.equal((await db.query("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'auth.logout'"))[0][0].n, 2);
});

// The whole surface, so a route added later without sign-in fails here instead of in a customer's security test.
test('every API route needs sign-in, except the ones meant to be public', async () => {
  const PUBLIC = new Set(['GET /api/health', 'POST /api/signup', 'POST /api/auth/login', 'POST /api/auth/logout', 'POST /api/auth/forgot', 'POST /api/auth/reset', 'POST /api/auth/verify-email',
    'GET /api/public/branding/:slug', 'GET /api/public/logo/:slug', 'POST /api/webhooks/razorpay', 'POST /api/platform/login',
    'GET /api/app/android', 'GET /api/app/android/download']);
  const routes = [];
  const walk = (stack, prefix) => {
    for (const l of stack) {
      if (l.route) for (const m of Object.keys(l.route.methods)) for (const p of [l.route.path].flat()) routes.push(`${m.toUpperCase()} ${prefix}${p}`.replace('/api/api/', '/api/'));
      else if (l.handle === incidents) walk(l.handle.stack, `${prefix}/platform/incidents`);
      else if (l.handle?.stack) walk(l.handle.stack, prefix);
    }
  };
  walk(createApp().router.stack, '/api');
  const api = [...new Set(routes)].filter((r) => !r.includes('splat') && !r.includes('.well-known'));
  assert.ok(api.length > 200, `only ${api.length} routes found`);
  const open = [];
  for (const r of api) {
    if (PUBLIC.has(r)) continue;
    const [method, p] = r.split(' ');
    const url = p.replace(/:[a-zA-Z]+/g, '1');
    const res = await call(url, null, method, ['GET', 'HEAD'].includes(method) ? undefined : {});
    if (res.status !== 401) open.push(`${r} -> ${res.status}`);
  }
  assert.deepEqual(open, []);
});

test('operator console: sign-out ends the session, and the incident register keeps the legal times', async () => {
  assert.equal((await call('/api/platform/incidents', t.admin)).status, 401, 'not for companies');
  assert.equal((await call('/api/platform/incidents', op, 'POST', { title: 'x' })).status, 400);
  assert.equal((await call('/api/platform/incidents', op, 'POST', { title: 'Future', severity: 'low', noticedAt: new Date(Date.now() + 3600_000).toISOString(), whatHappened: 'no' })).status, 400);
  const noticed = Math.floor(Date.now() / 1000) * 1000 - 5 * 3600_000;
  const i = (await call('/api/platform/incidents', op, 'POST', { title: 'Practice: lost laptop', severity: 'high', noticedAt: new Date(noticed).toISOString(), whatHappened: 'A laptop was left in a train' })).body;
  assert.deepEqual(i.duties.map((d) => [d.key, (d.dueAt - noticed) / 3600_000, d.state]), [['certin', 6, 'pending'], ['customers', 24, 'pending'], ['board', 72, 'pending']]);
  const key = (d) => `incident:${i.id}:${d}`;
  let p = await problems();
  assert.ok(p.includes(key('certin')) && !p.includes(key('board')), 'one hour left for CERT-In, plenty for the Board');
  assert.ok((await problems(noticed + 60 * 3600_000)).includes(key('board')));
  const put = (json) => call(`/api/platform/incidents/${i.id}`, op, 'PUT', json);
  assert.equal((await put({ closed: true })).status, 409, 'not before each duty is decided');
  const told = (await put({ certin: 'done', customers: 'not_needed', board: 'not_needed', reference: 'CERT-1', contained: true })).body;
  assert.ok(told.duties[0].at && told.containedAt); assert.equal(told.duties[1].at, null);
  assert.match((await put({ closed: true })).body.error, /cause/);
  const done = await put({ closed: true, rootCause: 'Laptop had no lock', actions: 'Disk encryption on all laptops' });
  assert.equal(done.status, 200); assert.ok(done.body.closedAt);
  assert.ok(!(await problems(noticed + 900 * 3600_000)).some((x) => x.startsWith('incident:')));
  const [log] = await k.platform.query("SELECT detail FROM platform_audit WHERE action = 'incident' ORDER BY id");
  assert.equal(log.length, 3); assert.match(log[1].detail, /CERT-In: done/);

  for (let n = 0; n < 10; n++) await call('/api/platform/login', null, 'POST', { email: 'op@example.com', password: 'wrong' });
  assert.ok((await problems()).includes('operator-logins'));
});

test('restore drill: a backup goes into a spare database, is compared and leaves nothing behind; a bad one is reported', async () => {
  const [[o]] = await k.platform.query('SELECT id FROM organizations WHERE slug = ?', [C]);
  const b = await createBackup(o.id);
  const r = await drillBackup(b.id, b.file);
  assert.ok(r.rows > 10 && r.tables > 30);
  const spare = async () => (await k.platform.query("SELECT schema_name FROM information_schema.schemata WHERE schema_name LIKE 'cipher\\_t\\_drill%'"))[0].length;
  assert.equal(await spare(), 0);
  assert.match((await k.platform.query('SELECT drill_result FROM backups WHERE id = ?', [b.id]))[0][0].drill_result, /^ok: /);
  fs.writeFileSync(b.file, Buffer.concat([fs.readFileSync(b.file).subarray(0, 500), Buffer.from('damaged')]));
  await assert.rejects(drillBackup(b.id, b.file));
  assert.equal(await spare(), 0);
  assert.match((await k.platform.query('SELECT drill_result FROM backups WHERE id = ?', [b.id]))[0][0].drill_result, /^failed: /);
});

test('evidence pack: access list, backups and switches, readable only by its owner', async () => {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ev-')), 'q1');
  await run(process.execPath, ['scripts/evidence.js', dir], { cwd });
  const read = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
  assert.match(read('access.csv'), /cert-co,padmin,admin,active,no/);
  assert.match(read('access.csv'), /op@example\.com,superadmin,active,yes/);
  assert.match(read('incidents.csv'), /Practice: lost laptop/);
  assert.match(read('summary.md'), /Off-site backups \(S3\): OFF/);
  assert.match(read('summary.md'), /without two-step sign-in: .*padmin/);
  assert.equal(fs.statSync(path.join(dir, 'access.csv')).mode & 0o077, 0);
  fs.rmSync(path.dirname(dir), { recursive: true });
});

test('a visitor behind Cloudflare is seen by their own address, and nobody can fake one', async () => {
  const app = express(); app.set('trust proxy', TRUSTED_PROXIES); app.get('/', (req, res) => res.send(req.ip));
  const s = app.listen(0, '127.0.0.1'); await new Promise((r) => s.once('listening', r));
  const ip = async (xff) => (await fetch(`http://127.0.0.1:${s.address().port}/`, { headers: { 'X-Forwarded-For': xff } })).text();
  assert.equal(await ip('49.37.1.2, 172.70.10.10'), '49.37.1.2', 'visitor, then Cloudflare, then nginx here');
  assert.equal(await ip('1.1.1.1, 49.37.1.2, 172.70.10.10'), '49.37.1.2', 'an address the visitor made up is ignored');
  assert.equal(await ip('1.1.1.1, 203.0.113.9'), '203.0.113.9', 'straight to the server, around Cloudflare');
  assert.equal(await ip('2401:4900::5, 2606:4700::1'), '2401:4900::5');
  s.close();
});

test('settings file: replaces, adds and keeps passwords exactly, for the owner only', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'env-')), '.env');
  fs.writeFileSync(f, '# note\nPORT=8100\nSMTP_PASS=old\nSMTP_PASS=older\n', { mode: 0o644 });
  for (const SMTP_PASS of ['a#b $c=d', "it's", 'q"q\'q', 'back\\slash\\n', ' spaces ']) {
    setEnv(f, { SMTP_PASS, SMTP_HOST: 'mail.example.com' });
    assert.deepEqual(dotenv.parse(fs.readFileSync(f)), { PORT: '8100', SMTP_PASS, SMTP_HOST: 'mail.example.com' });
  }
  assert.ok(fs.readFileSync(f, 'utf8').startsWith('# note\n')); assert.equal(fs.statSync(f).mode & 0o777, 0o600);
  const read = () => fs.readFileSync(f, 'utf8'), before = read();
  assert.throws(() => setEnv(f, { SMTP_PASS: '\'`"' })); assert.throws(() => setEnv(f, { SMTP_PASS: 'a\nB=1' }));
  assert.equal(read(), before);
});

/** A tiny mail server: accepts one password, keeps the messages. */
function mailServer(password) {
  const got = [];
  const s = net.createServer((c) => {
    let data = null; c.write('220 test\r\n'); c.on('error', () => {});
    let buf = '';
    c.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\r\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 2);
      if (data !== null) { if (line === '.') { got.push(data); data = null; c.write('250 ok\r\n'); } else data += `${line}\n`; continue; }
      if (/^EHLO/i.test(line)) c.write('250-test\r\n250 AUTH PLAIN\r\n');
      else if (/^AUTH PLAIN/i.test(line)) c.write(Buffer.from(line.split(' ')[2], 'base64').toString().endsWith(`\0${password}`) ? '235 ok\r\n' : '535 wrong password\r\n');
      else if (/^DATA/i.test(line)) { data = ''; c.write('354 go\r\n'); } else if (/^QUIT/i.test(line)) c.end('221 bye\r\n'); else c.write('250 ok\r\n');
    } });
  });
  return new Promise((r) => s.listen(0, '127.0.0.1', () => r({ port: s.address().port, got, close: () => s.close() })));
}

test('email set-up: a wrong password changes nothing; a right one sends a test and saves the settings without showing the password', async () => {
  const m = await mailServer('Right-pass 1');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mail-'));
  fs.writeFileSync(path.join(dir, '.env'), 'PORT=8100\n');
  const go = (pass, ...more) => run(process.execPath, [path.join(cwd, 'scripts/setup-email.js'), '--host', '127.0.0.1', '--port', String(m.port), '--user', 'no-reply@example.com', '--test', 'me@example.com', '--alert', 'ops@example.com', ...more], { cwd: dir, env: { ...process.env, SMTP_PASS_INPUT: pass } });
  await assert.rejects(go('Wrong-pass'), (e) => /Nothing was changed/.test(e.stderr) && !e.stderr.includes('Wrong-pass'));
  assert.equal(fs.readFileSync(path.join(dir, '.env'), 'utf8'), 'PORT=8100\n');
  const { stdout } = await go('Right-pass 1');
  assert.ok(!stdout.includes('Right-pass')); assert.equal(m.got.length, 1); assert.match(m.got[0], /From: DOSE <no-reply@example\.com>/);
  const saved = dotenv.parse(fs.readFileSync(path.join(dir, '.env')));
  assert.deepEqual([saved.SMTP_USER, saved.SMTP_PASS, saved.SMTP_SECURE, saved.ALERT_EMAIL], ['no-reply@example.com', 'Right-pass 1', 'false', 'ops@example.com']);
  // a sending service: the sign-in name is not an address, so the sender is given separately
  await assert.rejects(go('Right-pass 1', '--user', 'AKIAEXAMPLE'), /Usage/);
  await go('Right-pass 1', '--user', 'AKIAEXAMPLE', '--from', 'no-reply@example.com');
  assert.match(m.got[1], /From: DOSE <no-reply@example\.com>/); assert.equal(dotenv.parse(fs.readFileSync(path.join(dir, '.env'))).SMTP_USER, 'AKIAEXAMPLE');
  m.close(); fs.rmSync(dir, { recursive: true });
});

test('in production, an email that cannot be sent never leaves its link in the logs', async () => {
  const code = "const { sendMail } = await import('./src/mail/mailer.js'); await sendMail({ to: 'someone@example.com', subject: 'Reset', text: 'https://x/reset?token=SECRET' });";
  const { stderr } = await run(process.execPath, ['--input-type=module', '-e', code], { cwd, env: { ...process.env, NODE_ENV: 'production', SMTP_HOST: '' } });
  assert.match(stderr, /not sent: Reset/); assert.doesNotMatch(stderr, /SECRET|someone|example\.com/);
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mail-')), 'storage');
  const dev = await run(process.execPath, ['--input-type=module', '-e', code], { cwd, env: { ...process.env, NODE_ENV: 'development', SMTP_HOST: '', STORAGE_DIR: dir } });
  assert.doesNotMatch(dev.stderr, /SECRET/); assert.match(fs.readFileSync(path.join(dir, 'dev-mail.txt'), 'utf8'), /someone@example\.com[^]*SECRET/, 'a developer can still open the link');
});
