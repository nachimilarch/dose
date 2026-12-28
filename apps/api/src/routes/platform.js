import { CLEAR_2FA } from '../auth/twoFactor.js';
import { Router } from 'express';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { config } from '../config.js';
import { platform } from '../db/platform.js';
import { invalidateTenant } from '../db/tenants.js';
import { clearSubscriptionCache } from '../middleware/auth.js';
import { clearAddonCache, clearPriceCache, listTiers, TIER_CODES, PAID_ADDONS, periodChargePaise, addonPrices, describePlan } from '../billing/pricing.js';
import { applyPlan } from '../billing/subscription.js';
import { createBackup, restoreBackup, backupDir } from '../backup/backup.js';
import { getTenant } from '../db/tenants.js';
import { encrypt, decrypt } from '../crypto.js';
import { verify, newSecret, otpauthUri } from '../auth/totp.js';
import crypto from 'node:crypto';
import { revokeToken, isRevoked } from '../auth/sessions.js';
import incidents from './incidents.js';

/** The operator console API (/api/platform/*). Separate login, separate token audience: a company token never works here and vice versa. */
const router = Router();
const limiter = (max, windowMs = 15 * 60 * 1000) =>
  rateLimit({ windowMs, limit: max, standardHeaders: true, legacyHeaders: false, skip: () => process.env.NODE_ENV === 'test' });
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);
const asyncH = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const REQUIRE_2FA = () => process.env.PLATFORM_REQUIRE_2FA !== 'false'; // two-factor is on unless explicitly switched off
const signAdmin = (a) => jwt.sign({ adm: a.id, email: a.email }, config.JWT_SECRET, { expiresIn: '8h', audience: 'platform', algorithm: 'HS256' });
// A short-lived token that can only set up two-factor (after a correct password, before the first code).
const signEnroll = (a) => jwt.sign({ adm: a.id, email: a.email }, config.JWT_SECRET, { expiresIn: '10m', audience: 'platform-enroll', algorithm: 'HS256' });
const bearer = (req) => { const h = req.headers.authorization || ''; return h.startsWith('Bearer ') ? h.slice(7) : null; };
const loadAdmin = async (id) => (await platform.query('SELECT id, email, password_hash, totp_secret_enc, totp_enabled_at, totp_last_step, disabled_at, password_changed_at FROM platform_admins WHERE id = ?', [id]))[0][0];

/** Every console request re-checks the operator: still there, not disabled, password not changed since, and two-factor on. */
async function requirePlatformAdmin(req, res, next) {
  const token = bearer(req);
  if (!token) return res.status(401).json({ error: 'Authentication required' });
  let p;
  try { p = jwt.verify(token, config.JWT_SECRET, { audience: 'platform', algorithms: ['HS256'] }); } catch { return res.status(401).json({ error: 'Invalid or expired session' }); }
  try {
    if (await isRevoked(token)) return res.status(401).json({ error: 'You signed out. Please sign in again.' });
    const a = await loadAdmin(p.adm);
    if (!a || a.disabled_at) return res.status(401).json({ error: 'This operator login is not active' });
    if (a.password_changed_at && p.iat < Number(a.password_changed_at)) return res.status(401).json({ error: 'Your password was changed. Please sign in again.' });
    if (REQUIRE_2FA() && !a.totp_enabled_at) return res.status(401).json({ error: 'Set up two-factor sign-in first' });
    req.admin = { id: a.id, email: a.email, twoFactor: !!a.totp_enabled_at };
    req.session = { token, exp: p.exp };
    next();
  } catch (e) { next(e); }
}

/** For the two-factor setup calls: either an enrolment token (right after the password) or a full console token. */
async function requireEnrollOrAdmin(req, res, next) {
  const token = bearer(req);
  if (!token) return res.status(401).json({ error: 'Authentication required' });
  let p;
  for (const audience of ['platform-enroll', 'platform']) {
    try { p = jwt.verify(token, config.JWT_SECRET, { audience, algorithms: ['HS256'] }); break; } catch { /* try the next */ }
  }
  if (!p || (await isRevoked(token))) return res.status(401).json({ error: 'Invalid or expired session' });
  const a = await loadAdmin(p.adm);
  if (!a || a.disabled_at) return res.status(401).json({ error: 'This operator login is not active' });
  if (a.password_changed_at && p.iat < Number(a.password_changed_at)) return res.status(401).json({ error: 'Please sign in again.' });
  req.adminRow = a; req.admin = { id: a.id, email: a.email };
  next();
}

const audit = (req, orgId, action, detail = null, targetUser = null) =>
  platform.query('INSERT INTO platform_audit (admin_id, admin_email, org_id, target_user, action, detail, ip) VALUES (?,?,?,?,?,?,?)', [req.admin?.id ?? null, req.admin?.email ?? null, orgId, targetUser, action, detail && String(detail).slice(0, 500), req.ip]);

router.post('/platform/login', limiter(10), asyncH(async (req, res) => {
  const b = z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1).max(128), code: z.string().max(12).optional() }).safeParse(req.body);
  if (!b.success) return res.status(400).json({ error: 'Email and password are required' });
  const [[row]] = await platform.query('SELECT id FROM platform_admins WHERE email = ?', [b.data.email]);
  const a = row && await loadAdmin(row.id);
  const ok = await bcrypt.compare(b.data.password, a?.password_hash || DUMMY_HASH);
  if (!a || !ok || a.disabled_at) {
    await audit({ ip: req.ip, admin: { email: b.data.email } }, null, 'login_failed', a?.disabled_at ? 'disabled login' : 'wrong email or password');
    return res.status(401).json({ error: 'Invalid email or password' });
  }
  if (a.totp_enabled_at) {
    if (!b.data.code) return res.status(401).json({ code: 'TOTP_REQUIRED', error: 'Enter the 6-digit code from your authenticator app' });
    const step = verify(decrypt(a.totp_secret_enc), b.data.code, { lastStep: a.totp_last_step == null ? null : Number(a.totp_last_step) });
    if (step == null) {
      await audit({ ip: req.ip, admin: a }, null, 'login_failed', 'wrong two-factor code');
      return res.status(401).json({ code: 'TOTP_REQUIRED', error: 'That code is not right. Codes change every 30 seconds.' });
    }
    await platform.query('UPDATE platform_admins SET totp_last_step = ?, last_login_at = NOW() WHERE id = ?', [step, a.id]);
  } else if (REQUIRE_2FA()) {
    await audit({ ip: req.ip, admin: a }, null, 'login_2fa_setup_started');
    return res.json({ enroll: true, enrollToken: signEnroll(a), admin: { id: a.id, email: a.email } });
  } else {
    await platform.query('UPDATE platform_admins SET last_login_at = NOW() WHERE id = ?', [a.id]);
  }
  await audit({ ...req, admin: a }, null, 'login');
  res.json({ token: signAdmin(a), admin: { id: a.id, email: a.email } });
}));

// Two-factor setup: start makes a new secret (not active yet); confirm checks a code from it, switches it on, and signs in.
router.post('/platform/2fa/start', limiter(10), asyncH(requireEnrollOrAdmin), asyncH(async (req, res) => {
  if (req.adminRow.totp_enabled_at) return res.status(409).json({ error: 'Two-factor sign-in is already on. Ask another operator or run the reset script to replace it.' });
  const secret = newSecret();
  await platform.query('UPDATE platform_admins SET totp_secret_enc = ? WHERE id = ?', [encrypt(secret), req.admin.id]);
  res.json({ secret, uri: otpauthUri(secret, req.admin.email) });
}));

router.post('/platform/2fa/confirm', limiter(10), asyncH(requireEnrollOrAdmin), asyncH(async (req, res) => {
  const a = req.adminRow;
  if (a.totp_enabled_at) return res.status(409).json({ error: 'Two-factor sign-in is already on' });
  if (!a.totp_secret_enc) return res.status(400).json({ error: 'Start two-factor setup first' });
  const step = verify(decrypt(a.totp_secret_enc), req.body?.code);
  if (step == null) return res.status(400).json({ error: 'That code is not right. Check the time on your phone and try the newest code.' });
  await platform.query('UPDATE platform_admins SET totp_enabled_at = NOW(), totp_last_step = ?, last_login_at = NOW() WHERE id = ?', [step, a.id]);
  await audit(req, null, '2fa_enabled');
  await audit(req, null, 'login');
  res.json({ token: signAdmin(a), admin: { id: a.id, email: a.email } });
}));

router.use('/platform', requirePlatformAdmin);

router.get('/platform/me', (req, res) => res.json({ admin: req.admin }));
router.post('/platform/logout', asyncH(async (req, res) => {
  await revokeToken(req.session.token, req.session.exp);
  await audit(req, null, 'logout');
  res.json({ ok: true });
}));
router.use('/platform/incidents', incidents);

router.get('/platform/overview', asyncH(async (req, res) => {
  const [byStatus] = await platform.query('SELECT status, COUNT(*) AS n FROM organizations GROUP BY status');
  const [[subs]] = await platform.query(
    `SELECT SUM(s.status='active') AS paying, SUM(s.status='trialing' AND s.trial_ends_at > NOW()) AS trialing,
            SUM(s.status IN ('past_due')) AS past_due,
            COALESCE(SUM(CASE WHEN s.status='active' THEN (CASE WHEN s.tier IS NOT NULL THEN COALESCE(s.unit_paise, 0) / (CASE WHEN s.billing_cycle = 'annual' THEN 12 ELSE 1 END) ELSE s.seats * COALESCE(s.unit_paise, p.price_per_user_paise) END) END), 0) AS mrr_paise
       FROM subscriptions s JOIN plans p ON p.id = s.plan_id JOIN organizations o ON o.id = s.org_id WHERE o.status = 'active'`
  );
  const [[exp]] = await platform.query("SELECT COUNT(*) AS n FROM subscriptions s JOIN organizations o ON o.id=s.org_id WHERE o.status='active' AND s.status='trialing' AND s.trial_ends_at BETWEEN NOW() AND DATE_ADD(NOW(), INTERVAL 7 DAY)");
  const [[bk]] = await platform.query("SELECT MAX(CASE WHEN status='ok' THEN created_at END) AS last_ok, SUM(status='failed' AND created_at > DATE_SUB(NOW(), INTERVAL 1 DAY)) AS failed_24h FROM backups");
  const [[unbacked]] = await platform.query("SELECT COUNT(*) AS n FROM organizations o WHERE o.status='active' AND NOT EXISTS (SELECT 1 FROM backups b WHERE b.org_id=o.id AND b.status='ok' AND b.created_at > DATE_SUB(NOW(), INTERVAL 2 DAY))");
  res.json({
    companies: Object.fromEntries(byStatus.map((r) => [r.status, Number(r.n)])),
    paying: Number(subs.paying || 0), trialing: Number(subs.trialing || 0), pastDue: Number(subs.past_due || 0),
    monthlyRecurringPaise: Number(subs.mrr_paise || 0), trialsEndingIn7Days: Number(exp.n),
    lastBackupAt: bk.last_ok, backupFailures24h: Number(bk.failed_24h || 0), companiesWithoutRecentBackup: Number(unbacked.n),
  });
}));

router.get('/platform/orgs', asyncH(async (req, res) => {
  const q = String(req.query.q || '').trim();
  const like = `%${q.replace(/[%_]/g, '\\$&')}%`;
  const [rows] = await platform.query(
    `SELECT o.id, o.slug, o.name, o.status, o.created_at, s.status AS sub_status, s.seats, s.trial_ends_at, s.current_period_end,
            (SELECT COUNT(*) FROM user_directory d WHERE d.org_id = o.id) AS users,
            (SELECT GROUP_CONCAT(a.addon_code ORDER BY a.addon_code) FROM org_addons a WHERE a.org_id = o.id) AS addons,
            (SELECT MAX(created_at) FROM backups b WHERE b.org_id = o.id AND b.status='ok') AS last_backup
       FROM organizations o LEFT JOIN subscriptions s ON s.org_id = o.id
      WHERE (? = '' OR o.slug LIKE ? OR o.name LIKE ?) ORDER BY o.created_at DESC LIMIT 500`,
    [q, like, like]
  );
  res.json(rows);
}));

async function orgOr404(req, res) {
  const id = Number(req.params.id);
  const [[o]] = await platform.query('SELECT id, slug, name, status, db_name, created_at FROM organizations WHERE id = ?', [id]);
  if (!o) { res.status(404).json({ error: 'Company not found' }); return null; }
  return o;
}

router.get('/platform/orgs/:id', asyncH(async (req, res) => {
  const o = await orgOr404(req, res); if (!o) return;
  const [[sub]] = await platform.query('SELECT s.status, s.tier, s.plan_addons, s.billing_cycle, s.seats, s.unit_paise, s.trial_ends_at, s.current_period_end, s.grace_ends_at, s.razorpay_subscription_id, p.name AS plan FROM subscriptions s JOIN plans p ON p.id=s.plan_id WHERE s.org_id = ?', [o.id]);
  const [users] = await platform.query('SELECT username, email, email_verified_at FROM user_directory WHERE org_id = ? ORDER BY username', [o.id]);
  const [backups] = await platform.query('SELECT id, kind, file_name, bytes, status, error, created_at FROM backups WHERE org_id = ? ORDER BY created_at DESC, id DESC LIMIT 30', [o.id]);
  const [log] = await platform.query('SELECT admin_email, action, detail, created_at FROM platform_audit WHERE org_id = ? ORDER BY id DESC LIMIT 30', [o.id]);
  const [payments] = await platform.query('SELECT invoice_number, amount_paise, seats, paid_at FROM payments WHERE org_id = ? ORDER BY id DESC LIMIT 10', [o.id]);
  const [addons] = await platform.query('SELECT a.code, a.name, (oa.org_id IS NOT NULL) AS enabled FROM addons a LEFT JOIN org_addons oa ON oa.addon_code = a.code AND oa.org_id = ? ORDER BY a.sort_order', [o.id]);
  res.json({ org: o, subscription: sub ?? null, users, backups, audit: log, payments, addons: addons.map((a) => ({ ...a, enabled: !!a.enabled })) });
}));

const lifecycle = (name, from, to) =>
  router.post(`/platform/orgs/:id/${name}`, asyncH(async (req, res) => {
    const o = await orgOr404(req, res); if (!o) return;
    if (!from.includes(o.status)) return res.status(409).json({ error: `A ${o.status} company cannot be ${name}d` });
    if (name === 'close') {
      const b = z.object({ confirm: z.literal(o.slug) }).safeParse(req.body);
      if (!b.success) return res.status(400).json({ error: 'Type the company code to confirm closing it' });
      await createBackup(o.id, { kind: 'pre_close', createdBy: req.admin.id }); // last copy of their data, kept 90 days
    }
    await platform.query('UPDATE organizations SET status = ? WHERE id = ?', [to, o.id]);
    invalidateTenant(o.id); clearSubscriptionCache();
    await audit(req, o.id, name, o.slug);
    res.json({ ok: true, status: to });
  }));
lifecycle('suspend', ['active'], 'suspended');
lifecycle('activate', ['suspended'], 'active');
lifecycle('close', ['active', 'suspended'], 'deleted');

// ---- add-ons: prices for everyone, and switching one on/off for a company (support, comp, manual billing) ----
router.get('/platform/addons', asyncH(async (req, res) => {
  const [rows] = await platform.query(
    `SELECT a.code, a.name, a.description, a.price_per_user_paise, a.per, a.is_active,
            (SELECT COUNT(*) FROM org_addons oa JOIN organizations o ON o.id = oa.org_id WHERE oa.addon_code = a.code AND o.status = 'active') AS companies
       FROM addons a ORDER BY a.sort_order`);
  res.json({ tiers: await listTiers(), annualDiscountPercent: config.ANNUAL_DISCOUNT_PERCENT, minBilledUsers: config.MIN_BILLED_USERS, trialDays: config.TRIAL_DAYS, priceIncludesGst: config.PRICE_INCLUDES_GST, addons: rows.map((r) => ({ ...r, is_active: !!r.is_active, companies: Number(r.companies) })) });
}));

router.put('/platform/addons/:code', asyncH(async (req, res) => {
  const b = z.object({ pricePaise: z.number().int().min(0).max(10_000_000), isActive: z.boolean().optional() }).safeParse(req.body);
  if (!b.success) return res.status(400).json({ error: 'Enter a price in paise' });
  const [r] = await platform.query('UPDATE addons SET price_per_user_paise = ?, is_active = COALESCE(?, is_active) WHERE code = ?', [b.data.pricePaise, b.data.isActive ?? null, req.params.code]);
  if (!r.affectedRows) return res.status(404).json({ error: 'No such add-on' });
  clearAddonCache(); clearPriceCache();
  await audit(req, null, 'addon.price', `${req.params.code} = ${b.data.pricePaise}`);
  res.json({ ok: true });
}));

router.post('/platform/orgs/:id/addons', asyncH(async (req, res) => {
  const o = await orgOr404(req, res); if (!o) return;
  const b = z.object({ code: z.string().min(1).max(30), enabled: z.boolean() }).safeParse(req.body);
  if (!b.success) return res.status(400).json({ error: 'Choose an add-on' });
  const [[a]] = await platform.query('SELECT code FROM addons WHERE code = ?', [b.data.code]);
  if (!a) return res.status(404).json({ error: 'No such add-on' });
  if (b.data.enabled) await platform.query('INSERT IGNORE INTO org_addons (org_id, addon_code) VALUES (?, ?)', [o.id, a.code]);
  else await platform.query('DELETE FROM org_addons WHERE org_id = ? AND addon_code = ?', [o.id, a.code]);
  clearAddonCache();
  await audit(req, o.id, b.data.enabled ? 'addon.on' : 'addon.off', `${a.code} (operator; Razorpay plan unchanged)`);
  res.json({ ok: true });
}));

// Set a company's plan by hand: Enterprise (annual contract, billed outside Razorpay) or a comp/manual Starter or Growth.
// The plan's size rules are not enforced here, so an operator can agree exceptions; the price shown is the list price.
router.post('/platform/orgs/:id/plan', asyncH(async (req, res) => {
  const o = await orgOr404(req, res); if (!o) return;
  const b = z.object({
    tier: z.enum(TIER_CODES), users: z.number().int().min(1).max(100000),
    addons: z.array(z.enum(PAID_ADDONS)).default([]), cycle: z.enum(['monthly', 'annual']).optional(), active: z.boolean().default(true),
  }).safeParse(req.body);
  if (!b.success) return res.status(400).json({ error: 'Choose a plan and the number of users' });
  const { tier, users, addons, active } = b.data;
  const cycle = b.data.cycle ?? (tier === 'enterprise' ? 'annual' : 'monthly');
  const amountPaise = periodChargePaise(tier, users, addons, cycle, await addonPrices());
  await applyPlan(o.id, { tier, users, addons, cycle, amountPaise });
  if (active) await platform.query("UPDATE subscriptions SET status = 'active', grace_ends_at = NULL WHERE org_id = ?", [o.id]);
  clearSubscriptionCache();
  await audit(req, o.id, 'plan.set', `${describePlan({ tier, users, addons, cycle })} (operator)`);
  res.json({ ok: true, amountPaise });
}));

router.post('/platform/orgs/:id/extend-trial', asyncH(async (req, res) => {
  const o = await orgOr404(req, res); if (!o) return;
  const b = z.object({ days: z.number().int().min(1).max(90) }).safeParse(req.body);
  if (!b.success) return res.status(400).json({ error: 'Choose between 1 and 90 days' });
  const [r] = await platform.query(
    "UPDATE subscriptions SET trial_ends_at = DATE_ADD(GREATEST(COALESCE(trial_ends_at, NOW()), NOW()), INTERVAL ? DAY), status = 'trialing' WHERE org_id = ? AND status IN ('trialing','expired')",
    [b.data.days, o.id]
  );
  if (!r.affectedRows) return res.status(409).json({ error: 'Only trial or expired accounts can be extended' });
  clearSubscriptionCache();
  await audit(req, o.id, 'extend_trial', `${b.data.days} days`);
  const [[s]] = await platform.query('SELECT trial_ends_at FROM subscriptions WHERE org_id = ?', [o.id]);
  res.json({ ok: true, trialEndsAt: s.trial_ends_at });
}));

router.post('/platform/orgs/:id/backup', asyncH(async (req, res) => {
  const o = await orgOr404(req, res); if (!o) return;
  if (o.status === 'deleted') return res.status(409).json({ error: 'This company is closed' });
  const r = await createBackup(o.id, { kind: 'manual', createdBy: req.admin.id });
  await audit(req, o.id, 'backup', path.basename(r.file));
  res.status(201).json({ id: r.id, bytes: r.bytes });
}));

router.get('/platform/orgs/:id/backups/:bid/download', asyncH(async (req, res) => {
  const o = await orgOr404(req, res); if (!o) return;
  const [[b]] = await platform.query("SELECT file_name FROM backups WHERE id = ? AND org_id = ? AND status = 'ok'", [Number(req.params.bid), o.id]);
  const file = b?.file_name && path.join(backupDir(), path.basename(b.file_name));
  if (!file || !fs.existsSync(file)) return res.status(404).json({ error: 'Backup file not found' });
  await audit(req, o.id, 'backup_download', b.file_name);
  res.download(file, b.file_name);
}));

router.post('/platform/orgs/:id/restore', asyncH(async (req, res) => {
  const o = await orgOr404(req, res); if (!o) return;
  const b = z.object({ backupId: z.number().int(), confirm: z.literal(o.slug) }).safeParse(req.body);
  if (!b.success) return res.status(400).json({ error: 'Choose a backup and type the company code to confirm' });
  const [[bk]] = await platform.query("SELECT file_name FROM backups WHERE id = ? AND org_id = ? AND status = 'ok'", [b.data.backupId, o.id]);
  if (!bk?.file_name) return res.status(404).json({ error: 'Backup not found' });
  try {
    const r = await restoreBackup(o.id, path.join(backupDir(), path.basename(bk.file_name)), { createdBy: req.admin.id });
    await audit(req, o.id, 'restore', `backup ${b.data.backupId}; safety copy ${r.safetyBackupId}`);
    res.json({ ok: true, safetyBackupId: r.safetyBackupId, backupTakenAt: r.manifest.createdAt });
  } catch (e) {
    await audit(req, o.id, 'restore_failed', e.message);
    res.status(500).json({ error: e.message });
  }
}));

// Enter a company's workspace for support: as a chosen active user, or its first active admin. The token lasts an hour, the company
// sees a banner, and every change made with it is written to this audit log (see requireAuth).
router.post('/platform/orgs/:id/impersonate', asyncH(async (req, res) => {
  const o = await orgOr404(req, res); if (!o) return;
  if (o.status !== 'active') return res.status(409).json({ error: 'Activate the company first' });
  const t = await getTenant(o.id);
  const userId = req.body?.userId == null ? null : Number(req.body.userId);
  const [[u]] = userId
    ? await t.db.query("SELECT id, username, role FROM users WHERE id = ? AND status = 'active'", [userId])
    : await t.db.query("SELECT id, username, role FROM users WHERE role = 'admin' AND status = 'active' ORDER BY id LIMIT 1");
  if (!u) return res.status(409).json({ error: userId ? 'That user is not active' : 'The company has no active administrator' });
  const token = jwt.sign({ sub: u.id, org: o.id, role: u.role, imp: req.admin.email, impId: req.admin.id }, config.JWT_SECRET, { expiresIn: '1h', algorithm: 'HS256' });
  await audit(req, o.id, 'impersonate', `${o.slug} as ${u.username} (${u.role})`, u.username);
  await t.db.query('INSERT INTO audit_log (user_id, action, entity, entity_id, meta) VALUES (?,?,?,?,?)', [null, 'support.enter', 'user', String(u.id), JSON.stringify({ operator: req.admin.email })]);
  res.json({ token, company: o.slug });
}));

// ---- Activity log: every operator action, filterable ----
router.get('/platform/audit', asyncH(async (req, res) => {
  const q = String(req.query.q || '').trim();
  const like = `%${q.replace(/[%_]/g, '\\$&')}%`;
  const orgId = req.query.org ? Number(req.query.org) : null;
  const [rows] = await platform.query(
    `SELECT a.id, a.admin_email, a.action, a.detail, a.target_user, a.ip, a.created_at, o.slug, o.id AS org_id FROM platform_audit a LEFT JOIN organizations o ON o.id = a.org_id
      WHERE (? = '' OR a.action LIKE ? OR a.detail LIKE ? OR a.admin_email LIKE ? OR o.slug LIKE ? OR a.target_user LIKE ?) AND (? IS NULL OR a.org_id = ?)
      ORDER BY a.id DESC LIMIT 500`, [q, like, like, like, like, like, orgId, orgId]);
  res.json(rows);
}));

// ---- Dashboard: the whole business on one page ----
router.get('/platform/dashboard', asyncH(async (req, res) => {
  const [[users]] = await platform.query("SELECT COUNT(*) AS n FROM user_directory d JOIN organizations o ON o.id = d.org_id WHERE o.status = 'active'");
  const [subStatus] = await platform.query("SELECT s.status, COUNT(*) AS n FROM subscriptions s JOIN organizations o ON o.id = s.org_id WHERE o.status = 'active' GROUP BY s.status");
  const [tiers] = await platform.query("SELECT COALESCE(s.tier, 'legacy') AS tier, COUNT(*) AS n FROM subscriptions s JOIN organizations o ON o.id = s.org_id WHERE o.status = 'active' AND s.status = 'active' GROUP BY COALESCE(s.tier, 'legacy')");
  const [signups] = await platform.query("SELECT DATE_FORMAT(created_at, '%Y-%m') AS month, COUNT(*) AS n FROM organizations WHERE created_at >= DATE_SUB(DATE_FORMAT(NOW(), '%Y-%m-01'), INTERVAL 5 MONTH) GROUP BY month ORDER BY month");
  const [revenue] = await platform.query("SELECT DATE_FORMAT(paid_at, '%Y-%m') AS month, SUM(amount_paise) AS paise, COUNT(*) AS n FROM payments WHERE paid_at >= DATE_SUB(DATE_FORMAT(NOW(), '%Y-%m-01'), INTERVAL 5 MONTH) GROUP BY month ORDER BY month");
  const [[rev30]] = await platform.query('SELECT COALESCE(SUM(amount_paise), 0) AS paise, COUNT(*) AS n FROM payments WHERE paid_at > DATE_SUB(NOW(), INTERVAL 30 DAY)');
  const [recent] = await platform.query(
    `SELECT o.id, o.slug, o.name, o.status, o.created_at, s.status AS sub_status, (SELECT COUNT(*) FROM user_directory d WHERE d.org_id = o.id) AS users
       FROM organizations o LEFT JOIN subscriptions s ON s.org_id = o.id ORDER BY o.created_at DESC LIMIT 8`);
  const [attention] = await platform.query(
    `SELECT o.id, o.slug, o.name, s.status AS sub_status, s.trial_ends_at, s.grace_ends_at FROM organizations o JOIN subscriptions s ON s.org_id = o.id
      WHERE o.status = 'active' AND (s.status = 'past_due' OR (s.status = 'trialing' AND s.trial_ends_at < DATE_ADD(NOW(), INTERVAL 7 DAY)) OR s.status = 'expired')
      ORDER BY COALESCE(s.grace_ends_at, s.trial_ends_at) LIMIT 20`);
  const [payments] = await platform.query('SELECT p.invoice_number, p.amount_paise, p.paid_at, o.id AS org_id, o.slug, o.name FROM payments p JOIN organizations o ON o.id = p.org_id ORDER BY p.paid_at DESC, p.id DESC LIMIT 8');
  const [activity] = await platform.query('SELECT a.admin_email, a.action, a.detail, a.created_at, o.slug FROM platform_audit a LEFT JOIN organizations o ON o.id = a.org_id ORDER BY a.id DESC LIMIT 8');
  const n = (rows) => Object.fromEntries(rows.map((r) => [r.status ?? r.tier, Number(r.n)]));
  res.json({
    totalUsers: Number(users.n), subscriptions: n(subStatus), payingByTier: Object.fromEntries(tiers.map((t) => [t.tier, Number(t.n)])),
    signupsByMonth: signups.map((r) => ({ month: r.month, n: Number(r.n) })), revenueByMonth: revenue.map((r) => ({ month: r.month, paise: Number(r.paise), n: Number(r.n) })),
    revenue30dPaise: Number(rev30.paise), payments30d: Number(rev30.n), recentCompanies: recent.map((r) => ({ ...r, users: Number(r.users) })), needsAttention: attention, recentPayments: payments, recentActivity: activity,
  });
}));

// ---- Payments across all companies ----
router.get('/platform/payments', asyncH(async (req, res) => {
  const q = String(req.query.q || '').trim();
  const like = `%${q.replace(/[%_]/g, '\\$&')}%`;
  const [rows] = await platform.query(
    `SELECT p.id, p.invoice_number, p.razorpay_payment_id, p.amount_paise, p.base_paise, p.gst_paise, p.seats, p.period_start, p.period_end, p.paid_at, o.id AS org_id, o.slug, o.name
       FROM payments p JOIN organizations o ON o.id = p.org_id
      WHERE (? = '' OR p.invoice_number LIKE ? OR p.razorpay_payment_id LIKE ? OR o.slug LIKE ? OR o.name LIKE ?) ORDER BY p.paid_at DESC, p.id DESC LIMIT 500`, [q, like, like, like, like]);
  const [overdue] = await platform.query(
    `SELECT o.id AS org_id, o.slug, o.name, s.status, s.rz_status, s.grace_ends_at, s.current_period_end, s.razorpay_subscription_id FROM subscriptions s JOIN organizations o ON o.id = s.org_id
      WHERE o.status = 'active' AND s.status IN ('past_due', 'expired', 'canceled') ORDER BY s.status, o.name`);
  res.json({ payments: rows, overdue });
}));

// ---- Subscription by hand: status, trial end, paid-until and the user limit ----
router.put('/platform/orgs/:id/subscription', asyncH(async (req, res) => {
  const o = await orgOr404(req, res); if (!o) return;
  const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2027-01-31');
  const b = z.object({
    status: z.enum(['setup', 'trialing', 'active', 'past_due', 'canceled', 'expired']).optional(),
    seats: z.number().int().min(1).max(100000).optional(),
    trialEndsAt: date.nullable().optional(), currentPeriodEnd: date.nullable().optional(),
  }).safeParse(req.body);
  if (!b.success) return res.status(400).json({ error: b.error.issues[0].message });
  const d = b.data;
  const [[before]] = await platform.query('SELECT status, seats, trial_ends_at, current_period_end FROM subscriptions WHERE org_id = ?', [o.id]);
  if (!before) return res.status(404).json({ error: 'This company has no subscription record' });
  const sets = [], vals = [], changes = [];
  const set = (col, v, label) => { sets.push(`${col} = ?`); vals.push(v); changes.push(`${label}: ${v ?? 'none'}`); };
  if (d.status !== undefined && d.status !== before.status) set('status', d.status, 'status');
  if (d.seats !== undefined && d.seats !== before.seats) set('seats', d.seats, 'user limit');
  if (d.trialEndsAt !== undefined) set('trial_ends_at', d.trialEndsAt && `${d.trialEndsAt} 23:59:59`, 'trial ends');
  if (d.currentPeriodEnd !== undefined) set('current_period_end', d.currentPeriodEnd && `${d.currentPeriodEnd} 23:59:59`, 'paid until');
  if (d.status === 'active') sets.push('grace_ends_at = NULL');
  if (!changes.length) return res.json({ ok: true, changed: [] });
  await platform.query(`UPDATE subscriptions SET ${sets.join(', ')} WHERE org_id = ?`, [...vals, o.id]);
  clearSubscriptionCache();
  await audit(req, o.id, 'subscription.edit', `${changes.join('; ')} (was ${before.status}, ${before.seats} users) — Razorpay not changed`);
  res.json({ ok: true, changed: changes });
}));

// ---- Users: across all companies, and inside one company's own database ----
router.get('/platform/users', asyncH(async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 2) return res.json([]);
  const like = `%${q.replace(/[%_]/g, '\\$&')}%`;
  const [rows] = await platform.query(
    `SELECT d.username, d.email, d.phone, o.id AS org_id, o.slug, o.name AS company, o.status AS company_status FROM user_directory d JOIN organizations o ON o.id = d.org_id
      WHERE d.username LIKE ? OR d.email LIKE ? OR d.phone LIKE ? ORDER BY o.name, d.username LIMIT 200`, [like, like, like]);
  res.json(rows);
}));

async function tenantOr409(o, res) {
  const t = await getTenant(o.id);
  if (!t) { res.status(409).json({ error: 'This company is not active, so its users cannot be opened. Reactivate it first.' }); return null; }
  return t;
}

router.get('/platform/orgs/:id/users', asyncH(async (req, res) => {
  const o = await orgOr404(req, res); if (!o) return;
  const t = await tenantOr409(o, res); if (!t) return;
  const [rows] = await t.db.query('SELECT id, username, full_name, designation, role, email, phone, status, (totp_enabled_at IS NOT NULL) AS two_factor, created_at FROM users ORDER BY FIELD(role, \'admin\', \'L3\', \'L2\', \'L1\'), full_name');
  await audit(req, o.id, 'users.view', `${rows.length} users`);
  res.json(rows.map((r) => ({ ...r, two_factor: !!r.two_factor })));
}));

const userEdit = z.object({
  fullName: z.string().trim().min(1).max(100).optional(), designation: z.string().trim().max(80).nullable().optional(),
  role: z.enum(['admin', 'L3', 'L2', 'L1']).optional(), status: z.enum(['active', 'inactive', 'resigned']).optional(),
  email: z.string().trim().toLowerCase().email().max(190).nullable().or(z.literal('')).optional(), phone: z.string().trim().max(20).nullable().optional(),
});

router.put('/platform/orgs/:id/users/:uid', asyncH(async (req, res) => {
  const o = await orgOr404(req, res); if (!o) return;
  const t = await tenantOr409(o, res); if (!t) return;
  const id = Number(req.params.uid);
  const b = userEdit.safeParse(req.body);
  if (!b.success) return res.status(400).json({ error: b.error.issues[0].message });
  const d = b.data;
  const conn = await t.db.getConnection();
  let u, changes = [];
  try {
    await conn.beginTransaction();
    const [admins] = await conn.query("SELECT id FROM users WHERE role = 'admin' AND status = 'active' FOR UPDATE");
    [[u]] = await conn.query('SELECT id, username, full_name, designation, role, email, phone, status FROM users WHERE id = ? FOR UPDATE', [id]);
    if (!u) { await conn.rollback(); return res.status(404).json({ error: 'User not found' }); }
    const next = {
      full_name: d.fullName ?? u.full_name, designation: d.designation === undefined ? u.designation : d.designation || null,
      role: d.role ?? u.role, status: d.status ?? u.status,
      email: d.email === undefined ? u.email : d.email || null, phone: d.phone === undefined ? u.phone : d.phone || null,
    };
    const wasOnlyAdmin = admins.length === 1 && admins[0].id === id;
    if (wasOnlyAdmin && (next.role !== 'admin' || next.status !== 'active')) { await conn.rollback(); return res.status(400).json({ error: 'A company needs at least one active admin' }); }
    changes = Object.keys(next).filter((k) => (next[k] ?? null) !== (u[k] ?? null)).map((k) => `${k}: ${u[k] ?? '–'} → ${next[k] ?? '–'}`);
    await conn.query('UPDATE users SET full_name = ?, designation = ?, role = ?, status = ?, email = ?, phone = ? WHERE id = ?',
      [next.full_name, next.designation, next.role, next.status, next.email, next.phone, id]);
    if (changes.length) await conn.query('INSERT INTO audit_log (user_id, action, entity, entity_id, meta) VALUES (?,?,?,?,?)', [null, 'support.user_edit', 'user', String(id), JSON.stringify({ operator: req.admin.email, changes })]);
    await conn.commit();
    if (next.email !== u.email || next.phone !== u.phone) {
      await platform.query(
        `INSERT INTO user_directory (org_id, username, email, phone) VALUES (?,?,?,?)
         ON DUPLICATE KEY UPDATE email_verified_at = IF(email <=> VALUES(email), email_verified_at, NULL), email = VALUES(email), phone = VALUES(phone)`,
        [o.id, u.username, next.email, next.phone]);
    }
  } catch (e) {
    await conn.rollback().catch(() => {});
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Those details are already in use' });
    throw e;
  } finally { conn.release(); }
  if (changes.length) await audit(req, o.id, 'user.edit', changes.join('; '), u.username);
  res.json({ ok: true, changed: changes });
}));

// A one-time password, shown once to the operator to pass on. It signs the person out everywhere. It is never stored or logged in clear.
router.post('/platform/orgs/:id/users/:uid/reset-password', limiter(30), asyncH(async (req, res) => {
  const o = await orgOr404(req, res); if (!o) return;
  const t = await tenantOr409(o, res); if (!t) return;
  const [[u]] = await t.db.query('SELECT id, username, status FROM users WHERE id = ?', [Number(req.params.uid)]);
  if (!u) return res.status(404).json({ error: 'User not found' });
  const temp = crypto.randomBytes(12).toString('base64url').replace(/[-_]/g, 'x').slice(0, 14);
  await t.db.query('UPDATE users SET password_hash = ?, password_changed_at = ? WHERE id = ?', [await bcrypt.hash(temp, 11), Math.floor(Date.now() / 1000), u.id]);
  await t.db.query('INSERT INTO audit_log (user_id, action, entity, entity_id, meta) VALUES (?,?,?,?,?)', [null, 'support.password_reset', 'user', String(u.id), JSON.stringify({ operator: req.admin.email })]);
  await audit(req, o.id, 'user.password_reset', 'temporary password issued', u.username);
  res.json({ ok: true, username: u.username, temporaryPassword: temp, inactive: u.status !== 'active' });
}));

// The company's only admin lost their phone and recovery codes. Confirm who is asking by phone first: this removes their second step.
router.post('/platform/orgs/:id/users/:uid/reset-2fa', limiter(30), asyncH(async (req, res) => {
  const o = await orgOr404(req, res); if (!o) return;
  const t = await tenantOr409(o, res); if (!t) return;
  const [[u]] = await t.db.query('SELECT id, username, (totp_enabled_at IS NOT NULL) AS on2 FROM users WHERE id = ?', [Number(req.params.uid)]);
  if (!u) return res.status(404).json({ error: 'User not found' });
  if (!u.on2) return res.status(409).json({ error: 'This person does not use two-step sign-in' });
  await t.db.query(`UPDATE users SET ${CLEAR_2FA}, password_changed_at = ? WHERE id = ?`, [Math.floor(Date.now() / 1000), u.id]);
  await t.db.query('INSERT INTO audit_log (user_id, action, entity, entity_id, meta) VALUES (?,?,?,?,?)', [null, 'support.2fa_reset', 'user', String(u.id), JSON.stringify({ operator: req.admin.email })]);
  await audit(req, o.id, 'user.2fa_reset', 'two-step sign-in removed', u.username);
  res.json({ ok: true });
}));

// ---- Operators: who can use this console ----
router.get('/platform/admins', asyncH(async (req, res) => {
  const [rows] = await platform.query('SELECT id, email, (totp_enabled_at IS NOT NULL) AS two_factor, disabled_at, last_login_at, created_at FROM platform_admins ORDER BY email');
  res.json(rows.map((r) => ({ ...r, two_factor: !!r.two_factor, me: r.id === req.admin.id })));
}));

const setOperator = (disable) => asyncH(async (req, res) => {
  const id = Number(req.params.aid);
  if (id === req.admin.id) return res.status(400).json({ error: 'You cannot disable your own login' });
  const [r] = await platform.query(`UPDATE platform_admins SET disabled_at = ${disable ? 'NOW()' : 'NULL'} WHERE id = ?`, [id]);
  if (!r.affectedRows) return res.status(404).json({ error: 'Operator not found' });
  const [[a]] = await platform.query('SELECT email FROM platform_admins WHERE id = ?', [id]);
  await audit(req, null, disable ? 'operator.disable' : 'operator.enable', a.email);
  res.json({ ok: true });
});
router.post('/platform/admins/:aid/disable', setOperator(true));
router.post('/platform/admins/:aid/enable', setOperator(false));

export default router;
