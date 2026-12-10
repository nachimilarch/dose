import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

const base = process.env.BASE_URL || 'http://localhost:8100';
const mock = process.env.MOCK_URL || 'http://127.0.0.1:18999';
const out = process.env.SHOT_DIR || '/tmp';
const whsec = process.env.RAZORPAY_WEBHOOK_SECRET || 'whsec_demo';
const post = (path, json, headers = {}) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(json) });
let n = 0;
const webhook = async (event, subId, payment, over = {}) => {
  const now = Math.floor(Date.now() / 1000);
  const raw = JSON.stringify({ event, payload: { subscription: { entity: { id: subId, status: event.split('.')[1], quantity: 5, current_start: now, current_end: now + 30 * 86400, ...over } }, ...(payment ? { payment: { entity: payment } } : {}) } });
  const sig = crypto.createHmac('sha256', whsec).update(raw).digest('hex');
  const r = await fetch(base + '/api/webhooks/razorpay', { method: 'POST', headers: { 'x-razorpay-signature': sig, 'x-razorpay-event-id': `e2e_${Date.now()}_${++n}` }, body: raw });
  assert.equal(r.status, 200, `${event} -> ${r.status}`);
};

const slug = 'billing-demo';
await post('/api/signup', { companyName: 'Billing Demo', companyCode: slug, adminName: 'Bina Shah', adminUsername: 'bina', adminEmail: 'bina@demo.test', password: 'a-very-long-password' });

const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || undefined, args: ['--no-sandbox'] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(base + '/login');
await page.getByLabel('Company code').fill(slug);
await page.getByLabel('Username').fill('bina');
await page.getByLabel('Password').fill('a-very-long-password');
await page.getByRole('button', { name: 'Sign in' }).click();
await page.getByRole('link', { name: 'Billing', exact: true }).click();

// Per-user plans (2026-12-10): Starter Rs 299, Growth Rs 499, Enterprise Rs 799 per user + GST; add-ons Rs 99 per user.
page.on('dialog', (d) => d.accept());
await page.getByText(/Free trial: 30 days left/).waitFor();
await page.getByText('₹2,944.10').waitFor(); // Growth suggested: 5 users (its minimum; the admin is the only user) x Rs 588.82 (Rs 499 + 18% GST)
await page.getByText('Coming soon: Two-factor sign-in for admins').waitFor();
await page.waitForTimeout(1000); await page.screenshot({ path: `${out}/b1-billing-trial.png`, fullPage: true });
await page.getByRole('radio', { name: /^Starter/ }).click();
await page.getByLabel('Users').fill('5');
await page.getByText('₹1,764.10').waitFor(); // 5 x Rs 352.82
await page.getByLabel(/Payslips ·/).check();
await page.getByText('₹2,348.20').waitFor(); // 5 x (Rs 299 + Rs 99) + GST
await page.getByLabel('Users').fill('16');
await page.getByText('Starter is for up to 15 users. Choose Growth for more.').waitFor();
await page.getByLabel('Users').fill('5');
await page.getByRole('radio', { name: /^Annual/ }).click();
await page.getByText('₹23,954').waitFor(); // 5 x Rs 4,060 (Rs 398 x 12 less 15%, to the rupee) + GST
await page.getByRole('radio', { name: /^Monthly/ }).click();
await page.waitForTimeout(1000); await page.screenshot({ path: `${out}/b1b-starter-payslips.png`, fullPage: true });
console.log('price list + live total OK');

await page.getByRole('button', { name: 'Subscribe' }).click();
// checkout.js (Razorpay's payment window) cannot load in a sandbox, so we assert on the API call instead.
let created;
for (let i = 0; i < 30 && !created; i++) {
  created = (await (await fetch(mock + '/_calls')).json()).find((c) => c.url === '/v1/subscriptions');
  if (!created) await new Promise((r) => setTimeout(r, 500));
}
assert.ok(created, 'subscription request should reach Razorpay');
assert.equal(created.json.quantity, 5);
assert.equal(created.json.plan_id, 'plan_demo_46964', 'a per-user plan: Rs 398 + GST');
assert.ok(created.json.start_at, 'billing should start after the free trial');
console.log('subscribe creates a 5-user Razorpay subscription starting after the trial OK');

await webhook('subscription.authenticated', 'sub_demo_1', null, { plan_id: 'plan_demo_46964' });
await page.reload();
await page.getByText(/Billing starts when your free trial ends/).waitFor();
await page.screenshot({ path: `${out}/b2-subscribed-trial.png` });

const now = Math.floor(Date.now() / 1000);
await webhook('subscription.charged', 'sub_demo_1', { id: 'pay_demo_1', amount: 234820, currency: 'INR', created_at: now }, { plan_id: 'plan_demo_46964' });
await page.reload();
await page.getByText(/Active\. Next renewal/).waitFor();
await page.getByText(/^CIP\/\d\d-\d\d\/000001$/).waitFor();
await page.getByText('DOSE Starter, 5 users + Payslips, monthly').waitFor();
await page.screenshot({ path: `${out}/b3-active-invoice.png` });
const [popup] = await Promise.all([page.waitForEvent('popup'), page.getByRole('button', { name: 'View invoice' }).click()]);
await popup.getByRole('heading', { name: 'Tax invoice' }).waitFor();
assert.ok((await popup.content()).includes('2,348.20'));
await popup.close();
console.log('active plan + GST invoice OK');

// Starter: RCPA is locked; Payslips (bought) is open.
await page.goto(base + '/rcpa');
await page.getByRole('heading', { name: 'RCPA is part of the Growth plan' }).waitFor();
await page.waitForTimeout(1000); await page.screenshot({ path: `${out}/b4-rcpa-locked.png` });
await page.goto(base + '/billing');

await page.getByRole('radio', { name: /^Growth/ }).click();
await page.getByLabel('Users').fill('12');
await page.getByRole('button', { name: 'Change plan' }).click();
await page.getByText('Now on DOSE Growth, 12 users + Payslips, monthly').waitFor();
const calls = await (await fetch(mock + '/_calls')).json();
assert.deepEqual(calls.filter((c) => c.method === 'PATCH').at(-1).json, { plan_id: 'plan_demo_70564', quantity: 12, schedule_change_at: 'now' });
await page.goto(base + '/rcpa');
await page.getByRole('heading', { name: 'RCPA is part of the Growth plan' }).waitFor({ state: 'detached', timeout: 5000 });
await page.goto(base + '/billing');
await page.waitForTimeout(1000); await page.screenshot({ path: `${out}/b6-growth.png`, fullPage: true });
console.log('upgrade to Growth applies now, RCPA unlocked OK');

await webhook('subscription.halted', 'sub_demo_1');
await page.getByRole('link', { name: 'Products', exact: true }).click();
await page.getByText(/subscription is inactive/).waitFor();
await page.screenshot({ path: `${out}/b5-lapsed-banner.png` });
await page.getByRole('link', { name: 'Billing', exact: true }).click();
await page.getByText(/subscription has ended/i).waitFor();
console.log('lapsed banner + billing still reachable OK');
console.log('JS errors:', errors.length ? errors : 'none');
await browser.close();
