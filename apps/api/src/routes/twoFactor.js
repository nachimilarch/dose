import { Router } from 'express';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { requireAuth, requireRole, signToken } from '../middleware/auth.js';
import { encrypt, decrypt } from '../crypto.js';
import { newSecret, verify, otpauthUri } from '../auth/totp.js';
import { newRecoveryCodes, spendCode, CLEAR_2FA } from '../auth/twoFactor.js';
import { audit } from '../lib/audit.js';

/** Two-step sign-in: each person turns it on for themselves; an admin can require it of every admin, or reset it for someone who lost their phone. */
const router = Router();
router.use('/auth/2fa', requireAuth);
const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false, skip: () => process.env.NODE_ENV === 'test',
  keyGenerator: (req) => `2fa:${req.org.id}:${req.user.id}`, message: { error: 'Too many attempts. Wait 15 minutes and try again.' } });
const nowSec = () => Math.floor(Date.now() / 1000);
const FIELDS = 'id, username, role, password_hash, totp_secret_enc, totp_enabled_at, totp_last_step, totp_recovery';
const me = async (req) => (await req.db.query(`SELECT ${FIELDS} FROM users WHERE id = ?`, [req.user.id]))[0][0];
const policyOn = async (db) => (await db.query("SELECT value FROM settings WHERE `key` = 'require_admin_2fa'"))[0][0]?.value === '1';
// Support staff work inside a customer's account: they must never set up or remove that person's second step.
const self = (req, res, next) => (req.impersonator ? res.status(403).json({ error: 'Only the person themselves can change two-step sign-in, not support staff.' }) : next());

router.get('/auth/2fa', async (req, res) => {
  const u = await me(req);
  const out = { enabled: !!u.totp_enabled_at, enabledAt: u.totp_enabled_at, recoveryLeft: u.totp_enabled_at ? JSON.parse(u.totp_recovery || '[]').length : 0, requiredForAdmins: await policyOn(req.db) };
  if (req.user.role === 'admin') {
    const [admins] = await req.db.query("SELECT id, full_name, (totp_enabled_at IS NOT NULL) AS on2 FROM users WHERE role = 'admin' AND status = 'active' ORDER BY full_name");
    out.admins = admins.map((a) => ({ id: a.id, name: a.full_name, enabled: !!a.on2 }));
  }
  res.json(out);
});

// Step 1: a new secret, kept aside until a code from the app proves it was added.
router.post('/auth/2fa/start', self, limiter, async (req, res) => {
  const p = z.object({ password: z.string().min(1).max(128) }).safeParse(req.body);
  if (!p.success) return res.status(400).json({ error: 'Enter your password' });
  const u = await me(req);
  if (u.totp_enabled_at) return res.status(409).json({ error: 'Two-step sign-in is already on' });
  if (!(await bcrypt.compare(p.data.password, u.password_hash))) return res.status(400).json({ error: 'Your password is not correct.' });
  const secret = newSecret();
  await req.db.query('UPDATE users SET totp_secret_enc = ?, totp_last_step = NULL WHERE id = ? AND totp_enabled_at IS NULL', [encrypt(secret), u.id]);
  res.json({ secret, otpauth: otpauthUri(secret, `${req.org.slug}/${u.username}`, 'DOSE') });
});

// Step 2: turns it on, signs out every other device and shows the recovery codes once.
router.post('/auth/2fa/confirm', self, limiter, async (req, res) => {
  const u = await me(req);
  if (u.totp_enabled_at) return res.status(409).json({ error: 'Two-step sign-in is already on' });
  if (!u.totp_secret_enc) return res.status(409).json({ error: 'Start the setup first' });
  const step = verify(decrypt(u.totp_secret_enc), req.body?.code);
  if (step == null) return res.status(400).json({ error: 'That code is not right. Check that the phone\'s time is set automatically, then try the current code.' });
  const { codes, stored } = newRecoveryCodes();
  const [r] = await req.db.query('UPDATE users SET totp_enabled_at = NOW(), totp_last_step = ?, totp_recovery = ?, password_changed_at = ? WHERE id = ? AND totp_enabled_at IS NULL', [step, stored, nowSec(), u.id]);
  if (!r.affectedRows) return res.status(409).json({ error: 'Two-step sign-in is already on' });
  audit(req, 'auth.2fa_on', 'user', u.id);
  res.json({ ok: true, recoveryCodes: codes, token: signToken(req.user, req.org.id) });
});

/** Password and a current code (or recovery code) together, before anything about the second step changes. */
async function proven(req, res) {
  const p = z.object({ password: z.string().min(1).max(128), code: z.string().min(6).max(20) }).safeParse(req.body);
  if (!p.success) { res.status(400).json({ error: 'Enter your password and a code' }); return null; }
  const u = await me(req);
  if (!u.totp_enabled_at) { res.status(409).json({ error: 'Two-step sign-in is not on' }); return null; }
  if (!(await bcrypt.compare(p.data.password, u.password_hash)) || !(await spendCode(req.db, u, p.data.code))) { res.status(400).json({ error: 'The password or the code is not right.' }); return null; }
  return u;
}

router.post('/auth/2fa/recovery', self, limiter, async (req, res) => {
  const u = await proven(req, res); if (!u) return;
  const { codes, stored } = newRecoveryCodes();
  await req.db.query('UPDATE users SET totp_recovery = ? WHERE id = ?', [stored, u.id]);
  audit(req, 'auth.2fa_new_codes', 'user', u.id);
  res.json({ recoveryCodes: codes });
});

router.post('/auth/2fa/disable', self, limiter, async (req, res) => {
  if (req.user.role === 'admin' && (await policyOn(req.db))) return res.status(409).json({ error: 'Your company requires two-step sign-in for admins. Turn that rule off first.' });
  const u = await proven(req, res); if (!u) return;
  await req.db.query(`UPDATE users SET ${CLEAR_2FA} WHERE id = ?`, [u.id]);
  audit(req, 'auth.2fa_off', 'user', u.id);
  res.json({ ok: true });
});

// Company rule: every admin must use it. Only an admin who already does can switch the rule on, so nobody locks themselves out.
router.put('/auth/2fa/policy', requireRole('admin'), self, async (req, res) => {
  const p = z.object({ requireForAdmins: z.boolean() }).safeParse(req.body);
  if (!p.success) return res.status(400).json({ error: 'Choose on or off' });
  if (!(await me(req)).totp_enabled_at) return res.status(409).json({ error: 'Turn on two-step sign-in for yourself first.' });
  await req.db.query("INSERT INTO settings (`key`, value) VALUES ('require_admin_2fa', ?) ON DUPLICATE KEY UPDATE value = VALUES(value)", [p.data.requireForAdmins ? '1' : '0']);
  audit(req, 'auth.2fa_policy', 'settings', null, { requireForAdmins: p.data.requireForAdmins });
  res.json({ ok: true });
});

// Someone lost their phone and their recovery codes. Another admin removes the second step; they are signed out and can set it up again.
router.post('/auth/2fa/reset/:id', requireRole('admin'), self, async (req, res) => {
  const id = Number(req.params.id);
  if (id === req.user.id) return res.status(400).json({ error: 'Use "Turn off" for your own account' });
  const mine = await me(req);
  if ((await policyOn(req.db)) && !mine.totp_enabled_at) return res.status(403).json({ code: 'TWO_FACTOR_SETUP', error: 'Set up two-step sign-in for yourself first.' });
  const [r] = await req.db.query(`UPDATE users SET ${CLEAR_2FA}, password_changed_at = ? WHERE id = ? AND totp_enabled_at IS NOT NULL`, [nowSec(), id]);
  if (!r.affectedRows) return res.status(404).json({ error: 'That person does not use two-step sign-in' });
  audit(req, 'auth.2fa_reset', 'user', id);
  res.json({ ok: true });
});

export default router;
