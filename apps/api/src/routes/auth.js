import { Router } from 'express';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { platform } from '../db/platform.js';
import { getTenant } from '../db/tenants.js';
import { provisionOrganization, slugify, ProvisionError } from '../provisioning/provision.js';
import { signToken, requireAuth } from '../middleware/auth.js';
import { orgAddonCodes } from '../billing/pricing.js';
import { orgInSetup } from '../middleware/auth.js';
import { config } from '../config.js';
import { sendVerification } from './account.js';
import { passwordProblem } from '../lib/passwordPolicy.js';
import { LEGAL_VERSIONS } from '../lib/legal.js';
import { spendCode } from '../auth/twoFactor.js';
import { revokeToken } from '../auth/sessions.js';
import jwt from 'jsonwebtoken';

const router = Router();

const limiter = (max, windowMs = 15 * 60 * 1000) =>
  rateLimit({ windowMs, limit: max, standardHeaders: true, legacyHeaders: false, skip: () => process.env.NODE_ENV === 'test' });

const signupSchema = z.object({
  companyName: z.string().trim().min(2).max(150),
  companyCode: z.string().trim().toLowerCase().optional(),
  adminName: z.string().trim().min(2).max(100),
  adminUsername: z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,50}$/, 'Username: 3-50 letters, digits, . _ -'),
  adminEmail: z.string().trim().toLowerCase().email().max(190),
  password: z.string().min(10, 'Password must be at least 10 characters').max(128),
  // The sign-up form sends true once the admin ticks "I agree to the Terms and Privacy Policy"; the accepted versions are recorded.
  acceptTerms: z.boolean().optional(),
});

// Public: a company registers itself. Phase 2 adds email verification before provisioning.
router.post('/signup', limiter(10, 60 * 60 * 1000), async (req, res) => {
  const body = signupSchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: body.error.issues[0].message });
  const d = body.data;
  const weak = passwordProblem(d.password, { username: d.adminUsername, company: d.companyCode || slugify(d.companyName) });
  if (weak) return res.status(400).json({ error: weak });
  try {
    const org = await provisionOrganization({
      name: d.companyName,
      slug: d.companyCode || slugify(d.companyName),
      adminName: d.adminName,
      adminUsername: d.adminUsername,
      adminEmail: d.adminEmail,
      adminPassword: d.password,
      setup: config.ONBOARDING_REQUIRED,
    });
    if (d.acceptTerms) {
      const docs = ['terms', 'privacy', 'dpa'].map((doc) => [org.id, d.adminUsername, doc, LEGAL_VERSIONS[doc], req.ip]);
      await platform.query('INSERT INTO legal_acceptances (org_id, username, document, version, ip) VALUES ?', [docs]);
    }
    // Not awaited on purpose: signup must not wait on (or fail because of) the mail server.
    sendVerification({ orgId: org.id, orgName: d.companyName, username: d.adminUsername, fullName: d.adminName, email: d.adminEmail }).catch((e) => console.error('[signup] verification mail:', e.message));
    res.status(201).json({ company: org, message: 'Company created. Check your email to verify your address, then sign in.' });
  } catch (e) {
    if (e instanceof ProvisionError) return res.status(e.status).json({ error: e.message });
    throw e;
  }
});

const loginSchema = z.object({
  company: z.string().trim().toLowerCase().min(1),
  username: z.string().trim().toLowerCase().min(1),
  password: z.string().min(1).max(128),
  code: z.string().trim().max(20).optional(), // authenticator or recovery code, asked for when two-step sign-in is on
});
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

// Per account as well as per address: 10 failed attempts on one username in 15 minutes pauses that account's sign-in,
// so a password cannot be guessed from many addresses. Successful sign-ins do not count.
const accountLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false, skipSuccessfulRequests: true,
  skip: () => process.env.NODE_ENV === 'test',
  keyGenerator: (req) => `acct:${String(req.body?.company || '').trim().toLowerCase()}:${String(req.body?.username || '').trim().toLowerCase()}`,
  message: { error: 'Too many failed sign-in attempts for this account. Wait 15 minutes or reset your password.' },
});

/** Sign-in log, kept in the company's audit log. Only for accounts that exist, so typing errors never store what was typed. */
const logSignIn = (db, userId, action, req, meta = {}) =>
  db.query('INSERT INTO audit_log (user_id, action, entity, entity_id, meta) VALUES (?,?,?,?,?)',
    [userId, action, 'user', String(userId), JSON.stringify({ ip: req.ip, device: String(req.headers['user-agent'] || '').slice(0, 200), ...meta })])
    .catch((e) => console.error('[audit]', e.message));

router.post('/auth/login', limiter(60), accountLimiter, async (req, res) => {
  const body = loginSchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: 'Company, username and password are required' });
  const { company, username, password, code } = body.data;

  const [[org]] = await platform.query("SELECT id FROM organizations WHERE slug = ? AND status = 'active'", [company]);
  const tenant = org ? await getTenant(org.id) : null;
  let user = null;
  if (tenant) {
    const [rows] = await tenant.db.query('SELECT id, username, full_name, role, status, password_hash, totp_secret_enc, totp_enabled_at, totp_last_step, totp_recovery FROM users WHERE username = ?', [username]);
    user = rows[0] || null;
  }
  // Always run bcrypt so response time doesn't reveal whether the company/user exists.
  const ok = await bcrypt.compare(password, user?.password_hash || DUMMY_HASH);
  if (!user || !ok || user.status !== 'active') {
    if (user) logSignIn(tenant.db, user.id, 'auth.login_failed', req, { reason: ok ? 'account not active' : 'wrong password' });
    return res.status(401).json({ error: 'Invalid company, username or password' });
  }
  let second = null;
  if (user.totp_enabled_at) {
    if (!code) return res.json({ totpRequired: true }); // password was right: the sign-in page now asks for the code
    second = await spendCode(tenant.db, user, code);
    if (!second) {
      logSignIn(tenant.db, user.id, 'auth.login_failed', req, { reason: 'wrong code' });
      return res.status(401).json({ error: 'That code is not right, or it was already used. Try the current one.' });
    }
  }
  logSignIn(tenant.db, user.id, 'auth.login', req, second ? { secondStep: second } : {});

  res.json({
    token: signToken(user, org.id),
    user: { id: user.id, username: user.username, fullName: user.full_name, role: user.role },
    company: { id: org.id, slug: company },
  });
});

// Ends this session on the server. Always answers the same, also for a token that is already dead.
router.post('/auth/logout', async (req, res) => {
  const token = (req.headers.authorization || '').replace(/^Bearer /, '');
  let p = null;
  try { p = jwt.verify(token, config.JWT_SECRET, { algorithms: ['HS256'] }); } catch { /* expired or not ours: nothing to end */ }
  if (p?.org) {
    await revokeToken(token, p.exp);
    const tenant = await getTenant(p.org);
    if (tenant) logSignIn(tenant.db, p.sub, 'auth.logout', req, p.imp ? { operator: p.imp } : {});
  }
  res.json({ ok: true });
});

router.get('/auth/me', requireAuth, async (req, res) => {
  const [[d]] = await platform.query('SELECT email, email_verified_at FROM user_directory WHERE org_id = ? AND username = ?', [req.org.id, req.user.username]);
  res.json({
    user: req.user,
    company: { id: req.org.id, slug: req.org.slug, name: req.org.name },
    email: d?.email ?? null,
    impersonating: req.impersonator ?? null,
    twoFactor: req.twoFactor, // { enabled, mustSetUp }
    emailVerified: d?.email ? !!d.email_verified_at : null, // null = no email on file
    addons: await orgAddonCodes(req.org.id), // paid add-ons switched on: 'billing', 'payslips'
    setupPending: await orgInSetup(req.org.id), // true until the admin finishes setup and the free trial starts
  });
});

// Public: lets the login screen show the company's logo and colours.
router.get('/public/branding/:slug', async (req, res) => {
  const [[org]] = await platform.query("SELECT id, slug, name FROM organizations WHERE slug = ? AND status = 'active'", [req.params.slug.toLowerCase()]);
  const tenant = org ? await getTenant(org.id) : null;
  if (!tenant) return res.status(404).json({ error: 'Company not found' });
  const [rows] = await tenant.db.query("SELECT `key`, value FROM settings WHERE `key` IN ('company_name','logo_path','primary_color','accent_color','tagline')");
  const s = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  res.json({
    name: s.company_name || org.name,
    tagline: s.tagline || null,
    primaryColor: s.primary_color || '#5B52A3',
    accentColor: s.accent_color || '#E81858',
    logoUrl: s.logo_path ? `/api/public/logo/${org.slug}` : null,
  });
});

export default router;
