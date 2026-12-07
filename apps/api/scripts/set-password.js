// Sets a new password for one person. It is typed at a hidden prompt, never passed on the command line.
//   node scripts/set-password.js <company-code> <username>
import readline from 'node:readline';
import { Writable } from 'node:stream';
import bcrypt from 'bcryptjs';
import { platform } from '../src/db/platform.js';
import { getTenant, closeAllTenantPools } from '../src/db/tenants.js';

const [slug, username] = process.argv.slice(2).map((s) => s.trim().toLowerCase());

async function askTwice() {
  if (!process.stdin.isTTY) throw new Error('Run this in a terminal: the password has to be typed.');
  const silent = new Writable({ write: (_c, _e, done) => done() });
  const rl = readline.createInterface({ input: process.stdin, output: silent, terminal: true });
  rl.on('SIGINT', () => { process.stdout.write('\nCancelled.\n'); process.exit(130); });
  const ask = (label) => new Promise((resolve) => {
    rl.question('', (answer) => { process.stdout.write('\n'); resolve(answer); });
    process.stdout.write(label);
  });
  try {
    const first = await ask('New password (hidden): ');
    if (first.length < 10 || first.length > 128) throw new Error('Password must be 10 to 128 characters.');
    if (first !== first.trim()) throw new Error('Password must not start or end with a space.');
    if ((await ask('Type it again: ')) !== first) throw new Error('The two passwords do not match.');
    return first;
  } finally {
    rl.close();
  }
}

try {
  if (!slug || !username) throw new Error('Usage: node scripts/set-password.js <company-code> <username>');
  const [[org]] = await platform.query('SELECT id FROM organizations WHERE slug = ?', [slug]);
  const tenant = org ? await getTenant(org.id) : null;
  if (!tenant) throw new Error(`No active company with code "${slug}".`);
  const [[user]] = await tenant.db.query('SELECT id, full_name, role, status FROM users WHERE username = ?', [username]);
  if (!user) throw new Error(`No user "${username}" in ${slug}.`);
  if (user.status !== 'active') throw new Error(`${username} is ${user.status} and cannot sign in. Nothing changed.`);
  console.log(`Setting password for ${user.full_name} (${username}, ${user.role}) in ${slug}`);
  const hash = await bcrypt.hash(await askTwice(), 11);
  // password_changed_at signs out any session opened with the old password.
  await tenant.db.query('UPDATE users SET password_hash = ?, password_changed_at = ? WHERE id = ?', [hash, Math.floor(Date.now() / 1000), user.id]);
  console.log('Password changed.');
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await closeAllTenantPools();
  await platform.end();
}
