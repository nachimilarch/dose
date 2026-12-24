import './setup.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

// Mock Expo push + Anthropic before the app reads its configuration.
const pushes = [], aiCalls = [];
const mock = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const j = body ? JSON.parse(body) : {};
    if (req.url.startsWith('/push')) { pushes.push(...j); res.end('{}'); return; }
    if (req.url === '/v1/messages') {
      aiCalls.push({ headers: req.headers, body: j });
      if (j.messages.at(-1).content === 'FAIL') { res.statusCode = 500; res.end('{}'); return; }
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ content: [{ type: 'text', text: 'Rep one leads with 3 calls.' }] }));
      return;
    }
    res.statusCode = 404; res.end();
  });
});
await new Promise((r) => mock.listen(0, '127.0.0.1', r));
const mport = mock.address().port;
process.env.EXPO_PUSH_URL = `http://127.0.0.1:${mport}/push`;
process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${mport}`;
process.env.ANTHROPIC_API_KEY = 'test-key';
process.env.AI_DAILY_LIMIT = '3';

const { createApp } = await import('../src/app.js');
const { dropLeftovers } = await import('./cleanup.js');
const { platform, provisionerConnection } = await import('../src/db/platform.js');
const { applyMigrations } = await import('../src/db/migrator.js');
const { destroyOrganization } = await import('../src/provisioning/provision.js');
const { closeAllTenantPools, getTenant } = await import('../src/db/tenants.js');
const { runRemindersFor } = await import('../src/notify/reminders.js');

let server, base;
const call = async (path, { token, method = 'GET', json } = {}) => {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let body;
  if (json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
  const res = await fetch(base + path, { method, headers, body });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const post = (p, t, j) => call(p, { token: t, method: 'POST', json: j });
const patch = (p, t, j) => call(p, { token: t, method: 'PATCH', json: j });
const PW = 'password-12345';
const C = 'nt-one';
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
let admin, mgr, rep, rep2;
const id = {};
let orgId;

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
  assert.equal((await post('/api/signup', null, { companyName: C, companyCode: C, adminName: 'nadmin', adminUsername: 'nadmin', adminEmail: 'nadmin@example.com', password: PW })).status, 201);
  const login = async (u) => (await post('/api/auth/login', null, { company: C, username: u, password: PW })).body.token;
  admin = await login('nadmin');
  const mk = async (username, role, managerIds = []) => (await post('/api/users', admin, { username, password: PW, fullName: `${username} person`, role, managerIds })).body.id;
  id.mgr = await mk('nmgr', 'L2'); id.rep = await mk('nrep', 'L1', [id.mgr]); id.rep2 = await mk('nrep2', 'L1', [id.mgr]);
  mgr = await login('nmgr'); rep = await login('nrep'); rep2 = await login('nrep2');
  id.d = (await post('/api/doctors', admin, { name: 'Dr Rao', assignTo: [id.rep] })).body.id;
  [orgId] = (await platform.query('SELECT id FROM organizations'))[0].map((o) => o.id);
});
after(async () => {
  const [orgs] = await platform.query('SELECT id FROM organizations');
  for (const o of orgs) await destroyOrganization(o.id);
  const conn = await provisionerConnection();
  await conn.query('DROP DATABASE IF EXISTS cipher_platform_test');
  await conn.end();
  await closeAllTenantPools(); await platform.end(); server.close(); mock.close();
});

test('decisions notify the person; inbox is private; read marks only mine', async () => {
  const e = await post('/api/expenses', rep, { date: today, category: 'Travel', amount: 300 });
  assert.equal((await patch(`/api/expenses/${e.body.id}/decision`, mgr, { status: 'Approved' })).status, 200);
  const mine = (await call('/api/notifications', { token: rep })).body;
  assert.equal(mine.unread, 1);
  assert.match(mine.items[0].title, /Expense approved/);
  assert.equal((await call('/api/notifications', { token: rep2 })).body.unread, 0, 'not visible to others');
  await post('/api/notifications/read', rep2, {});
  assert.equal((await call('/api/notifications', { token: rep })).body.unread, 1, 'someone else marking read does not touch mine');
  await post('/api/notifications/read', rep, { ids: [mine.items[0].id] });
  assert.equal((await call('/api/notifications?unread=1', { token: rep })).body.items.length, 0);
  assert.equal((await call('/api/notifications', { token: null })).status, 401);
});

test('push tokens: validated, device follows the latest sign-in, push is sent to registered devices', async () => {
  assert.equal((await post('/api/notifications/register-token', rep, { token: 'garbage-token-value' })).status, 400);
  const tok = 'ExponentPushToken[abc123def456]';
  assert.equal((await post('/api/notifications/register-token', rep, { token: tok, platform: 'android' })).status, 200);
  await post('/api/notifications/announce', admin, { title: 'Meeting', body: 'Team call at 5pm' });
  assert.equal(pushes.length, 1);
  assert.equal(pushes[0].to, tok);
  assert.equal(pushes[0].title, 'Meeting');
  // Same device, different person signs in: the token moves.
  await post('/api/notifications/register-token', rep2, { token: tok });
  pushes.length = 0;
  await post('/api/notifications/announce', admin, { title: 'Again', body: 'Second one' });
  assert.equal(pushes.length, 1);
  assert.equal((await call('/api/notifications', { token: rep })).body.items.filter((n) => n.title === 'Again').length, 1, 'inbox still has it');
  assert.equal((await post('/api/notifications/announce', rep, { title: 'Hi', body: 'There' })).status, 403);
  assert.equal((await post('/api/notifications/announce', admin, { title: 'Only L2', body: 'managers', role: 'L2' })).body.sent, 1);
});

test('reminders: nudge only people clocked in with no calls; digest to managers; none on days off', async () => {
  const t = await getTenant(orgId);
  await t.db.query("INSERT INTO attendance (user_id, work_date, work_type, status) VALUES (?,?,'Field Work','Present')", [id.rep, today]);
  await t.db.query("INSERT INTO attendance (user_id, work_date, work_type, status) VALUES (?,?,'Field Work','Present')", [id.rep2, today]);
  await t.db.query('INSERT INTO dcr_visits (user_id, doctor_id, visit_date, visit_time) VALUES (?,?,?,?)', [id.rep2, id.d, today, '10:00:00']);
  await t.db.query('DELETE FROM notifications');
  const sunday = '2026-11-01', monday = '2026-11-02';
  assert.equal(new Date(`${sunday}T00:00:00Z`).getUTCDay(), 0);
  assert.equal((await runRemindersFor(t.db, 'nudge', sunday)).skipped, 'day off');
  await t.db.query("INSERT INTO holidays (holiday_date, title) VALUES (?, 'Test holiday')", [monday]);
  assert.equal((await runRemindersFor(t.db, 'digest', monday)).skipped, 'day off', 'holiday');
  const nudge = await runRemindersFor(t.db, 'nudge', today === sunday ? monday : today);
  const [n] = await t.db.query("SELECT user_id FROM notifications WHERE kind = 'nudge'");
  if (new Date(`${today}T00:00:00Z`).getUTCDay() !== 0) {
    assert.deepEqual(n.map((x) => x.user_id), [id.rep], 'rep2 already logged a call');
    assert.equal(nudge.sent, 1);
    const dg = await runRemindersFor(t.db, 'digest', today);
    assert.equal(dg.sent, 1);
    const inbox = (await call('/api/notifications', { token: mgr })).body.items.find((x) => x.kind === 'digest');
    assert.match(inbox.title, /1 calls, 2\/2 reported/);
  }
  await t.db.query("UPDATE doctors SET birthday = ? WHERE id = ?", [`1980-${today.slice(5)}`, id.d]);
  assert.equal((await runRemindersFor(t.db, 'events', today)).sent, 1);
  await assert.rejects(runRemindersFor(t.db, 'bogus', today), /Unknown reminder/);
});

test('assistant: grounded request, daily limit, scoped data, failures are clean', async () => {
  // Off until the company's admin turns it on, after seeing what is sent abroad.
  assert.equal((await call('/api/ai/status', { token: rep })).body.enabled, false);
  const off = await post('/api/ai/chat', mgr, { message: 'Who is doing best?' });
  assert.equal(off.status, 403); assert.equal(off.body.code, 'AI_OFF'); assert.equal(aiCalls.length, 0, 'nothing left the server');
  const ai = (await call('/api/privacy/ai', { token: admin })).body;
  assert.equal(ai.enabled, false); assert.match(ai.disclosure.text, /United States/);
  assert.equal((await call('/api/privacy/ai', { token: mgr })).status, 403);
  assert.equal((await call('/api/privacy/ai', { token: admin, method: 'PUT', json: { enabled: true } })).status, 409, 'the disclosure must be confirmed');
  assert.equal((await call('/api/privacy/ai', { token: admin, method: 'PUT', json: { enabled: true, disclosureVersion: ai.disclosure.version } })).status, 200);
  assert.equal((await call('/api/ai/status', { token: rep })).body.enabled, true);
  const r = await post('/api/ai/chat', mgr, { message: 'Who is doing best?' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.reply, 'Rep one leads with 3 calls.');
  const sent = aiCalls.at(-1);
  assert.equal(sent.headers['x-api-key'], 'test-key');
  assert.match(sent.body.system, /Answer ONLY from the data/);
  const people = JSON.parse(sent.body.system.match(/<data[^>]*>\n([\s\S]*?)\n<\/data>/)[1]);
  assert.deepEqual(people.map((p) => p.name).sort(), ['nmgr person', 'nrep person', 'nrep2 person'], 'manager sees self and team, never the admin');
  assert.equal(people.find((p) => p.name === 'nrep2 person').calls, 1);
  // A rep only ever gets their own numbers.
  await post('/api/ai/chat', rep, { message: 'How am I doing?' });
  const mine = JSON.parse(aiCalls.at(-1).body.system.match(/<data[^>]*>\n([\s\S]*?)\n<\/data>/)[1]);
  assert.deepEqual(mine.map((p) => p.name), ['nrep person']);
  assert.equal((await post('/api/ai/chat', rep, { message: '' })).status, 400);
  assert.equal((await post('/api/ai/insights', rep, {})).status, 200);
  assert.equal((await post('/api/ai/chat', rep, { message: 'third' })).status, 200);
  assert.equal((await post('/api/ai/chat', rep, { message: 'over the limit' })).status, 429, 'limit of 3 per day');
  assert.equal((await call('/api/ai/status', { token: rep })).body.used, 3);
  const bad = await post('/api/ai/chat', rep2, { message: 'FAIL' });
  assert.equal(bad.status, 502);
  assert.doesNotMatch(JSON.stringify(bad.body), /test-key|500/);
});
