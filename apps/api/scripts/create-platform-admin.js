// Creates (or resets the password of) an operator login for the /platform console.
//   node scripts/create-platform-admin.js you@example.com
// The password is read from the PLATFORM_ADMIN_PASSWORD environment variable, or prompted for.
import bcrypt from 'bcryptjs';
import readline from 'node:readline/promises';
import { platform } from '../src/db/platform.js';

const email = (process.argv[2] || '').trim().toLowerCase();
if (!/^\S+@\S+\.\S+$/.test(email)) { console.error('Usage: node scripts/create-platform-admin.js <email>'); process.exit(2); }
let pw = process.env.PLATFORM_ADMIN_PASSWORD;
if (!pw) { const rl = readline.createInterface({ input: process.stdin, output: process.stdout }); pw = await rl.question('Password (min 12 characters): '); rl.close(); }
if (!pw || pw.length < 12) { console.error('Password must be at least 12 characters.'); process.exit(2); }
await platform.query('INSERT INTO platform_admins (email, password_hash) VALUES (?, ?) ON DUPLICATE KEY UPDATE password_hash = VALUES(password_hash)', [email, await bcrypt.hash(pw, 12)]);
console.log(`Operator ${email} saved. Sign in at /platform`);
await platform.end();
