// Browser test: operator console (sign in, find a company, back up, break, restore, suspend, enter as admin) and the company's own data download.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
const base = process.env.BASE_URL || 'http://localhost:8100';
const out = process.env.SHOT_DIR || '/tmp';
const OP_EMAIL = process.env.OP_EMAIL || 'ops@e2e.test', OP_PW = process.env.OP_PW || 'operator-password-1';
const PW = 'password-12345';
const code = `plat-${Date.now().toString(36)}`;
const api = async (path, { token, method = 'POST', json } = {}) => {
  const res = await fetch(`${base}/api${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) }, body: json && JSON.stringify(json) });
  const body = await res.json().catch(() => null); assert.ok(res.ok, `${path} -> ${res.status} ${JSON.stringify(body)}`); return body;
};
await api('/signup', { json: { companyName: 'Plat Test Co', companyCode: code, adminName: 'Pat', adminUsername: 'pat', adminEmail: 'pat@plat.test', password: PW } });
const admin = (await api('/auth/login', { json: { company: code, username: 'pat', password: PW } })).token;
await api('/products', { token: admin, json: { name: 'Keep Me', code: 'K1', price: 10 } });

const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || undefined, args: ['--no-sandbox'] });
const errors = [];
const ctx = await browser.newContext({ viewport: { width: 1280, height: 850 }, acceptDownloads: true });
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => m.type() === 'error' && !/401/.test(m.text()) && errors.push('console: ' + m.text()));

await page.goto(base + '/platform');
await page.getByLabel('Email').fill(OP_EMAIL);
await page.getByLabel('Password').fill('wrong-password-123');
await page.getByRole('button', { name: 'Sign in' }).click();
await page.getByText('Invalid email or password').waitFor();
await page.getByLabel('Password').fill(OP_PW);
await page.getByRole('button', { name: 'Sign in' }).click();
await page.getByRole('heading', { name: 'Companies' }).waitFor();
await page.getByLabel('Search companies').fill(code);
await page.getByRole('link', { name: 'Plat Test Co' }).click();
await page.getByRole('heading', { name: 'Plat Test Co' }).waitFor();
await page.screenshot({ path: `${out}/p1-company.png` });
console.log('operator signs in and finds the company OK');

await page.getByRole('button', { name: 'Back up now' }).click();
await page.getByText('Backup taken').waitFor();
await page.getByRole('cell', { name: 'manual' }).waitFor();
const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download' }).first().click()]);
assert.match(dl.suggestedFilename(), new RegExp(`^${code}-.*\\.tgz\\.enc$`));
console.log('backup taken and downloadable OK');

// damage the company, then restore
const prods = await api('/products', { token: admin, method: 'GET' });
await api(`/products/${prods[0].id}`, { token: admin, method: 'DELETE' });
assert.equal((await api('/products', { token: admin, method: 'GET' })).length, 0);
await page.getByRole('button', { name: 'Restore…' }).first().click();
const go = page.getByRole('button', { name: 'Restore this backup' });
assert.equal(await go.isDisabled(), true, 'restore is locked until the code is typed');
await page.getByLabel(/Type .* to confirm/).fill(code);
await go.click();
await page.getByText('Restored', { exact: true }).waitFor();
assert.equal((await api('/products', { token: admin, method: 'GET' })).map((p) => p.name)[0], 'Keep Me');
await page.screenshot({ path: `${out}/p2-restored.png` });
console.log('restore from the console brings the data back OK');

// suspend / reactivate
await page.getByRole('button', { name: 'Suspend', exact: true }).click();
await page.getByText('Company suspended').waitFor();
const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ company: code, username: 'pat', password: PW }) });
assert.equal(r.status, 401);
await page.getByRole('button', { name: 'Reactivate' }).click();
await page.getByText('Company reactivated').waitFor();
console.log('suspend locks sign-in, reactivate restores it OK');

// enter as admin: support banner shows
await page.getByRole('button', { name: 'Enter as admin' }).click();
await page.getByText(/Support access: you are signed in to Plat Test Co/).waitFor();
await page.locator('main.main').waitFor();
await page.screenshot({ path: `${out}/p3-support.png` });
// company's own data download from settings
await page.getByRole('link', { name: 'Company settings' }).click();
const [ex] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download all my data' }).click()]);
assert.match(ex.suggestedFilename(), /\.tgz$/);
console.log('support access banner and company data download OK');

// the audit log recorded it
await page.goto(base + '/platform/audit');
await page.getByRole('cell', { name: 'impersonate' }).first().waitFor();
await page.getByRole('cell', { name: 'restore', exact: true }).first().waitFor();
console.log('activity log OK');

await browser.close();
console.log(errors.length ? 'JS errors:\n' + errors.join('\n') : 'JS errors: none');
process.exit(errors.length ? 1 : 0);
