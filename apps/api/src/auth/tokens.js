import crypto from 'node:crypto';
import { platform } from '../db/platform.js';

const hash = (raw) => crypto.createHash('sha256').update(raw).digest('hex');

/** Creates a one-time token for (org, username). Any earlier unused token of the same purpose is cancelled. Returns the raw token (only ever emailed). */
export async function issueToken({ orgId, username, purpose, email = null, ttlMs }) {
  const raw = crypto.randomBytes(32).toString('base64url');
  await platform.query('UPDATE auth_tokens SET used_at = NOW() WHERE org_id = ? AND username = ? AND purpose = ? AND used_at IS NULL', [orgId, username, purpose]);
  await platform.query(
    'INSERT INTO auth_tokens (org_id, username, purpose, email, token_hash, expires_at) VALUES (?,?,?,?,?, DATE_ADD(NOW(), INTERVAL ? SECOND))',
    [orgId, username, purpose, email, hash(raw), Math.round(ttlMs / 1000)]
  );
  return raw;
}

/** Atomically uses a token. Returns its row, or null when it is unknown, expired, already used or for another purpose. */
export async function consumeToken(raw, purpose) {
  if (typeof raw !== 'string' || raw.length < 20 || raw.length > 100) return null;
  const h = hash(raw);
  const [r] = await platform.query('UPDATE auth_tokens SET used_at = NOW() WHERE token_hash = ? AND purpose = ? AND used_at IS NULL AND expires_at > NOW()', [h, purpose]);
  if (!r.affectedRows) return null;
  const [[row]] = await platform.query('SELECT org_id, username, email FROM auth_tokens WHERE token_hash = ?', [h]);
  return row || null;
}
