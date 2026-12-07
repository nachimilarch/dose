import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

const base = process.env.BASE_URL || 'http://localhost:8100';
const mock = process.env.MOCK_URL || 'http://127.0.0.1:18999';
const out = process.env.SHOT_DIR || '/tmp';
const whsec = process.env.RAZORPAY_WEBHOOK_SECRET || 'whsec_demo';
const post = (path, json, headers = {}) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(json) });
let n = 0;
const webhook = async (event, subId, payment) => {
  const now = Math.floor(Date.now() / 1000);
  const raw = JSON.stringify({ event, payload: { subscription: { entity: { id: subId, status: event.split('.')[1], quantity: 5, current_start: now, current_end: now + 30 * 86400 } }, ...(payment ? { payment: { entity: payment } } : {}) } });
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

await page.getByText('₹499 per user per month').first().waitFor(); // core only: add-ons start off
await page.getByText(/Free trial: 14 days left/).waitFor();
await page.getByLabel('Users (seats)').fill('5');
await page.getByText('₹2,495').waitFor();
await page.screenshot({ path: `${out}/b1-billing-trial.png` });
console.log('price + live total OK');

await page.getByRole('button', { name: 'Subscribe' }).click();
// checkout.js (Razorpay's payment window) cannot load in a sandbox, so we assert on the API call instead.
let created;
for (let i = 0; i < 30 && !created; i++) {
  created = (await (await fetch(mock + '/_calls')).json()).find((c) => c.url === '/v1/subscriptions');
  if (!created) await new Promise((r) => setTimeout(r, 500));
}
assert.ok(created, 'subscription request should reach Razorpay');
assert.equal(created.json.quantity, 5);
assert.ok(created.json.start_at, 'billing should start after the free trial');
console.log('subscribe creates a 5-seat Razorpay subscription starting after the trial OK');

await webhook('subscription.authenticated', 'sub_demo_1');
await page.reload();
await page.getByText(/Billing starts when your free trial ends/).waitFor();
await page.screenshot({ path: `${out}/b2-subscribed-trial.png` });

const now = Math.floor(Date.now() / 1000);
await webhook('subscription.charged', 'sub_demo_1', { id: 'pay_demo_1', amount: 249500, currency: 'INR', created_at: now });
await page.reload();
await page.getByText(/Active\. Next renewal/).waitFor();
await page.getByText(/^CIP\/\d\d-\d\d\/000001$/).waitFor();
await page.screenshot({ path: `${out}/b3-active-invoice.png` });
const [popup] = await Promise.all([page.waitForEvent('popup'), page.getByRole('button', { name: 'View invoice' }).click()]);
await popup.getByRole('heading', { name: 'Tax invoice' }).waitFor();
assert.ok((await popup.content()).includes('2,495.00'));
await popup.screenshot({ path: `${out}/b4-invoice.png` });
await popup.close();
console.log('active plan + GST invoice OK');

await page.getByLabel('Users (seats)').fill('7');
await page.getByRole('button', { name: 'Update seats' }).click();
await page.getByText('Now 7 seats').waitFor();
console.log('seat change OK');

// Add-on while subscribed: a Rs 598 plan is created and the subscription moves to it now.
page.on('dialog', (d) => d.accept());
assert.equal(await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Invoices' }).count(), 0, 'Billing add-on starts off');
await page.getByRole('switch', { name: 'Billing add-on' }).click();
await page.getByText('Billing switched on').waitFor();
await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Invoices' }).waitFor();
await page.getByText('₹598 per user per month').first().waitFor();
const calls = await (await fetch(mock + '/_calls')).json();
assert.ok(calls.some((c) => c.url === '/v1/plans' && c.json.item.amount === 59800), 'a Rs 598 plan was created');
assert.deepEqual(calls.filter((c) => c.method === 'PATCH').at(-1).json, { plan_id: 'plan_demo_59800', quantity: 7, schedule_change_at: 'now' });
await page.screenshot({ path: `${out}/b6-addon-on.png` });
console.log('add-on switched on, plan changed OK');

await webhook('subscription.halted', 'sub_demo_1');
await page.getByRole('link', { name: 'Products', exact: true }).click();
await page.getByText(/subscription is inactive/).waitFor();
await page.screenshot({ path: `${out}/b5-lapsed-banner.png` });
await page.getByRole('link', { name: 'Billing', exact: true }).click();
await page.getByText(/subscription has ended/i).waitFor();
console.log('lapsed banner + billing still reachable OK');
console.log('JS errors:', errors.length ? errors : 'none');
await browser.close();
