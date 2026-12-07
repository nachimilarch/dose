// Browser test for the newer modules: planning, RCPA, campaigns, invoicing and payments, HR and payslips, notifications, reports.
// Needs the API running with the built web app (see README.md in this folder).
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
const base = process.env.BASE_URL || 'http://localhost:8100';
const out = process.env.SHOT_DIR || '/tmp';
const PW = 'password-12345';
const api = async (path, { token, method = 'POST', json, ok = true } = {}) => {
  const res = await fetch(`${base}/api${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) }, body: json && JSON.stringify(json) });
  const body = await res.json().catch(() => null);
  if (ok) assert.ok(res.ok, `${path} -> ${res.status} ${JSON.stringify(body)}`);
  return body;
};
const iso = (d) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const now = new Date(Date.now() + 5.5 * 3600e3);
const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
const MONTH = prev.toISOString().slice(0, 7);
const day = (n) => `${MONTH}-${String(n).padStart(2, '0')}`;

// ---- seed ----
const code = `modco-${Date.now().toString(36)}`;
await api('/signup', { json: { companyName: 'Mod Co', companyCode: code, adminName: 'Admin', adminUsername: 'madmin', adminEmail: 'a@mod.test', password: PW } });
const admin = (await api('/auth/login', { json: { company: code, username: 'madmin', password: PW } })).token;
const mgrId = (await api('/users', { token: admin, json: { username: 'mgr', password: PW, fullName: 'Meera Manager', role: 'L2' } })).id;
const repId = (await api('/users', { token: admin, json: { username: 'rep', password: PW, fullName: 'Ravi Rep', role: 'L1', managerIds: [mgrId] } })).id;
const login = async (u) => (await api('/auth/login', { json: { company: code, username: u, password: PW } })).token;
const mgr = await login('mgr'), rep = await login('rep');
const prodId = (await api('/products', { token: admin, json: { name: 'Cardio Plus', code: 'CP1', hsn_code: '30049099', gst_percent: 12, pts: 100, ptr: 110, mrp: 150 } })).id;
const docA = (await api('/doctors', { token: admin, json: { name: 'Dr Rao', area: 'Indiranagar', category: 'A', assignTo: [repId] } })).id;
const docFar = (await api('/doctors', { token: admin, json: { name: 'Dr Far', hq: 'Mysuru', exStation: true, assignTo: [repId] } })).id;
await api('/settings', { token: admin, method: 'PUT', json: { company_name: 'Mod Co', gst_number: '29ABCDE1234F1Z5', address: '1 MG Road, Bengaluru', invoice_prefix: 'MC' } });
const chem = (await api('/chemists', { token: admin, json: { name: 'Apollo Pharmacy', assignTo: [repId] } })).id;
await api('/rcpa/chemists', { token: rep, json: { doctorId: docA, name: 'City Chemist' } });
const today = iso(new Date());
await api('/plans', { token: rep, json: { date: today, doctorIds: [docA] } });
// Payslip inputs: four approved attendance days and ex-station visits last month.
for (const d of [3, 4, 5, 6]) await api('/attendance-queries', { token: rep, json: { workDate: day(d), reason: 'Forgot to clock in' } });
for (const q of await api('/attendance-queries', { token: mgr, method: 'GET' })) await api(`/attendance-queries/${q.id}/decision`, { token: mgr, method: 'PATCH', json: { status: 'Approved' } });
// Billing and Payslips are paid add-ons; this test covers both, so switch them on.
for (const c of ['billing', 'payslips']) await api('/billing/addons', { token: admin, json: { code: c, enabled: true } });
const AT = { lat: 12.31, lng: 76.65 }; // Dr Far's clinic pin, and where the rep reported from
await api(`/doctors/${docFar}/location`, { token: rep, method: 'PUT', json: AT });
await api('/visits', { token: rep, json: { ...AT, doctorId: docFar, visitDate: day(3), clientRef: 'e2e-visit-01' } });

const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || undefined, args: ['--no-sandbox'] });
const errors = [];
async function session(username, viewport = { width: 1360, height: 900 }) {
  const page = await (await browser.newContext({ viewport })).newPage();
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => m.type() === 'error' && !/geolocation|Geolocation/.test(m.text()) && errors.push('console: ' + m.text()));
  page.on('dialog', (d) => d.accept());
  await page.goto(base + '/login');
  await page.getByLabel('Company code').fill(code);
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill(PW);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.locator('main.main').waitFor();
  // Home may open Cipher2.0's reminder pop-ups (missed calls, RCPA due); close them like a user would.
  for (let i = 0; i < 2; i++) {
    const later = page.getByRole('dialog').getByRole('button', { name: /^(Later|Remind me later)$/ });
    if (!(await later.waitFor({ timeout: 1500 }).then(() => true, () => false))) break;
    await later.click();
  }
  return page;
}
const nav = (page, name) => page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name, exact: true }).click();

// ---- rep: planning, tour, RCPA ----
const r = await session('rep');
assert.equal(await r.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Invoices' }).count(), 0, 'reps do not see invoices');
assert.equal(await r.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'HR & payroll' }).count(), 0, 'reps do not see HR');
await nav(r, 'Planning');
await r.getByRole('button', { name: 'Plan doctors' }).click();
await r.getByRole('checkbox', { name: /Dr Rao/ }).check();
await r.getByRole('button', { name: /^Add 1 doctor/ }).click();
await r.getByText(/1 added/).waitFor();
await r.getByRole('cell', { name: 'Dr Rao', exact: true }).waitFor();
await r.getByRole('tab', { name: 'Tour plan' }).click();
const tomorrow = iso(new Date(Date.now() + 86400000));
if (tomorrow.slice(0, 7) === iso(new Date()).slice(0, 7)) {
  await r.getByLabel(`Area for ${tomorrow}`).fill('Whitefield');
  await r.getByRole('row').filter({ hasText: new Date(tomorrow + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }) }).getByRole('button', { name: 'Save' }).click();
  await r.getByText('Saved').first().waitFor();
}
console.log('rep plans calls and tour OK');

await nav(r, 'RCPA');
await r.getByLabel("Doctor (today's plan)").selectOption({ label: 'Dr Rao' });
await r.locator('select').nth(1).selectOption({ label: 'City Chemist' });
await r.getByLabel('Product').selectOption({ label: 'Cardio Plus' });
await r.getByLabel('Our prescriptions').fill('6');
await r.getByLabel('Competitor 1 brand').fill('RivalCard');
await r.getByLabel('Rx', { exact: true }).first().fill('4');
await r.getByRole('button', { name: 'Save RCPA entry' }).click();
await r.getByText('Saved. Market share 60%').waitFor();
await r.getByRole('tab', { name: 'Entries' }).click();
await r.getByRole('cell', { name: 'City Chemist' }).waitFor();
console.log('rep files RCPA OK');

await nav(r, 'Corrections');
await r.getByText(/leave days left in/).waitFor();
await nav(r, 'Secondary sales');
await r.getByLabel('Product').selectOption({ label: 'Cardio Plus' });
await r.getByLabel('Quantity').fill('10');
await r.getByLabel('Value (₹)').fill('1500');
await r.getByRole('button', { name: 'Add' }).click();
await r.getByText(/target progress is updated/).waitFor();
await nav(r, 'Assistant');
await r.getByText(/not switched on/).waitFor();
console.log('rep corrections, secondary sales, assistant OK');

// ---- admin: campaigns, parties, stock, invoice, payment ----
const a = await session('madmin');
await nav(a, 'Campaigns');
await a.getByRole('button', { name: 'New campaign' }).click();
await a.getByLabel('Name').fill('Cardio Push');
await a.getByRole('button', { name: 'Create campaign' }).click();
await a.getByText(/doctor calls to cover/).waitFor();
await a.getByRole('button', { name: 'Open' }).click();
await a.getByRole('checkbox', { name: 'Dr Rao covered' }).click();
await a.getByText(/1 of 2 covered/).waitFor();
console.log('admin runs a campaign OK');

await nav(a, 'Customers & vendors');
await a.getByRole('tab', { name: 'Vendors' }).click();
await a.getByRole('button', { name: 'New vendor' }).click();
await a.getByLabel('Name').fill('Sun Wholesale');
await a.getByRole('button', { name: 'Save' }).click();
await a.getByRole('cell', { name: /Sun Wholesale/ }).waitFor();
await a.getByRole('tab', { name: 'Customers' }).click();
await a.getByRole('button', { name: 'New customer' }).click();
await a.getByLabel('Name').fill('Health Stockists');
await a.getByLabel('GSTIN').fill('not-a-gstin');
await a.getByRole('button', { name: 'Save' }).click();
await a.getByText('That GSTIN does not look right').waitFor();
await a.getByLabel('GSTIN').fill('29AAACH1234F1Z9');
await a.getByLabel('Credit days').fill('15');
await a.getByRole('button', { name: 'Save' }).click();
await a.getByRole('cell', { name: /Health Stockists/ }).waitFor();
console.log('admin adds vendor and customer OK');

await nav(a, 'Stock');
await a.getByRole('tab', { name: 'Purchases' }).click();
await a.getByRole('button', { name: 'Record purchase' }).click();
await a.getByLabel('Vendor').selectOption({ label: 'Sun Wholesale' });
await a.getByLabel('Bill no.').fill('B-100');
await a.getByLabel('Product 1').selectOption({ label: 'Cardio Plus' });
await a.getByLabel('Batch 1').fill('BATCH1');
await a.getByLabel('Quantity 1').fill('200');
await a.getByLabel('Cost 1').fill('70');
await a.getByRole('button', { name: 'Add to stock' }).click();
await a.getByText('Purchase recorded and stock added').waitFor();
await a.getByRole('tab', { name: 'On hand' }).click();
await a.getByRole('cell', { name: 'BATCH1' }).waitFor();
await a.getByRole('cell', { name: '200' }).waitFor();
console.log('admin records a purchase OK');

await nav(a, 'Invoices');
await a.getByRole('button', { name: 'New invoice' }).click();
await a.getByLabel('Customer').selectOption({ label: 'Health Stockists' });
await a.getByLabel('Batch 1').selectOption({ index: 1 });
await a.getByLabel('Quantity 1').fill('50');
await a.getByRole('button', { name: 'Create' }).click();
await a.getByText(/Created MC/).waitFor();
await a.getByRole('cell', { name: /^MC20\d\d-\d\d\/1$/ }).waitFor();
await a.getByRole('button', { name: 'View / print' }).first().click();
const frame = a.frameLocator('iframe[title^="Invoice"]');
await frame.getByText('TAX INVOICE').waitFor();
await frame.getByText('Health Stockists').first().waitFor();
await a.screenshot({ path: `${out}/m1-invoice.png` });
await a.getByRole('button', { name: 'Close', exact: true }).last().click();
console.log('admin issues and views an invoice OK');

await nav(a, 'Payments');
await a.getByRole('button', { name: 'Record payment' }).click();
await a.getByLabel('Customer').selectOption({ label: 'Health Stockists' });
await a.getByLabel('Invoice').selectOption({ index: 1 });
await a.getByLabel('Amount (₹)').fill('1000');
await a.getByRole('button', { name: 'Save payment' }).click();
await a.getByText('Payment recorded').waitFor();
await a.getByRole('cell', { name: /Health Stockists/ }).first().waitFor();
await a.getByText('Total due').waitFor();
await a.getByRole('button', { name: 'Statement' }).click();
await a.getByText('Closing balance').waitFor();
await a.getByRole('button', { name: 'Close', exact: true }).last().click();
await nav(a, 'Sales reports');
await a.getByRole('button', { name: 'Download CSV' }).waitFor();
await a.getByLabel('Report').selectOption({ label: 'Monthly sales' });
await a.getByRole('cell', { name: /^20\d\d-\d\d$/ }).waitFor();
console.log('admin records payment and checks reports OK');

// ---- admin: HR ----
await nav(a, 'HR & payroll');
await a.getByRole('row', { name: /Ravi Rep/ }).getByRole('button', { name: 'Set up' }).click();
await a.getByLabel('Employee code').fill('E001');
await a.getByLabel('Basic').fill('31000');
await a.getByLabel('HRA').fill('5000');
await a.getByLabel('Daily allowance (₹ per day reported)').fill('100');
await a.getByRole('button', { name: 'Save' }).click();
await a.getByRole('cell', { name: '₹31,000.00' }).waitFor();
await a.getByRole('tab', { name: 'Ex-station' }).click();
await a.getByLabel('Headquarters / town').fill('Mysuru');
await a.getByLabel('Distance (km)').fill('50');
await a.getByLabel('₹ per km').fill('10');
await a.getByRole('button', { name: 'Save rate' }).click();
await a.getByRole('cell', { name: '₹1,000.00' }).waitFor();
await a.getByRole('tab', { name: 'Payslips' }).click();
await a.getByLabel('Month').first().fill(MONTH);
await a.getByLabel('Employee').selectOption({ label: 'Ravi Rep' });
await a.getByText(/4 of \d+ working days reported/).waitFor();
await a.getByRole('cell', { name: 'Ex-station allowance' }).waitFor();
await a.screenshot({ path: `${out}/m2-payslip-preview.png` });
await a.getByRole('button', { name: 'Issue payslip' }).click();
await a.getByText('Payslip issued').waitFor();
await a.getByRole('button', { name: 'View / print' }).click();
await a.frameLocator('iframe[title="Payslip"]').getByText('Net pay (INR)').waitFor();
await a.getByRole('button', { name: 'Close', exact: true }).last().click();
console.log('admin sets pay and issues a payslip OK');

await nav(a, 'Handover');
await a.getByLabel('Leaving / changing').selectOption({ label: 'Ravi Rep' });
await a.getByText(/Past visits, attendance/).waitFor();
console.log('admin sees handover preview OK');

await a.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /^Notifications/ }).click();
await a.getByLabel('Announcement title').fill('Quarter kick-off');
await a.getByLabel('Message').fill('Team call Monday 10am');
await a.getByRole('button', { name: 'Send', exact: true }).click();
await a.getByText(/Sent to \d+ people/).waitFor();

// ---- manager: reports, live map ----
const m = await session('mgr');
await nav(m, 'Reports');
await m.getByLabel('Report').selectOption({ label: 'Compliance' });
await m.getByRole('cell', { name: 'Ravi Rep person'.replace(' person', '') }).waitFor();
await nav(m, 'Live map');
await m.getByRole('heading', { name: 'Live team map' }).waitFor();
await nav(m, 'Corrections');
console.log('manager reports and map OK');

// ---- rep: gets the payslip and notifications ----
await nav(r, 'My payslips');
await r.getByRole('cell', { name: /Net pay|₹/ }).first().waitFor();
await r.getByRole('button', { name: 'View / print' }).click();
await r.frameLocator('iframe[title^="Payslip"]').getByText('Ravi Rep').first().waitFor();
await r.getByRole('button', { name: 'Close', exact: true }).last().click();
await r.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /^Notifications/ }).click();
await r.getByText('Quarter kick-off').waitFor();
await r.getByText(/Payslip for .* is ready/).waitFor();
await r.screenshot({ path: `${out}/m3-notifications.png` });
await r.getByRole('button', { name: 'Mark all as read' }).click();
await r.getByRole('button', { name: 'Mark all as read' }).waitFor({ state: 'detached' });
console.log('rep sees payslip and notifications OK');

// mobile viewport sanity on a dense screen
const mob = await session('madmin', { width: 390, height: 800 });
await mob.goto(base + '/invoices');
await mob.getByRole('heading', { name: 'Invoices' }).waitFor();
const overflow = await mob.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
assert.equal(overflow, false, 'no page-level horizontal scroll on mobile');

// One 400 is expected: the deliberately invalid GSTIN above.
const unexpected = errors.filter((e) => !/status of 400/.test(e));
assert.deepEqual(unexpected, [], 'no browser errors');
assert.ok(errors.length - unexpected.length <= 1, 'only the one expected 400');
await browser.close();
console.log('ALL MODULE E2E PASSED');
