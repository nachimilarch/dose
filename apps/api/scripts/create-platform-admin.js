// Creates the operator (superadmin) login for the /platform console, or resets its password or two-factor.
//   npm run create-platform-admin -- you@example.com              create, or set a new password
//   npm run create-platform-admin -- you@example.com --reset-2fa  also clear two-factor so it is set up again at next sign-in
// The password comes from the PLATFORM_ADMIN_PASSWORD environment variable, or a hidden prompt. Press Enter at the prompt
// to have a strong one generated and shown once in this terminal. Nothing is passed on the command line or written to a file.
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import readline from 'node:readline';
import { Writable } from 'node:stream';
import { platform } from '../src/db/platform.js';

const args = process.argv.slice(2);
const email = (args.find((a) => !a.startsWith('--')) || '').trim().toLowerCase();
const reset2fa = args.includes('--reset-2fa');

function hidden(label) {
  if (!process.stdin.isTTY) throw new Error('Run this in a terminal, or set PLATFORM_ADMIN_PASSWORD.');
  const rl = readline.createInterface({ input: process.stdin, output: new Writable({ write: (_c, _e, done) => done() }), terminal: true });
  rl.on('SIGINT', () => { process.stdout.write('\nCancelled.\n'); process.exit(130); });
  return new Promise((resolve) => { process.stdout.write(label); rl.question('', (a) => { process.stdout.write('\n'); rl.close(); resolve(a); }); });
}

try {
  if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error('Usage: npm run create-platform-admin -- <email> [--reset-2fa]');
  let pw = process.env.PLATFORM_ADMIN_PASSWORD, generated = false;
  if (!pw) {
    pw = await hidden('Password (min 12 characters; press Enter to generate one): ');
    if (!pw) { pw = crypto.randomBytes(18).toString('base64url'); generated = true; }
    else if ((await hidden('Type it again: ')) !== pw) throw new Error('The two passwords do not match.');
  }
  if (pw.length < 12 || pw.length > 128) throw new Error('Password must be 12 to 128 characters.');
  const hash = await bcrypt.hash(pw, 12);
  const now = Math.floor(Date.now() / 1000);
  const [[existing]] = await platform.query('SELECT id FROM platform_admins WHERE email = ?', [email]);
  if (existing) {
    await platform.query(`UPDATE platform_admins SET password_hash = ?, password_changed_at = ?, disabled_at = NULL${reset2fa ? ', totp_secret_enc = NULL, totp_enabled_at = NULL, totp_last_step = NULL' : ''} WHERE id = ?`, [hash, now, existing.id]);
  } else {
    await platform.query('INSERT INTO platform_admins (email, password_hash, password_changed_at) VALUES (?, ?, ?)', [email, hash, now]);
  }
  await platform.query('INSERT INTO platform_audit (admin_email, action, detail) VALUES (?, ?, ?)', [email, existing ? 'operator.password_set' : 'operator.created', `from the server command line${reset2fa ? '; two-factor reset' : ''}`]);
  console.log(`${existing ? 'Updated' : 'Created'} operator ${email}.${reset2fa ? ' Two-factor was cleared.' : ''}`);
  if (generated) console.log(`Generated password (shown once, store it in your password manager):\n\n    ${pw}\n`);
  console.log('Sign in at /platform. The first sign-in asks you to set up an authenticator app.');
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await platform.end();
}
