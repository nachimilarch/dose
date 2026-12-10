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

/** The operator console API (/api/platform/*). Separate login, separate token audience: a company token never works here and vice versa. */
const router = Router();
const limiter = (max, windowMs = 15 * 60 * 1000) =>
  rateLimit({ windowMs, limit: max, standardHeaders: true, legacyHeaders: false, skip: () => process.env.NODE_ENV === 'test' });
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);
const asyncH = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const signAdmin = (a) => jwt.sign({ adm: a.id, email: a.email }, config.JWT_SECRET, { expiresIn: '8h', audience: 'platform', algorithm: 'HS256' });

function requirePlatformAdmin(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Authentication required' });
  try {
    const p = jwt.verify(token, config.JWT_SECRET, { audience: 'platform', algorithms: ['HS256'] });
    req.admin = { id: p.adm, email: p.email };
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired session' });
  }
}

const audit = (req, orgId, action, detail = null) =>
  platform.query('INSERT INTO platform_audit (admin_id, admin_email, org_id, action, detail, ip) VALUES (?,?,?,?,?,?)', [req.admin?.id ?? null, req.admin?.email ?? null, orgId, action, detail && String(detail).slice(0, 500), req.ip]);

router.post('/platform/login', limiter(10), asyncH(async (req, res) => {
  const b = z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1).max(128) }).safeParse(req.body);
  if (!b.success) return res.status(400).json({ error: 'Email and password are required' });
  const [[a]] = await platform.query('SELECT id, email, password_hash FROM platform_admins WHERE email = ?', [b.data.email]);
  const ok = await bcrypt.compare(b.data.password, a?.password_hash || DUMMY_HASH);
  if (!a || !ok) {
    await audit({ ip: req.ip, admin: { email: b.data.email } }, null, 'login_failed', b.data.email);
    return res.status(401).json({ error: 'Invalid email or password' });
  }
  await audit({ ...req, admin: a }, null, 'login');
  res.json({ token: signAdmin(a), admin: { id: a.id, email: a.email } });
}));

router.use('/platform', requirePlatformAdmin);

router.get('/platform/me', (req, res) => res.json({ admin: req.admin }));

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

router.post('/platform/orgs/:id/impersonate', asyncH(async (req, res) => {
  const o = await orgOr404(req, res); if (!o) return;
  if (o.status !== 'active') return res.status(409).json({ error: 'Activate the company first' });
  const { getTenant } = await import('../db/tenants.js');
  const t = await getTenant(o.id);
  const [[u]] = await t.db.query("SELECT id, role FROM users WHERE role = 'admin' AND status = 'active' ORDER BY id LIMIT 1");
  if (!u) return res.status(409).json({ error: 'The company has no active administrator' });
  const token = jwt.sign({ sub: u.id, org: o.id, role: u.role, imp: req.admin.email }, config.JWT_SECRET, { expiresIn: '1h', algorithm: 'HS256' });
  await audit(req, o.id, 'impersonate', o.slug);
  res.json({ token, company: o.slug });
}));

router.get('/platform/audit', asyncH(async (req, res) => {
  const [rows] = await platform.query('SELECT a.id, a.admin_email, a.action, a.detail, a.created_at, o.slug FROM platform_audit a LEFT JOIN organizations o ON o.id = a.org_id ORDER BY a.id DESC LIMIT 200');
  res.json(rows);
}));

export default router;
