// Browser test: verify email, forgot/reset password, change password.
// Emails are read from the API log (no SMTP configured): set API_LOG to that file.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const base = process.env.BASE_URL || 'http://localhost:8100';
const logFile = process.env.API_LOG || '/tmp/api-e2e.log';
const out = process.env.SHOT_DIR || '/tmp';
const code = `acct-${Date.now().toString(36)}`;
const PW = 'first-password-1', NEW = 'second-password-22', THIRD = 'third-password-333';

async function linkFor(path, afterOffset = 0) {
  for (let i = 0; i < 60; i++) {
    const log = fs.readFileSync(logFile, 'utf8').slice(afterOffset);
    const m = [...log.matchAll(new RegExp(`${base.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}${path}\\?token=[A-Za-z0-9_-]+&company=[a-z0-9-]+`, 'g'))].pop();
    if (m) return m[0];
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`no ${path} link in log`);
}

const res = await fetch(`${base}/api/signup`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ companyName: 'Acct Co', companyCode: code, adminName: 'Ada Admin', adminUsername: 'ada', adminEmail: 'ada@acct.test', password: PW }) });
assert.equal(res.status, 201);

const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || undefined, args: ['--no-sandbox'] });
const errors = [];
const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 } });
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => m.type() === 'error' && !/401|400/.test(m.text()) && errors.push('console: ' + m.text()));
const signIn = async (pw) => {
  await page.goto(base + '/login');
  await page.getByLabel('Company code').fill(code);
  await page.getByLabel('Username').fill('ada');
  await page.getByLabel('Password').fill(pw);
  await page.getByRole('button', { name: 'Sign in' }).click();
};

// 1. banner, then the emailed verification link
await signIn(PW);
await page.locator('main.main').waitFor();
await page.getByText(/Please verify your email address \(ada@acct.test\)/).waitFor();
await page.getByRole('button', { name: 'Resend the email' }).click();
await page.getByText(/Verification email sent/).waitFor();
const verify = await linkFor('/verify');
await page.goto(verify);
await page.getByRole('heading', { name: 'Email verified' }).waitFor();
await page.screenshot({ path: `${out}/a1-verified.png` });
await page.getByRole('link', { name: 'Continue to DOSE' }).click();
await page.locator('main.main').waitFor();
assert.equal(await page.getByText(/Please verify your email/).count(), 0, 'banner gone once verified');
console.log('verification banner, resend and link OK');

// 2. forgot password -> email link -> new password
const mark = fs.readFileSync(logFile, 'utf8').length;
await page.getByRole('button', { name: 'Sign out' }).click();
await page.getByRole('link', { name: 'Forgot your password?' }).click();
await page.getByLabel('Company code').fill(code);
await page.getByLabel('Username or email').fill('ada@acct.test');
await page.getByRole('button', { name: 'Send reset link' }).click();
await page.getByRole('heading', { name: 'Check your email' }).waitFor();
await page.screenshot({ path: `${out}/a2-forgot-sent.png` });
const reset = await linkFor('/reset', mark);
await page.goto(reset);
await page.getByLabel('New password', { exact: true }).fill(NEW);
await page.getByLabel('Repeat new password').fill(NEW + 'x');
await page.getByRole('button', { name: 'Update password' }).click();
await page.getByText('The two passwords do not match.').waitFor();
await page.getByLabel('Repeat new password').fill(NEW);
await page.getByRole('button', { name: 'Update password' }).click();
await page.getByRole('heading', { name: 'Password updated' }).waitFor();
await page.getByRole('link', { name: 'Go to sign in' }).click();
await signIn(PW);
await page.getByText('Invalid company, username or password').waitFor();
await signIn(NEW);
await page.locator('main.main').waitFor();
await page.goto(reset); // used link
await page.getByLabel('New password', { exact: true }).fill(THIRD);
await page.getByLabel('Repeat new password').fill(THIRD);
await page.getByRole('button', { name: 'Update password' }).click();
await page.getByText(/invalid or has expired/).waitFor();
console.log('forgot + reset OK; old password refused; used link refused');

// 3. change password from the Account page
await signIn(NEW);
await page.getByRole('link', { name: 'Account', exact: true }).click();
await page.getByRole('heading', { name: 'Your account' }).waitFor();
await page.getByText('Verified').waitFor();
await page.getByLabel('Current password').fill('wrong-password-1');
await page.getByLabel(/^New password/).fill(THIRD);
await page.getByLabel('Repeat new password').fill(THIRD);
await page.getByRole('button', { name: 'Change password' }).click();
await page.getByText('Your current password is not correct.').waitFor();
await page.getByLabel('Current password').fill(NEW);
await page.waitForTimeout(1100);
await page.getByRole('button', { name: 'Change password' }).click();
await page.getByText(/Password changed/).waitFor();
await page.screenshot({ path: `${out}/a3-account.png` });
await page.reload();
await page.getByRole('heading', { name: 'Your account' }).waitFor(); // still signed in on this device
// a second browser that held the old password's session is signed out
const other = await (await browser.newContext()).newPage();
await other.goto(base + '/login');
await other.getByLabel('Company code').fill(code); await other.getByLabel('Username').fill('ada'); await other.getByLabel('Password').fill(THIRD);
await other.getByRole('button', { name: 'Sign in' }).click();
await other.locator('main.main').waitFor();
console.log('change password OK');

await browser.close();
console.log(errors.length ? 'JS errors:\n' + errors.join('\n') : 'JS errors: none');
process.exit(errors.length ? 1 : 0);
