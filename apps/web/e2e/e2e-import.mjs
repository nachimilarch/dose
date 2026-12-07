// Browser test: bulk uploads (team, products, doctors, chemists, targets) and the holidays screen.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const base = process.env.BASE_URL || 'http://localhost:8100';
const out = process.env.SHOT_DIR || '/tmp';
const dir = new URL('./fixtures', import.meta.url).pathname;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'imp-'));
const file = (name, text) => { const p = path.join(tmp, name); fs.writeFileSync(p, text); return p; };
const PW = 'password-12345';
const code = `imp-${Date.now().toString(36)}`;

assert.equal((await fetch(`${base}/api/signup`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ companyName: 'Import Co', companyCode: code, adminName: 'Ida Admin', adminUsername: 'ida', adminEmail: 'ida@imp.test', password: PW }) })).status, 201);

const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || undefined, args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => m.type() === 'error' && errors.push('console: ' + m.text()));
await page.goto(base + '/login');
await page.getByLabel('Company code').fill(code);
await page.getByLabel('Username').fill('ida');
await page.getByLabel('Password').fill(PW);
await page.getByRole('button', { name: 'Sign in' }).click();
await page.locator('main.main').waitFor();

const nav = (name) => page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name, exact: true }).click();
async function upload(filePath, { check, importLabel }) {
  await page.getByRole('button', { name: 'Import from file' }).first().click();
  await page.locator('.modal input[type=file]').setInputFiles(filePath);
  await page.getByRole('button', { name: 'Check file' }).click();
  await page.getByText('ready to import').waitFor();
  if (check) await check();
  await page.getByRole('button', { name: importLabel }).click();
  await page.getByText('imported', { exact: true }).waitFor();
}
const closeModal = async () => { await page.getByRole('button', { name: 'Done' }).click(); await page.locator('.modal').waitFor({ state: 'detached' }); };

// 1. Team
await nav('Team');
await upload(file('team.csv', 'username,full_name,role,designation,email,manager\nmeera,Meera Nair,L2,Area Manager,meera@imp.test,\nravi,Ravi Kumar,L1,,ravi@imp.test,meera\nsita,Sita Rao,L1,,,meera\ntom,Tom Lee,boss,,,\n'), {
  check: async () => { await page.getByText(/must be admin, L3, L2 or L1/).waitFor(); await page.screenshot({ path: `${out}/i1-team-preview.png` }); },
  importLabel: 'Import 3 team members',
});
await page.getByRole('heading', { name: 'Save these temporary passwords now' }).waitFor();
const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download passwords (.csv)' }).click()]);
const creds = fs.readFileSync(await dl.path(), 'utf8');
assert.match(creds, /^username,temporary_password\n/); assert.match(creds, /meera,\S{12}/); assert.match(creds, /sita,\S{12}/); assert.match(creds, /ravi,\S{12}/); assert.equal(creds.trim().split('\n').length, 4, 'header plus the three new people');
await page.screenshot({ path: `${out}/i2-team-done.png` });
await closeModal();
await page.getByRole('cell', { name: 'Ravi Kumar' }).waitFor();
console.log('team import OK');

// 2. Products (the shared dialog replaced the old one)
await nav('Products');
await upload(`${dir}/products.csv`, { importLabel: /^Import \d+ products?$/ });
await closeModal();
console.log('products import OK');

// 3. Doctors
await nav('Doctors');
await page.getByText('No doctors yet').waitFor();
await upload(file('doctors.csv', 'code,name,category,speciality,area,phone,birthday,assigned_to\nD1,Dr Anil Rao,A,Cardiologist,Indiranagar,9876543210,12-04-1975,ravi\n,Dr Bina Shah,B,Gynaecologist,Koramangala,,1980-02-20,ravi;sita\n,Dr Chand Roy,C,,Jayanagar,,,ghost\n'), {
  check: async () => { await page.getByText(/no active user "ghost"/).waitFor(); },
  importLabel: 'Import 2 doctors',
});
await closeModal();
await page.getByRole('cell', { name: 'Dr Anil Rao', exact: true }).waitFor();
await page.getByLabel('Search doctors').fill('gyn');
await page.getByRole('cell', { name: 'Dr Bina Shah', exact: true }).waitFor();
assert.equal(await page.getByRole('cell', { name: 'Dr Anil Rao', exact: true }).count(), 0, 'search filters the list');
await page.getByLabel('Search doctors').fill('');
await page.getByRole('button', { name: 'Add doctor' }).click();
await page.locator('.modal').getByLabel('Name').fill('Dr Esha Dutt');
await page.locator('.modal').getByLabel('Area').fill('HSR');
await page.getByRole('button', { name: 'Add doctor' }).last().click();
await page.getByText('Doctor added').waitFor();
await page.getByRole('cell', { name: 'Dr Esha Dutt', exact: true }).waitFor();
await page.screenshot({ path: `${out}/i3-doctors.png` });
console.log('doctors import + add OK');

// 4. Chemists
await nav('Chemists');
await upload(file('chemists.csv', 'code,name,address,phone,gst_number,type,assigned_to\nC1,Sri Medicals,5 Church St,9876500000,29ABCDE1234F1Z5,Retailer,ravi\nC2,City Pharma,9 Park Rd,,,Stockist,\n'), { importLabel: 'Import 2 chemists' });
await closeModal();
await page.getByRole('cell', { name: 'Sri Medicals' }).waitFor();
console.log('chemists import OK');

// 5. Targets
await nav('Targets');
const month = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }).slice(0, 7);
const firstProduct = fs.readFileSync(`${dir}/products.csv`, 'utf8').split('\n')[1].split(',')[0];
await upload(file('targets.csv', `username,product_code,month,target_qty,target_value,achieved_qty\nravi,${firstProduct},${month},200,24000,50\nghost,${firstProduct},${month},1,1,\n`), {
  check: async () => { await page.getByText(/no active user "ghost"/).waitFor(); },
  importLabel: 'Import 1 target',
});
await closeModal();
await page.getByText('25%').waitFor();
console.log('targets import OK');

// 6. Holidays
await nav('Holidays');
await page.getByText('No holidays yet').waitFor();
await page.getByLabel('Date').fill('2026-11-08');
await page.getByLabel('Holiday name').fill('Diwali');
await page.getByRole('button', { name: 'Add holiday' }).click();
await page.getByRole('cell', { name: 'Diwali', exact: true }).waitFor();
await page.getByText('2026', { exact: true }).waitFor();
await page.screenshot({ path: `${out}/i4-holidays.png` });
await page.getByRole('button', { name: 'Remove Diwali' }).click();
await page.getByText('No holidays yet').waitFor();
console.log('holidays OK');

// 7. a rep sees only their own doctors, cannot import; mobile layout holds
const rep = await (await browser.newContext({ viewport: { width: 390, height: 800 } })).newPage();
await rep.goto(base + '/login');
const g = creds.match(/sita,(\S+)/)[1];
await rep.getByLabel('Company code').fill(code); await rep.getByLabel('Username').fill('sita'); await rep.getByLabel('Password').fill(g);
await rep.getByRole('button', { name: 'Sign in' }).click();
await rep.locator('main.main').waitFor();
await rep.getByRole('button', { name: 'More' }).click();
await rep.getByRole('dialog', { name: 'All sections' }).getByRole('link', { name: 'Doctors', exact: true }).click();
await rep.getByRole('cell', { name: 'Dr Bina Shah', exact: true }).waitFor();
assert.equal(await rep.getByRole('cell', { name: 'Dr Anil Rao', exact: true }).count(), 0, 'sita only has Dr Bina Shah');
assert.equal(await rep.getByRole('button', { name: 'Import from file' }).count(), 0, 'reps cannot import');
assert.equal(await rep.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1), false, 'no horizontal page scroll on mobile');
await rep.screenshot({ path: `${out}/i5-rep-mobile.png` });
console.log('rep view + mobile OK');

await browser.close();
console.log(errors.length ? 'JS errors:\n' + errors.join('\n') : 'JS errors: none');
process.exit(errors.length ? 1 : 0);
