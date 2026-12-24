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

test('new company starts on a 30-day trial with everything; per-user plans are priced + GST', async () => {
  const t = await login(A);
  const b = (await call('/api/billing', { token: t })).body;
  assert.equal(b.enabled, true);
  assert.equal(b.priceIncludesGst, false);
  assert.deepEqual(b.tiers.map((x) => [x.code, x.userListPaise, x.userChargePaise, x.minUsers, x.maxUsers, x.selfServe]),
    [['starter', 29900, 35282, 1, 15, true], ['growth', 49900, 58882, 5, null, true], ['enterprise', 79900, 94282, 50, null, false]]);
  assert.deepEqual(b.tiers.find((x) => x.code === 'enterprise').cycles, ['annual']);
  assert.deepEqual(b.tiers.find((x) => x.code === 'enterprise').planned, [], 'nothing is promised that is not built');
  assert.deepEqual(b.addons.map((x) => [x.code, x.userListPaise, x.userChargePaise]), [['billing', 9900, 11682], ['payslips', 9900, 11682]]);
  assert.equal(b.annualDiscountPercent, 15);
  assert.equal(b.minBilledUsers, 1);
  assert.equal(b.trialDays, 30);
  assert.equal(b.status, 'trialing');
  assert.equal(b.subscribed, false);
  assert.equal(b.tier, null);
  assert.equal(b.seats, 10);
  assert.equal(b.activeUsers, 1, 'the admin alone takes one seat');
  assert.equal(b.activeAdmins, 1);
  assert.deepEqual(b.payments, []);
  const days = (b.trialEndsAt - Date.now()) / 86400000;
  assert.ok(days > 29.9 && days <= 30.01, `trial of ${days} days`);
  assert.deepEqual((await call('/api/auth/me', { token: t })).body.addons, ['billing', 'insights', 'payslips'], 'the trial has every feature');
});

test('only admins can use billing', async () => {
  const ta = await login(A);
  await call('/api/users', { token: ta, json: { username: 'olive', password: 'long-enough-pw-1', fullName: 'Olive', role: 'L1' } });
  const to = await login({ company: A.company, username: 'olive', password: 'long-enough-pw-1' });
  assert.equal((await call('/api/billing', { token: to })).status, 403);
  assert.equal((await call('/api/billing/subscribe', { token: to, json: { tier: 'starter', users: 5 } })).status, 403);
  assert.equal((await call('/api/billing')).status, 401);
});

test('subscribe: one Razorpay plan per per-user price, quantity = users, size rules, billing after the trial', async () => {
  const t = await login(A);
  const { config } = await import('../src/config.js');
  const bad = async (json, re) => { const r = await call('/api/billing/subscribe', { token: t, json }); assert.equal(r.status, 400, JSON.stringify(json)); if (re) assert.match(r.body.error, re); };
  await bad({ tier: 'gold', users: 5 });
  await bad({ tier: 'enterprise', users: 60 }, /Enterprise/);
  await bad({ tier: 'starter', users: 0 });
  await bad({ tier: 'starter', users: 16 }, /up to 15 users/);
  await bad({ tier: 'growth', users: 4 }, /at least 5 users/);
  await bad({ tier: 'growth', users: 10, addons: ['insights'] });
  rzCalls.length = 0;
  config.RAZORPAY_LAUNCH_OFFER_ID = 'offer_launch20';
  const r = await call('/api/billing/subscribe', { token: t, json: { tier: 'starter', users: 5 } });
  config.RAZORPAY_LAUNCH_OFFER_ID = undefined;
  assert.equal(r.status, 200);
  assert.equal(r.body.subscriptionId, 'sub_test_1');
  assert.equal(r.body.amountPaise, 5 * 35282);
  assert.equal(r.body.plan, 'DOSE Starter, 5 users, monthly');
  assert.equal(rzCalls[0].url, '/v1/plans');
  assert.equal(rzCalls[0].json.period, 'monthly');
  assert.equal(rzCalls[0].json.item.amount, 35282, 'the Razorpay plan is the price of one user');
  const sent = rzCalls[1];
  assert.equal(sent.auth, 'Basic ' + Buffer.from('rzp_test_key:rzp_test_secret').toString('base64'));
  assert.equal(sent.json.plan_id, 'plan_auto_35282');
  assert.equal(sent.json.quantity, 5);
  assert.equal(sent.json.offer_id, 'offer_launch20');
  assert.equal(sent.json.notes.org_slug, A.company);
  const trialEnd = Math.floor(new Date((await platform.query("SELECT UNIX_TIMESTAMP(trial_ends_at) AS t FROM subscriptions s JOIN organizations o ON o.id=s.org_id WHERE o.slug=?", [A.company]))[0][0].t * 1000).getTime() / 1000);
  assert.equal(sent.json.start_at, trialEnd, 'billing starts when the trial ends, so no double charging');
  assert.equal((await orgSub(A.company)).tier, null, 'the plan applies once payment is authorised');
});

test('price maths: add-ons per user, annual 15% off rounded to the rupee, Enterprise includes add-ons', async () => {
  const { userPeriodChargePaise, periodChargePaise, chargeableAddons } = await import('../src/billing/pricing.js');
  const prices = { billing: 9900, payslips: 9900 };
  assert.equal(userPeriodChargePaise('starter', ['billing', 'payslips'], 'monthly', prices), Math.round((29900 + 9900 + 9900) * 1.18));
  assert.equal(userPeriodChargePaise('growth', [], 'annual', prices), Math.round(509000 * 1.18), 'Rs 499 x 12 x 0.85 = Rs 5,089.80, rounded to Rs 5,090');
  assert.equal(userPeriodChargePaise('growth', ['payslips'], 'annual', prices), Math.round(610000 * 1.18));
  assert.equal(periodChargePaise('growth', 12, ['payslips'], 'monthly', prices), 12 * Math.round(59800 * 1.18));
  assert.deepEqual(chargeableAddons('enterprise', ['billing', 'payslips']), []);
  assert.equal(userPeriodChargePaise('enterprise', ['billing'], 'annual', prices), Math.round(79900 * 12 * 1.18), 'Enterprise is annual at list price');
});

test('checkout verification rejects forged signatures and foreign subscriptions', async () => {
  const t = await login(A);
  const good = crypto.createHmac('sha256', 'rzp_test_secret').update('pay_1|sub_test_1').digest('hex');
  assert.equal((await call('/api/billing/verify', { token: t, json: { razorpay_payment_id: 'pay_1', razorpay_subscription_id: 'sub_test_1', razorpay_signature: 'forged' } })).status, 400);
  assert.equal((await call('/api/billing/verify', { token: t, json: { razorpay_payment_id: 'pay_1', razorpay_subscription_id: 'sub_other', razorpay_signature: good } })).status, 400);
  assert.equal((await call('/api/billing/verify', { token: t, json: { razorpay_payment_id: 'pay_1', razorpay_subscription_id: 'sub_test_1', razorpay_signature: good } })).status, 200);
  const s = await orgSub(A.company);
  assert.equal(s.rz_status, 'authenticated');
  assert.deepEqual([s.tier, s.plan_addons, s.billing_cycle, s.seats, s.unit_paise], ['starter', null, 'monthly', 5, 5 * 35282]);
});

test('webhooks: bad signatures are rejected; duplicates are processed once', async () => {
  assert.equal((await webhook('subscription.activated', subEntity('sub_test_1'), null, { sign: false })).status, 400);
  const r1 = await webhook('subscription.authenticated', subEntity('sub_test_1', { status: 'authenticated' }), null, { id: 'evt_dup' });
  assert.equal(r1.status, 200);
  const r2 = await webhook('subscription.authenticated', subEntity('sub_test_1', { status: 'authenticated' }), null, { id: 'evt_dup' });
  assert.equal(r2.body.duplicate, true);
  const s = await orgSub(A.company);
  assert.equal(s.seats, 5, 'seats come from the plan');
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
  assert.equal(b.payments[0].description, 'DOSE Starter, 5 users, monthly');
  const [[p]] = await platform.query('SELECT base_paise, gst_paise, gst_percent, seats FROM payments WHERE razorpay_payment_id = ?', ['pay_A1']);
  assert.equal(p.base_paise + p.gst_paise, 499500);
  assert.equal(p.base_paise, 423305); // 4995.00 / 1.18
  assert.equal(Number(p.gst_percent), 18);
  assert.equal(p.seats, 5);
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

test('a refund gets one GST credit note, private to the company, and notes add up to the invoice exactly', async () => {
  const refund = (id, amount, payment_id = 'pay_A1') => {
    const raw = JSON.stringify({ event: 'refund.processed', payload: { refund: { entity: { id, payment_id, amount, created_at: now() } }, payment: { entity: { id: payment_id } } } });
    return call('/api/webhooks/razorpay', { raw, method: 'POST', headers: { 'x-razorpay-signature': crypto.createHmac('sha256', 'whsec_test').update(raw).digest('hex'), 'x-razorpay-event-id': `evt_${++evtN}`, 'content-type': 'application/json' } });
  };
  assert.equal((await refund('rfnd_x', 100, 'pay_not_ours')).body.result, 'ignored (unknown payment)');
  assert.equal((await refund('rfnd_1', 100001)).body.result, 'refund.processed');
  await refund('rfnd_1', 100001); // sent again
  await refund('rfnd_2', 499500 - 100001);
  const t = await login(A), notes = (await call('/api/billing', { token: t })).body.creditNotes;
  assert.deepEqual(notes.map((n) => [n.number, n.amountPaise]).reverse(), [[`CCN/${financialYear()}/000001`, 100001], [`CCN/${financialYear()}/000002`, 399499]]);
  const [[sum]] = await platform.query("SELECT SUM(c.base_paise) AS b, SUM(c.gst_paise) AS g, MAX(p.base_paise) AS pb, MAX(p.gst_paise) AS pg FROM credit_notes c JOIN payments p ON p.id = c.payment_id WHERE p.razorpay_payment_id = 'pay_A1'");
  assert.deepEqual([Number(sum.b), Number(sum.g)], [Number(sum.pb), Number(sum.pg)]);
  const html = await call(`/api/billing/credit-notes/${notes[0].id}`, { token: t });
  assert.match(html.body, /Credit note/); assert.match(html.body, new RegExp(`Against tax invoice CIP/${financialYear()}/000001`));
  assert.equal((await call(`/api/billing/credit-notes/${notes[0].id}`, { token: await login(B) })).status, 404);
});

test('plan changes: more applies now (Growth + Payslips), less at cycle end, below active users refused, UPI explained', async () => {
  const t = await login(A);
  assert.equal((await call('/api/my/payslips', { token: t })).body.code, 'ADDON_REQUIRED', 'Starter without the add-on has no payslips');
  assert.equal((await call('/api/invoices', { token: t })).body.code, 'ADDON_REQUIRED', 'nor Billing');
  rzCalls.length = 0;
  const up = await call('/api/billing/plan', { token: t, json: { tier: 'growth', users: 12, addons: ['payslips'] } });
  assert.equal(up.status, 200);
  assert.equal(up.body.effective, 'now');
  const unit = Math.round((49900 + 9900) * 1.18);
  assert.equal(up.body.amountPaise, 12 * unit);
  assert.equal(up.body.plan, 'DOSE Growth, 12 users + Payslips, monthly');
  assert.deepEqual(rzCalls.at(-1).json, { plan_id: `plan_auto_${unit}`, quantity: 12, schedule_change_at: 'now' });
  let s = await orgSub(A.company);
  assert.deepEqual([s.tier, s.plan_addons, s.seats, s.unit_paise], ['growth', 'payslips', 12, 12 * unit]);
  assert.notEqual((await call('/api/my/payslips', { token: t })).status, 403, 'the Payslips add-on is on');
  assert.equal((await call('/api/rcpa', { token: t })).status, 200, 'Growth features are on');
  assert.equal((await call('/api/invoices', { token: t })).status, 403, 'Billing was not bought');

  rzCalls.length = 0;
  const down = await call('/api/billing/plan', { token: t, json: { tier: 'starter', users: 6 } });
  assert.equal(down.body.effective, 'next billing date');
  assert.deepEqual(rzCalls.at(-1).json, { plan_id: 'plan_auto_35282', quantity: 6, schedule_change_at: 'cycle_end' });
  s = await orgSub(A.company);
  assert.equal(s.tier, 'growth', 'still Growth until the cycle ends');
  assert.deepEqual((await call('/api/billing', { token: t })).body.pendingChange, { tier: 'starter', users: 6, addons: [], amountPaise: 6 * 35282 });
  // Razorpay reports the new plan and quantity at the cycle end: the smaller plan applies, Growth features and Payslips go off.
  await webhook('subscription.charged', subEntity('sub_test_1', { plan_id: 'plan_auto_35282', quantity: 6 }), { id: 'pay_down', amount: 6 * 35282, created_at: now() });
  s = await orgSub(A.company);
  assert.deepEqual([s.tier, s.plan_addons, s.seats, s.unit_paise, s.pending_change], ['starter', null, 6, 6 * 35282, null]);
  const [[pd]] = await platform.query("SELECT description FROM payments WHERE razorpay_payment_id = 'pay_down'");
  assert.equal(pd.description, 'DOSE Starter, 6 users, monthly');
  assert.equal((await call('/api/my/payslips', { token: t })).body.code, 'ADDON_REQUIRED');
  assert.equal((await call('/api/rcpa', { token: t })).body.code, 'ADDON_REQUIRED');

  await platform.query("UPDATE subscriptions SET seats = 30 WHERE org_id = ?", [s.org_id]);
  for (let i = 0; i < 7; i++) await call('/api/users', { token: t, json: { username: `rep${i}`, password: 'long-enough-pw-3', fullName: `Rep ${i}`, role: 'L1' } });
  await platform.query("UPDATE subscriptions SET seats = 6 WHERE org_id = ?", [s.org_id]);
  const few = await call('/api/billing/plan', { token: t, json: { tier: 'starter', users: 8 } });
  assert.equal(few.status, 400); assert.match(few.body.error, /9 active users/);
  rzFailUpdate = 'Subscriptions authorised via UPI cannot be updated';
  const upi = await call('/api/billing/plan', { token: t, json: { tier: 'starter', users: 10 } });
  rzFailUpdate = null;
  assert.equal(upi.status, 409);
  assert.match(upi.body.error, /UPI|eMandate/);
  assert.equal((await orgSub(A.company)).seats, 6);
});

test('Starter locks every Growth feature in the API; core field work stays', async () => {
  const t = await login(A);
  assert.equal((await orgSub(A.company)).tier, 'starter');
  const month = new Date().toISOString().slice(0, 7);
  for (const path of ['/api/compliance', '/api/tracking/live', '/api/targets', '/api/secondary-sales', '/api/my/payslips', '/api/rcpa', '/api/campaigns',
    '/api/reports/team-summary', '/api/ai/status', `/api/hr/compliance?month=${month}`, '/api/products/import/template', '/api/invoices']) {
    const r = await call(path, { token: t });
    assert.equal(r.status, 403, path);
    assert.equal(r.body.code, 'ADDON_REQUIRED', path);
  }
  assert.match((await call('/api/rcpa', { token: t })).body.error, /Growth plan/);
  assert.match((await call('/api/invoices', { token: t })).body.error, /add-on/);
  for (const path of ['/api/visits', '/api/attendance', '/api/expenses', '/api/leaves', '/api/products', '/api/doctors']) assert.equal((await call(path, { token: t })).status, 200, path);
});

test('the trial includes every feature, and the add-ons are offered', async () => {
  const tb = await login(B);
  assert.deepEqual((await call('/api/auth/me', { token: tb })).body.addons, ['billing', 'insights', 'payslips']);
  assert.deepEqual((await call('/api/billing', { token: tb })).body.addons.map((a) => a.code), ['billing', 'payslips']);
});

test('the user limit follows the plan seats', async () => {
  const t = await login(A);
  const r = await call('/api/users', { token: t, json: { username: 'third', password: 'long-enough-pw-4', fullName: 'Third', role: 'L1' } });
  assert.equal(r.status, 402, 'the plan has 6 users');
  assert.match(r.body.error, /Add users to your plan/);
  assert.match(r.body.error, /admins included/, 'the admin takes a seat too');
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
  const r = await call('/api/billing/subscribe', { token: tb, json: { tier: 'growth', users: 10 } });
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
  assert.equal((await call('/api/billing/subscribe', { token: t, json: { tier: 'starter', users: 5 } })).status, 503);
  assert.equal((await call('/api/billing', { token: t })).body.enabled, false);
  config.RAZORPAY_KEY_ID = saved;
});
