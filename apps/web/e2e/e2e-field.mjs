// Browser test for the field screens: a rep plans and reports a doctor call (Cipher2.0 flow), logs work; their manager approves and sets a target.
// Needs the API running with the built web app (see README.md in this folder).
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
const base = process.env.BASE_URL || 'http://localhost:8100';
const out = process.env.SHOT_DIR || '/tmp';
const PW = 'password-12345';
const api = async (path, { token, method = 'POST', json } = {}) => {
  const res = await fetch(`${base}/api${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) }, body: json && JSON.stringify(json) });
  const body = await res.json().catch(() => null);
  assert.ok(res.ok, `${path} -> ${res.status} ${JSON.stringify(body)}`);
  return body;
};

// ---- seed through the API ----
const code = `fieldco-${Date.now().toString(36)}`;
await api('/signup', { json: { companyName: 'Field Co', companyCode: code, adminName: 'Admin', adminUsername: 'fadmin', adminEmail: 'a@field.test', password: PW } });
const admin = (await api('/auth/login', { json: { company: code, username: 'fadmin', password: PW } })).token;
const mgrId = (await api('/users', { token: admin, json: { username: 'mgr', password: PW, fullName: 'Meera Manager', role: 'L2' } })).id;
const repId = (await api('/users', { token: admin, json: { username: 'rep', password: PW, fullName: 'Ravi Rep', role: 'L1', managerIds: [mgrId] } })).id;
await api('/products', { token: admin, json: { name: 'Cardio Plus', code: 'CP1', price: 120 } });
await api('/doctors', { token: admin, json: { name: 'Dr Rao', area: 'Indiranagar', assignTo: [repId] } });

const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || undefined, args: ['--no-sandbox'] });
const errors = [];
const CLINIC = { latitude: 12.9719, longitude: 77.6412, accuracy: 8 };
async function session(username, viewport = { width: 1280, height: 800 }) {
  const page = await (await browser.newContext({ viewport, geolocation: CLINIC, permissions: ['geolocation'] })).newPage();
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => m.type() === 'error' && !/geolocation|Geolocation/.test(m.text()) && errors.push('console: ' + m.text()));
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

// ---- the rep ----
const rep = await session('rep');
assert.equal(await rep.getByRole('link', { name: 'Team' }).count(), 0, 'reps do not see Team');
// Plan -> (first visit pins the clinic) -> detail -> location check -> report
await rep.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'My day' }).click();
await rep.getByText(/No doctors planned for today/).waitFor();
await rep.getByRole('tab', { name: 'All my doctors' }).click();
await rep.getByLabel('Plan Dr Rao').check();
await rep.getByRole('button', { name: /Add 1 to today/ }).click();
await rep.getByRole('row', { name: /Dr Rao/ }).getByText('Pending').waitFor();
await rep.getByRole('row', { name: /Dr Rao/ }).getByRole('button', { name: /Start call/ }).click();
await rep.getByRole('button', { name: /Set clinic location/ }).click();
await rep.getByText(/GPS accurate to about/).waitFor();
await rep.getByRole('button', { name: /Save as clinic location/ }).click();
await rep.locator('.distance.in').waitFor();
await rep.getByLabel('Notes (optional)').fill('Agreed to trial Cardio Plus');
await rep.getByRole('button', { name: 'Submit report' }).click();
await rep.getByText(/Dr Rao reported/).waitFor();
await rep.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Call reports' }).click();
await rep.getByRole('cell', { name: /Dr Rao/ }).waitFor();
await rep.getByText('Agreed to trial Cardio Plus').waitFor();
console.log('rep plans, pins the clinic and reports a call OK');

await rep.getByRole('link', { name: 'Attendance' }).click();
await rep.getByText('You have not clocked in yet.').waitFor();
await rep.getByRole('button', { name: 'Clock in' }).click();
await rep.getByLabel('Doctor Calls').check(); // Cipher2.0's work-type dialog
await rep.getByRole('dialog').getByRole('button', { name: 'Clock in' }).click();
await rep.getByText('Clocked in').first().waitFor();
await rep.getByRole('button', { name: 'Clock out' }).click();
await rep.getByText(/Clocked out at/).waitFor();
console.log('rep clocks in and out OK');

await rep.getByRole('link', { name: 'Expenses & leave' }).click();
await rep.getByRole('button', { name: 'New expense' }).click();
await rep.getByLabel('Amount (₹)').fill('450.50');
await rep.getByLabel('Note').fill('Cab to clinic');
await rep.getByRole('button', { name: 'Submit' }).click();
await rep.getByText('Expense submitted').waitFor();
await rep.getByRole('cell', { name: '₹450.50' }).waitFor();
assert.equal(await rep.getByRole('button', { name: 'Approve' }).count(), 0, 'rep cannot approve');
await rep.getByRole('tab', { name: 'Leave' }).click();
await rep.getByRole('button', { name: 'Request leave' }).first().click();
await rep.getByLabel('Reason').fill('Family function');
await rep.getByRole('button', { name: 'Request leave' }).last().click();
await rep.getByText(/Leave requested for 1 day/).waitFor();
console.log('rep submits expense and leave OK');

// ---- the manager ----
const mgr = await session('mgr');
await mgr.getByRole('link', { name: 'Call reports' }).click();
await mgr.getByRole('cell', { name: 'Ravi Rep' }).waitFor();
await mgr.getByRole('link', { name: 'Expenses & leave' }).click();
await mgr.getByRole('cell', { name: '₹450.50' }).waitFor();
await mgr.screenshot({ path: `${out}/f1-approvals.png` });
await mgr.getByRole('button', { name: 'Approve' }).click();
await mgr.getByText('Nothing is waiting for a decision.').waitFor();
await mgr.getByRole('tab', { name: 'Leave' }).click();
await mgr.getByRole('button', { name: 'Reject' }).click();
await mgr.getByText('Nothing is waiting for a decision.').waitFor();
console.log('manager approves expense, rejects leave OK');

await mgr.getByRole('link', { name: 'Targets' }).click();
await mgr.getByRole('button', { name: 'Set a target' }).click();
await mgr.locator('.modal select').first().selectOption({ label: 'Ravi Rep' });
await mgr.getByLabel('Product').selectOption({ label: 'Cardio Plus' });
await mgr.getByLabel('Target quantity').fill('200');
await mgr.getByLabel('Target value (₹)').fill('24000');
await mgr.getByLabel('Achieved quantity').fill('50');
await mgr.getByRole('button', { name: 'Save target' }).click();
await mgr.getByText('Target saved').waitFor();
await mgr.getByText('25%').waitFor();
await mgr.screenshot({ path: `${out}/f2-targets.png` });
console.log('manager sets target, progress shows OK');

// ---- the rep sees the outcome; mobile layout holds ----
const mobile = await session('rep', { width: 390, height: 800 });
await mobile.getByRole('button', { name: 'More' }).click();
await mobile.getByRole('dialog', { name: 'All sections' }).getByRole('link', { name: 'Targets' }).click();
await mobile.getByText('25%').waitFor();
await mobile.getByRole('button', { name: 'More' }).click();
await mobile.getByRole('dialog', { name: 'All sections' }).getByRole('link', { name: 'Expenses & leave', exact: true }).click();
await mobile.locator('.tag.approved').waitFor();
const overflow = await mobile.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
assert.equal(overflow, false, 'no horizontal page scroll on mobile');
await mobile.screenshot({ path: `${out}/f3-mobile.png` });
console.log('rep sees decisions; mobile layout OK');

await browser.close();
console.log(errors.length ? 'JS errors:\n' + errors.join('\n') : 'JS errors: none');
process.exit(errors.length ? 1 : 0);
