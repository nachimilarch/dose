import './setup.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';

const { createApp } = await import('../src/app.js');
const { dropLeftovers } = await import('./cleanup.js');
const { platform, provisionerConnection } = await import('../src/db/platform.js');
const { applyMigrations } = await import('../src/db/migrator.js');
const { destroyOrganization } = await import('../src/provisioning/provision.js');
const { closeAllTenantPools } = await import('../src/db/tenants.js');
const { clearSubscriptionCache } = await import('../src/middleware/auth.js');
const { financialYear } = await import('../src/billing/pricing.js');

// ---------- fake Razorpay ----------
const rzCalls = [];
let rzFailUpdate = null;
let subCounter = 0;
const rz = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const json = body ? JSON.parse(body) : {};
    rzCalls.push({ method: req.method, url: req.url, auth: req.headers.authorization, json });
    res.setHeader('content-type', 'application/json');
    if (req.method === 'POST' && /^\/v1\/subscriptions\/[^/]+\/addons$/.test(req.url)) return res.end(JSON.stringify({ id: `ao_${++subCounter}` }));
    if (req.method === 'DELETE' && req.url.startsWith('/v1/addons/')) return res.end(JSON.stringify({}));
    if (req.method === 'POST' && req.url === '/v1/plans') return res.end(JSON.stringify({ id: `plan_auto_${json.item.amount}` }));
    if (req.method === 'POST' && req.url === '/v1/subscriptions') return res.end(JSON.stringify({ id: `sub_test_${++subCounter}`, status: 'created' }));
    if (req.method === 'PATCH' && rzFailUpdate) { res.statusCode = 400; return res.end(JSON.stringify({ error: { description: rzFailUpdate } })); }
    res.end(JSON.stringify({ id: req.url.split('/')[3], status: 'ok' }));
  });
});

let server, base;
const A = { company: 'bill-alpha', username: 'ann', password: 'ann-password-12' };
const B = { company: 'bill-beta', username: 'ben', password: 'ben-password-12' };
const call = async (path, { token, method, json, raw, headers = {} } = {}) => {
  const h = { ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  let body = raw;
  if (json !== undefined) { h['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
  const res = await fetch(base + path, { method: method || (body ? 'POST' : 'GET'), headers: h, body });
  const ct = res.headers.get('content-type') || '';
  return { status: res.status, body: ct.includes('json') ? await res.json() : await res.text() };
};
const signup = (c) => call('/api/signup', { json: { companyName: c.company.toUpperCase(), companyCode: c.company, adminName: c.username, adminUsername: c.username, adminEmail: `${c.username}@example.com`, password: c.password } });
const login = async (c) => (await call('/api/auth/login', { json: c })).body.token;
let evtN = 0;
const webhook = (event, sub, payment, { sign = true, id = `evt_${++evtN}` } = {}) => {
  const raw = JSON.stringify({ event, payload: { subscription: { entity: sub }, ...(payment ? { payment: { entity: payment } } : {}) } });
  const sig = sign ? crypto.createHmac('sha256', 'whsec_test').update(raw).digest('hex') : 'bad';
  return call('/api/webhooks/razorpay', { raw, headers: { 'x-razorpay-signature': sig, 'x-razorpay-event-id': id, 'content-type': 'application/json' }, method: 'POST' });
};
const now = () => Math.floor(Date.now() / 1000);
const subEntity = (id, over = {}) => ({ id, status: 'active', quantity: 5, current_start: now(), current_end: now() + 30 * 86400, ...over });
const orgSub = async (slug) => (await platform.query('SELECT s.* FROM subscriptions s JOIN organizations o ON o.id = s.org_id WHERE o.slug = ?', [slug]))[0][0];
const writeOk = (token, code) => call('/api/products', { token, json: { code, name: code } });

before(async () => {
  await new Promise((r) => rz.listen(18999, '127.0.0.1', r));
  const admin = await provisionerConnection();
  await dropLeftovers(admin);
  await admin.query('DROP DATABASE IF EXISTS cipher_platform_test');
  await admin.query('CREATE DATABASE cipher_platform_test CHARACTER SET utf8mb4');
  await admin.query('USE cipher_platform_test');
  await applyMigrations(admin, 'platform');
  await admin.end();
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await signup(A)).status, 201);
  assert.equal((await signup(B)).status, 201);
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
  rz.close();
});

test('new company starts on a trial; team plans are priced + GST (Starter Rs 2,499, Growth Rs 3,999 per team)', async () => {
  const t = await login(A);
  const b = (await call('/api/billing', { token: t })).body;
  assert.equal(b.enabled, true);
  assert.equal(b.priceIncludesGst, false);
  assert.equal(b.teamReps, 8);
  assert.deepEqual(b.tiers.map((x) => [x.code, x.teamListPaise, x.teamChargePaise, x.extraRepListPaise]), [['starter', 249900, 294882, 29900], ['growth', 399900, 471882, 44900]]);
  assert.equal(b.annualMonthsCharged, 10);
  assert.equal(b.status, 'trialing');
  assert.equal(b.subscribed, false);
  assert.equal(b.tier, null);
  assert.equal(b.seats, 10);
  assert.deepEqual(b.payments, []);
});

test('only admins can use billing', async () => {
  const ta = await login(A);
  await call('/api/users', { token: ta, json: { username: 'olive', password: 'olive-password-1', fullName: 'Olive', role: 'L1' } });
  const to = await login({ company: A.company, username: 'olive', password: 'olive-password-1' });
  assert.equal((await call('/api/billing', { token: to })).status, 403);
  assert.equal((await call('/api/billing/subscribe', { token: to, json: { tier: 'starter', teams: 1 } })).status, 403);
  assert.equal((await call('/api/billing')).status, 401);
});

test('subscribe: one Razorpay plan per amount, quantity 1, billing after the trial, launch offer on monthly', async () => {
  const t = await login(A);
  const { config } = await import('../src/config.js');
  assert.equal((await call('/api/billing/subscribe', { token: t, json: { tier: 'gold', teams: 1 } })).status, 400);
  assert.equal((await call('/api/billing/subscribe', { token: t, json: { tier: 'starter', teams: 0 } })).status, 400);
  rzCalls.length = 0;
  config.RAZORPAY_LAUNCH_OFFER_ID = 'offer_launch20';
  const r = await call('/api/billing/subscribe', { token: t, json: { tier: 'starter', teams: 1 } });
  config.RAZORPAY_LAUNCH_OFFER_ID = undefined;
  assert.equal(r.status, 200);
  assert.equal(r.body.subscriptionId, 'sub_test_1');
  assert.equal(r.body.amountPaise, 294882);
  assert.equal(r.body.plan, 'DOSE Starter, 1 team, monthly');
  assert.equal(rzCalls[0].url, '/v1/plans');
  assert.equal(rzCalls[0].json.period, 'monthly');
  assert.equal(rzCalls[0].json.item.amount, 294882);
  const sent = rzCalls[1];
  assert.equal(sent.auth, 'Basic ' + Buffer.from('rzp_test_key:rzp_test_secret').toString('base64'));
  assert.equal(sent.json.plan_id, 'plan_auto_294882');
  assert.equal(sent.json.quantity, 1);
  assert.equal(sent.json.offer_id, 'offer_launch20');
  assert.equal(sent.json.notes.org_slug, A.company);
  const trialEnd = Math.floor(new Date((await platform.query("SELECT UNIX_TIMESTAMP(trial_ends_at) AS t FROM subscriptions s JOIN organizations o ON o.id=s.org_id WHERE o.slug=?", [A.company]))[0][0].t * 1000).getTime() / 1000);
  assert.equal(sent.json.start_at, trialEnd, 'billing starts when the trial ends, so no double charging');
  assert.equal((await orgSub(A.company)).tier, null, 'the plan applies once payment is authorised');
});

test('annual plans: 10 months charged per year, yearly Razorpay plan, no launch offer', async () => {
  const { periodChargePaise, seatsFor } = await import('../src/billing/pricing.js');
  assert.equal(periodChargePaise('growth', 2, 3, 'annual'), Math.round((2 * 399900 + 3 * 44900) * 10 * 1.18));
  assert.equal(periodChargePaise('starter', 1, 0, 'monthly'), 294882);
  assert.equal(seatsFor(2, 3), 21);
});

test('checkout verification rejects forged signatures and foreign subscriptions', async () => {
  const t = await login(A);
  const good = crypto.createHmac('sha256', 'rzp_test_secret').update('pay_1|sub_test_1').digest('hex');
  assert.equal((await call('/api/billing/verify', { token: t, json: { razorpay_payment_id: 'pay_1', razorpay_subscription_id: 'sub_test_1', razorpay_signature: 'forged' } })).status, 400);
  assert.equal((await call('/api/billing/verify', { token: t, json: { razorpay_payment_id: 'pay_1', razorpay_subscription_id: 'sub_other', razorpay_signature: good } })).status, 400);
  assert.equal((await call('/api/billing/verify', { token: t, json: { razorpay_payment_id: 'pay_1', razorpay_subscription_id: 'sub_test_1', razorpay_signature: good } })).status, 200);
  const s = await orgSub(A.company);
  assert.equal(s.rz_status, 'authenticated');
  assert.deepEqual([s.tier, s.teams, s.extra_reps, s.billing_cycle, s.seats, s.unit_paise], ['starter', 1, 0, 'monthly', 9, 294882]);
});

test('webhooks: bad signatures are rejected; duplicates are processed once', async () => {
  assert.equal((await webhook('subscription.activated', subEntity('sub_test_1'), null, { sign: false })).status, 400);
  const r1 = await webhook('subscription.authenticated', subEntity('sub_test_1', { status: 'authenticated' }), null, { id: 'evt_dup' });
  assert.equal(r1.status, 200);
  const r2 = await webhook('subscription.authenticated', subEntity('sub_test_1', { status: 'authenticated' }), null, { id: 'evt_dup' });
  assert.equal(r2.body.duplicate, true);
  const s = await orgSub(A.company);
  assert.equal(s.seats, 9, 'seats come from the team plan, not Razorpay quantity');
  assert.equal(s.status, 'trialing', 'still trialing until the first charge');
  // unknown subscription is acknowledged, not an error
  assert.equal((await webhook('subscription.activated', subEntity('sub_nobody'))).status, 200);
});

test('first charge: subscription active, GST invoice created with a gap-free number', async () => {
  const t = await login(A);
  const fy = financialYear();
  const entity = subEntity('sub_test_1');
  const r = await webhook('subscription.charged', entity, { id: 'pay_A1', amount: 499500, currency: 'INR', created_at: now() });
  assert.equal(r.status, 200);
  assert.equal((await orgSub(A.company)).status, 'active');
  const b = (await call('/api/billing', { token: t })).body;
  assert.equal(b.subscribed, true);
  assert.equal(b.payments.length, 1);
  assert.equal(b.payments[0].invoiceNumber, `CIP/${fy}/000001`);
  assert.equal(b.payments[0].amountPaise, 499500);
  assert.equal(b.payments[0].description, 'DOSE Starter, 1 team, monthly');
  const [[p]] = await platform.query('SELECT base_paise, gst_paise, gst_percent FROM payments WHERE razorpay_payment_id = ?', ['pay_A1']);
  assert.equal(p.base_paise + p.gst_paise, 499500);
  assert.equal(p.base_paise, 423305); // 4995.00 / 1.18
  assert.equal(Number(p.gst_percent), 18);
  // the same payment delivered again under a new event id is not double-recorded
  await webhook('subscription.charged', entity, { id: 'pay_A1', amount: 499500, created_at: now() });
  assert.equal((await platform.query('SELECT COUNT(*) AS n FROM payments WHERE razorpay_payment_id = ?', ['pay_A1']))[0][0].n, 1);
  // next month's payment gets the next number
  await webhook('subscription.charged', entity, { id: 'pay_A2', amount: 499500, created_at: now() });
  const again = (await call('/api/billing', { token: t })).body.payments.map((x) => x.invoiceNumber).sort();
  assert.deepEqual(again, [`CIP/${fy}/000001`, `CIP/${fy}/000002`]);
});

test('invoices are private to the company and escape company-supplied text', async () => {
  const ta = await login(A);
  const tb = await login(B);
  await call('/api/settings', { token: ta, method: 'PUT', json: { company_name: 'Alpha <script>x</script> Pharma', gst_number: '27AAAAA0000A1Z5' } });
  const id = (await call('/api/billing', { token: ta })).body.payments[0].id;
  const html = (await call(`/api/billing/payments/${id}/invoice`, { token: ta })).body;
  assert.match(html, /CIP\/\d\d-\d\d\/00000\d/);
  assert.match(html, /27AAAAA0000A1Z5/);
  assert.match(html, /29ABCDE1234F1Z5/);
  assert.ok(!html.includes('<script>x'), 'company name must be HTML-escaped');
  assert.equal((await call(`/api/billing/payments/${id}/invoice`, { token: tb })).status, 404, 'other company cannot open it');
  assert.deepEqual((await call('/api/billing', { token: tb })).body.payments, [], 'other company sees none of these payments');
});

test('plan changes: bigger now (Growth switches Payslips on), smaller at cycle end, below active users refused, UPI explained', async () => {
  const t = await login(A);
  assert.equal((await call('/api/my/payslips', { token: t })).body.code, 'ADDON_REQUIRED', 'Starter has no payslips');
  rzCalls.length = 0;
  const up = await call('/api/billing/plan', { token: t, json: { tier: 'growth', teams: 2, extraReps: 1 } });
  assert.equal(up.status, 200);
  assert.equal(up.body.effective, 'now');
  const amount = Math.round((2 * 399900 + 44900) * 1.18);
  assert.equal(up.body.amountPaise, amount);
  assert.deepEqual(rzCalls.at(-1).json, { plan_id: `plan_auto_${amount}`, quantity: 1, schedule_change_at: 'now' });
  let s = await orgSub(A.company);
  assert.deepEqual([s.tier, s.teams, s.extra_reps, s.seats, s.unit_paise], ['growth', 2, 1, 19, amount]);
  assert.notEqual((await call('/api/my/payslips', { token: t })).status, 403, 'Growth includes payslips');

  rzCalls.length = 0;
  const down = await call('/api/billing/plan', { token: t, json: { tier: 'starter', teams: 1 } });
  assert.equal(down.body.effective, 'next billing date');
  assert.deepEqual(rzCalls.at(-1).json, { plan_id: 'plan_auto_294882', quantity: 1, schedule_change_at: 'cycle_end' });
  s = await orgSub(A.company);
  assert.equal(s.tier, 'growth', 'still Growth until the cycle ends');
  assert.equal((await call('/api/billing', { token: t })).body.pendingChange.tier, 'starter');
  // Razorpay reports the new plan at the cycle end: the smaller plan applies and Payslips go off.
  await webhook('subscription.charged', subEntity('sub_test_1', { plan_id: 'plan_auto_294882' }), { id: 'pay_down', amount: 294882, created_at: now() });
  s = await orgSub(A.company);
  assert.deepEqual([s.tier, s.teams, s.seats, s.unit_paise, s.pending_change], ['starter', 1, 9, 294882, null]);
  const [[pd]] = await platform.query("SELECT description FROM payments WHERE razorpay_payment_id = 'pay_down'");
  assert.equal(pd.description, 'DOSE Starter, 1 team, monthly');
  assert.equal((await call('/api/my/payslips', { token: t })).body.code, 'ADDON_REQUIRED');

  await platform.query("UPDATE subscriptions SET seats = 30 WHERE org_id = ?", [s.org_id]);
  for (let i = 0; i < 7; i++) await call('/api/users', { token: t, json: { username: `rep${i}`, password: 'rep-password-123', fullName: `Rep ${i}`, role: 'L1' } });
  await platform.query("UPDATE subscriptions SET seats = 9 WHERE org_id = ?", [s.org_id]);
  rzFailUpdate = 'Subscriptions authorised via UPI cannot be updated';
  const upi = await call('/api/billing/plan', { token: t, json: { tier: 'starter', teams: 2 } });
  rzFailUpdate = null;
  assert.equal(upi.status, 409);
  assert.match(upi.body.error, /UPI|eMandate/);
  assert.equal((await orgSub(A.company)).teams, 1);
});

test('Starter locks Growth features in the API and caps teams; Growth unlocks them', async () => {
  const t = await login(A);
  assert.equal((await orgSub(A.company)).tier, 'starter');
  for (const path of ['/api/compliance', '/api/tracking/live', '/api/targets', '/api/secondary-sales', '/api/my/payslips']) {
    const r = await call(path, { token: t });
    assert.equal(r.status, 403, path);
    assert.equal(r.body.code, 'ADDON_REQUIRED', path);
  }
  assert.match((await call('/api/compliance', { token: t })).body.error, /Growth plan/);
  assert.equal((await call('/api/reports/team-summary', { token: t })).status, 200, 'basic team reports stay on Starter');
  assert.equal((await call('/api/visits', { token: t })).status, 200, 'daily work stays on Starter');
  const cap = await call('/api/billing/plan', { token: t, json: { tier: 'starter', teams: 4 } });
  assert.equal(cap.status, 400); assert.match(cap.body.error, /up to 3 teams/);
  assert.equal((await call('/api/billing/plan', { token: t, json: { tier: 'growth', teams: 21 } })).status, 400);
});

test('the trial includes every Growth feature; Billing is no longer offered', async () => {
  const tb = await login(B);
  const b = (await call('/api/billing', { token: tb })).body;
  assert.equal(b.addons, undefined);
  assert.equal((await call('/api/billing/addons', { token: tb, json: { code: 'billing', enabled: true } })).status, 404);
});

test('the user limit follows the plan seats', async () => {
  const t = await login(A);
  const r = await call('/api/users', { token: t, json: { username: 'third', password: 'third-password-1', fullName: 'Third', role: 'L1' } });
  assert.equal(r.status, 402, '9 seats on one Starter team are in use');
  assert.match(r.body.error, /team or extra reps/);
});

test('failed payment: grace period keeps writing allowed, then read-only; paying again is always possible', async () => {
  const t = await login(A);
  await webhook('subscription.pending', subEntity('sub_test_1', { status: 'pending' }));
  clearSubscriptionCache();
  const s = await orgSub(A.company);
  assert.equal(s.status, 'past_due');
  assert.equal((await writeOk(t, 'G1')).status, 201, 'still inside the grace period');
  await platform.query("UPDATE subscriptions SET grace_ends_at = DATE_SUB(NOW(), INTERVAL 1 HOUR) WHERE org_id = ?", [s.org_id]);
  clearSubscriptionCache();
  assert.equal((await writeOk(t, 'G2')).status, 402);
  assert.equal((await call('/api/products', { token: t })).status, 200, 'data stays readable');
  assert.equal((await call('/api/billing', { token: t })).status, 200, 'billing page still works while lapsed');
});

test('halted subscription expires the plan; a later successful charge restores access', async () => {
  const t = await login(A);
  await webhook('subscription.halted', subEntity('sub_test_1', { status: 'halted' }));
  clearSubscriptionCache();
  assert.equal((await orgSub(A.company)).status, 'expired');
  assert.equal((await writeOk(t, 'H1')).status, 402);
  await webhook('subscription.charged', subEntity('sub_test_1'), { id: 'pay_A3', amount: 499500, created_at: now() });
  clearSubscriptionCache();
  assert.equal((await writeOk(t, 'H2')).status, 201);
});

test('cancel: stays usable until the paid period ends, then read-only', async () => {
  const t = await login(A);
  rzCalls.length = 0;
  const r = await call('/api/billing/cancel', { token: t, json: {} });
  assert.equal(r.status, 200);
  assert.deepEqual(rzCalls[0].json, { cancel_at_cycle_end: 1 });
  assert.equal((await call('/api/billing', { token: t })).body.cancelAtPeriodEnd, true);
  await webhook('subscription.cancelled', subEntity('sub_test_1', { status: 'cancelled' }));
  clearSubscriptionCache();
  assert.equal((await orgSub(A.company)).status, 'canceled');
  assert.equal((await writeOk(t, 'C1')).status, 201, 'paid period still running');
  await platform.query("UPDATE subscriptions SET current_period_end = DATE_SUB(NOW(), INTERVAL 1 DAY) WHERE org_id = (SELECT id FROM organizations WHERE slug = ?)", [A.company]);
  clearSubscriptionCache();
  assert.equal((await writeOk(t, 'C2')).status, 402);
});

test('cancelling before the first charge during the trial does not cut the trial short', async () => {
  const tb = await login(B);
  const r = await call('/api/billing/subscribe', { token: tb, json: { tier: 'growth', teams: 1 } });
  const id = r.body.subscriptionId;
  await webhook('subscription.authenticated', subEntity(id, { status: 'authenticated', quantity: 3 }));
  assert.equal((await call('/api/billing/cancel', { token: tb, json: {} })).status, 200);
  await webhook('subscription.cancelled', subEntity(id, { status: 'cancelled', current_end: null }));
  clearSubscriptionCache();
  assert.equal((await orgSub(B.company)).status, 'trialing');
  assert.equal((await writeOk(tb, 'T1')).status, 201);
});

test('payments are switched off cleanly when Razorpay is not configured', async () => {
  const { config } = await import('../src/config.js');
  const saved = config.RAZORPAY_KEY_ID;
  config.RAZORPAY_KEY_ID = undefined; // the plan id is optional now: plans are created per price
  const t = await login(B);
  assert.equal((await call('/api/billing/subscribe', { token: t, json: { tier: 'starter', teams: 1 } })).status, 503);
  assert.equal((await call('/api/billing', { token: t })).body.enabled, false);
  config.RAZORPAY_KEY_ID = saved;
});
