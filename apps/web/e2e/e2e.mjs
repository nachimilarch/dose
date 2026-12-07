import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
const base = process.env.BASE_URL || 'http://localhost:8100';
const dir = new URL('./fixtures', import.meta.url).pathname;
const out = process.env.SHOT_DIR || '/tmp';
const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || undefined, args: ['--no-sandbox'] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => m.type() === 'error' && errors.push('console: ' + m.text()));
const shot = (n) => page.screenshot({ path: `${out}/${n}.png` });

// 1. Sign up
await page.goto(base + '/signup');
await page.getByLabel('Company name').fill('Aarogya Pharma');
await page.getByLabel('Your name').fill('Asha Rao');
await page.getByLabel('Username').fill('asha');
await page.getByLabel('Email').fill('asha@aarogya.test');
await page.getByLabel('Password').fill('a-very-long-password');
await shot('01-signup');
await page.getByRole('button', { name: 'Create workspace' }).click();
await page.getByRole('heading', { name: /Set up Aarogya Pharma/ }).waitFor();
console.log('signup + auto sign-in OK');
await shot('02-dashboard-new');

// 2. Settings: logo + colour
await page.getByRole('link', { name: 'Company settings' }).click();
await page.getByLabel('Tagline').fill('Care that reaches every chemist');
await page.locator('input[type=file]').first().setInputFiles(`${dir}/logo.png`);
await page.getByText('Logo updated').waitFor();
await page.locator('input[type=color]').first().fill('#c81e5a');
await page.getByRole('button', { name: 'Save changes' }).click();
await page.getByText('Settings saved').waitFor();
await shot('03-settings');
console.log('branding OK');

// 3. Products: import
await page.getByRole('link', { name: 'Products', exact: true }).click();
await page.getByRole('button', { name: 'Import from file' }).first().click();
await page.locator('.modal input[type=file]').setInputFiles(`${dir}/products.csv`);
await page.getByRole('button', { name: 'Check file' }).click();
await page.getByText('need fixing').waitFor();
await shot('04-import-preview');
await page.getByRole('button', { name: /Import 2 products/ }).click();
await page.getByText('2 added, 0 updated').waitFor();
await page.getByRole('button', { name: 'Done' }).click();
await page.getByText('Cetrizen 10mg').waitFor();
console.log('import OK');

// 4. Detailing
await page.getByRole('link', { name: 'Add images' }).first().click();
await page.locator('input[type=file]').setInputFiles([`${dir}/slide1.png`, `${dir}/slide2.png`]);
await page.getByText('2 images uploaded').waitFor();
await page.waitForFunction(() => [...document.querySelectorAll('.gallery img')].filter((i) => i.naturalWidth > 0).length === 2);
await shot('05-detailing');
console.log('detailing upload + authenticated image display OK');

// 5. Team
await page.getByRole('link', { name: 'Team' }).click();
await page.getByRole('button', { name: 'Add team member' }).click();
await page.getByLabel('Full name').fill('Ravi Kumar');
await page.getByLabel(/^Username/).fill('ravi');
await page.getByLabel('Temporary password').fill('ravi-temp-password');
await page.getByRole('button', { name: 'Add team member' }).last().click();
await page.getByText('Ravi Kumar added').waitFor();
await shot('06-team');
console.log('team OK');

// 6. Dashboard progress
await page.getByRole('link', { name: 'Home', exact: true }).click();
await page.getByRole('heading', { name: /Aarogya Pharma is ready|Set up Aarogya Pharma/ }).waitFor();
await shot('07-dashboard-progress');
console.log('heading:', await page.locator('h1').textContent());

// 7. Sign out; login screen re-themes by company code
await page.getByRole('button', { name: 'Sign out' }).click();
await page.getByLabel('Company code').fill('aarogya-pharma');
await page.getByText('Care that reaches every chemist').waitFor();
await page.waitForTimeout(500);
await shot('08-login-themed');
const stageColour = await page.locator('.stage').evaluate((e) => getComputedStyle(e).backgroundColor);
console.log('stage colour after typing company code:', stageColour);
await page.getByLabel('Username').fill('ravi');
await page.getByLabel('Password').fill('ravi-temp-password');
await page.getByRole('button', { name: 'Sign in' }).click();
await page.getByRole('link', { name: 'Products', exact: true }).waitFor();
assert.equal(await page.getByRole('link', { name: 'Company settings' }).count(), 0, 'executive must not see settings');
assert.equal(await page.getByRole('button', { name: 'Add product' }).count(), 0, 'executive must not see add product');
console.log('role-limited UI OK');

// 8. Mobile view
await page.setViewportSize({ width: 390, height: 800 });
await page.getByRole('button', { name: 'More' }).click();
await page.getByRole('dialog', { name: 'All sections' }).getByRole('link', { name: 'Products', exact: true }).click();
await shot('09-mobile-products');
const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
console.log('horizontal page overflow on mobile:', overflow);

console.log('JS errors:', errors.length ? errors : 'none');
await browser.close();
