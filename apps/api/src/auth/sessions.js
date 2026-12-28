import crypto from 'node:crypto';
import { platform } from '../db/platform.js';

// Signing out ends the session on the server too, so a copied token is useless afterwards. Used by company and operator logins.
const hash = (token) => crypto.createHash('sha256').update(token).digest('hex');
const nowSec = () => Math.floor(Date.now() / 1000);

/** `exp` is the token's own expiry (unix seconds): after it the row is not needed any more. */
export async function revokeToken(token, exp) {
  await platform.query('INSERT IGNORE INTO revoked_sessions (token_hash, expires_at) VALUES (?, ?)', [hash(token), exp]);
  await platform.query('DELETE FROM revoked_sessions WHERE expires_at < ? LIMIT 1000', [nowSec()]);
}

export async function isRevoked(token) {
  const [rows] = await platform.query('SELECT 1 FROM revoked_sessions WHERE token_hash = ?', [hash(token)]);
  return rows.length > 0;
}
