import { Router } from 'express';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { platform } from '../db/platform.js';
import { getTenant } from '../db/tenants.js';
import { requireAuth, signToken } from '../middleware/auth.js';
import { issueToken, consumeToken } from '../auth/tokens.js';
import { sendMail } from '../mail/mailer.js';
import { passwordProblem } from '../lib/passwordPolicy.js';
import { appLink, verifyEmailMail, resetPasswordMail, passwordChangedMail } from '../mail/templates.js';

const router = Router();
const limiter = (max, windowMs = 15 * 60 * 1000) =>
  rateLimit({ windowMs, limit: max, standardHeaders: true, legacyHeaders: false, skip: () => process.env.NODE_ENV === 'test' });

const HOUR = 3600_000;
const password = z.string().min(10, 'Password must be at least 10 characters').max(128);
const nowSec = () => Math.floor(Date.now() / 1000);

/** Emails a verification link to a user's address on file. Used at signup and by "resend". */
export async function sendVerification({ orgId, orgName, username, fullName, email }) {
  const raw = await issueToken({ orgId, username, purpose: 'verify_email', email, ttlMs: 24 * HOUR });
  const slug = (await platform.query('SELECT slug FROM organizations WHERE id = ?', [orgId]))[0][0].slug;
  return sendMail({ to: email, ...verifyEmailMail({ name: fullName, company: orgName, url: appLink('/verify', { token: raw, company: slug }) }) });
}

// ---- forgot password: always answers the same way, so it cannot be used to find out who has an account ----
router.post('/auth/forgot', limiter(8), async (req, res) => {
  const p = z.object({ company: z.string().trim().toLowerCase().min(1), identifier: z.string().trim().toLowerCase().min(1).max(190) }).safeParse(req.body);
  if (!p.success) return res.status(400).json({ error: 'Enter your company code and your username or email' });
  res.json({ message: 'If that account has an email address on file, a reset link is on its way.' });

  try {
    const [[org]] = await platform.query("SELECT id, slug, name FROM organizations WHERE slug = ? AND status = 'active'", [p.data.company]);
    if (!org) return;
    const [dirs] = await platform.query(
      'SELECT username, email FROM user_directory WHERE org_id = ? AND email IS NOT NULL AND (username = ? OR email = ?) LIMIT 5',
      [org.id, p.data.identifier, p.data.identifier]
    );
    const tenant = dirs.length ? await getTenant(org.id) : null;
    if (!tenant) return;
    for (const d of dirs) {
      const [[u]] = await tenant.db.query("SELECT full_name FROM users WHERE username = ? AND status = 'active'", [d.username]);
      if (!u) continue;
      const raw = await issueToken({ orgId: org.id, username: d.username, purpose: 'reset_password', email: d.email, ttlMs: HOUR });
      await sendMail({ to: d.email, ...resetPasswordMail({ name: u.full_name, company: org.name, username: d.username, url: appLink('/reset', { token: raw, company: org.slug }) }) });
    }
  } catch (e) {
    console.error('[forgot] failed:', e.message);
  }
});

router.post('/auth/reset', limiter(15), async (req, res) => {
  const p = z.object({ token: z.string().min(20).max(100), password }).safeParse(req.body);
  if (!p.success) return res.status(400).json({ error: p.error.issues[0].message });
  // Checked before the token is used up, so a weak choice does not cost the person their link.
  const weakFirst = passwordProblem(p.data.password);
  if (weakFirst) return res.status(400).json({ error: weakFirst });
  const t = await consumeToken(p.data.token, 'reset_password');
  if (!t) return res.status(400).json({ error: 'This reset link is invalid or has expired. Request a new one.' });
  const tenant = await getTenant(t.org_id);
  if (!tenant) return res.status(400).json({ error: 'This company account is not available.' });

  const hash = await bcrypt.hash(p.data.password, 11);
  const [r] = await tenant.db.query('UPDATE users SET password_hash = ?, password_changed_at = ? WHERE username = ?', [hash, nowSec(), t.username]);
  if (!r.affectedRows) return res.status(400).json({ error: 'This account no longer exists.' });
  // Opening the link proves the address works.
  await platform.query('UPDATE user_directory SET email_verified_at = COALESCE(email_verified_at, NOW()) WHERE org_id = ? AND username = ? AND email = ?', [t.org_id, t.username, t.email]);
  const [[u]] = await tenant.db.query('SELECT full_name FROM users WHERE username = ?', [t.username]);
  if (t.email) sendMail({ to: t.email, ...passwordChangedMail({ name: u.full_name, company: tenant.org.name }) });
  res.json({ message: 'Password updated. You can sign in now.' });
});

router.post('/auth/verify-email', limiter(30), async (req, res) => {
  const p = z.object({ token: z.string().min(20).max(100) }).safeParse(req.body);
  if (!p.success) return res.status(400).json({ error: 'Missing verification token' });
  const t = await consumeToken(p.data.token, 'verify_email');
  if (!t) return res.status(400).json({ error: 'This verification link is invalid or has expired. Sign in and request a new one.' });
  const [r] = await platform.query('UPDATE user_directory SET email_verified_at = NOW() WHERE org_id = ? AND username = ? AND email = ?', [t.org_id, t.username, t.email]);
  if (!r.affectedRows) return res.status(400).json({ error: 'That email address is no longer on the account.' });
  res.json({ message: 'Email verified. Thank you.' });
});

router.post('/auth/resend-verification', requireAuth, limiter(5, HOUR), async (req, res) => {
  const [[d]] = await platform.query('SELECT email, email_verified_at FROM user_directory WHERE org_id = ? AND username = ?', [req.org.id, req.user.username]);
  if (!d?.email) return res.status(400).json({ error: 'There is no email address on your account.' });
  if (d.email_verified_at) return res.json({ message: 'Your email is already verified.' });
  await sendVerification({ orgId: req.org.id, orgName: req.org.name, username: req.user.username, fullName: req.user.full_name, email: d.email });
  res.json({ message: `Verification email sent to ${d.email}.` });
});

// Signed-in change. Other devices are signed out; this one gets a fresh token.
router.post('/auth/change-password', requireAuth, limiter(10), async (req, res) => {
  const p = z.object({ current: z.string().min(1).max(128), password }).safeParse(req.body);
  if (!p.success) return res.status(400).json({ error: p.error.issues[0].message });
  const [[row]] = await req.db.query('SELECT password_hash FROM users WHERE id = ?', [req.user.id]);
  if (!(await bcrypt.compare(p.data.current, row.password_hash))) return res.status(400).json({ error: 'Your current password is not correct.' });
  if (p.data.current === p.data.password) return res.status(400).json({ error: 'Choose a password different from the current one.' });
  const weak = passwordProblem(p.data.password, { username: req.user.username, company: req.org.slug });
  if (weak) return res.status(400).json({ error: weak });
  await req.db.query('UPDATE users SET password_hash = ?, password_changed_at = ? WHERE id = ?', [await bcrypt.hash(p.data.password, 11), nowSec(), req.user.id]);
  const [[d]] = await platform.query('SELECT email FROM user_directory WHERE org_id = ? AND username = ?', [req.org.id, req.user.username]);
  if (d?.email) sendMail({ to: d.email, ...passwordChangedMail({ name: req.user.full_name, company: req.org.name }) });
  res.json({ message: 'Password changed.', token: signToken(req.user, req.org.id) });
});

export default router;
