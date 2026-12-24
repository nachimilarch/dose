import crypto from 'node:crypto';
import { decrypt } from '../crypto.js';
import { verify } from './totp.js';

// Two-step sign-in for company users: an authenticator-app code, or one of ten single-use recovery codes.
const hash = (code) => crypto.createHash('sha256').update(code).digest('hex');
const clean = (code) => String(code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L

export function newRecoveryCodes(n = 10) {
  const one = () => Array.from({ length: 10 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');
  const codes = Array.from({ length: n }, one);
  return { codes: codes.map((c) => `${c.slice(0, 5)}-${c.slice(5)}`), stored: JSON.stringify(codes.map(hash)) };
}

/**
 * Checks a code and uses it up. Both kinds are claimed with a conditional update, so the same code cannot sign in twice,
 * even when two requests arrive together. `user` needs id, totp_secret_enc, totp_last_step, totp_recovery.
 * Returns 'app', 'recovery' or null.
 */
export async function spendCode(db, user, code) {
  const step = verify(decrypt(user.totp_secret_enc), code, { lastStep: user.totp_last_step == null ? null : Number(user.totp_last_step) });
  if (step != null) {
    const [r] = await db.query('UPDATE users SET totp_last_step = ? WHERE id = ? AND (totp_last_step IS NULL OR totp_last_step < ?)', [step, user.id, step]);
    return r.affectedRows ? 'app' : null;
  }
  const c = clean(code);
  if (c.length !== 10 || !user.totp_recovery) return null;
  const left = JSON.parse(user.totp_recovery);
  const h = hash(c);
  if (!left.includes(h)) return null;
  const [r] = await db.query('UPDATE users SET totp_recovery = ? WHERE id = ? AND totp_recovery = ?', [JSON.stringify(left.filter((x) => x !== h)), user.id, user.totp_recovery]);
  return r.affectedRows ? 'recovery' : null;
}

export const CLEAR_2FA = 'totp_secret_enc = NULL, totp_enabled_at = NULL, totp_last_step = NULL, totp_recovery = NULL';
