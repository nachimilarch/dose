import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole, clearSubscriptionCache } from '../middleware/auth.js';
import { platform } from '../db/platform.js';
import { config } from '../config.js';
import { listTiers, listPaidAddons, applyTierAddons, TRIAL_ADDONS } from '../billing/pricing.js';

/**
 * One guided setup for a new company: company → products → detailing images → team → doctor lists.
 * The free trial (TRIAL_DAYS) starts only when every step is done (checked here, on the server).
 */
const router = Router();
router.use('/onboarding', requireAuth, requireRole('admin'));

async function progress(req) {
  const db = req.db;
  const [[c]] = await db.query(
    `SELECT
       (SELECT value FROM settings WHERE \`key\` = 'company_name') AS company_name,
       (SELECT COUNT(*) FROM settings WHERE \`key\` = 'logo_path' AND value IS NOT NULL) AS has_logo,
       (SELECT COUNT(*) FROM products WHERE is_active = 1) AS products,
       (SELECT COUNT(DISTINCT a.product_id) FROM detailing_assets a JOIN products p ON p.id = a.product_id AND p.is_active = 1) AS products_with_slides,
       (SELECT COUNT(*) FROM detailing_assets a JOIN products p ON p.id = a.product_id AND p.is_active = 1) AS slides,
       (SELECT COUNT(*) FROM users WHERE status = 'active' AND role <> 'admin') AS team,
       (SELECT COUNT(*) FROM users WHERE status = 'active' AND role = 'L1') AS reps,
       (SELECT COUNT(*) FROM doctors WHERE is_active = 1) AS doctors,
       (SELECT COUNT(DISTINCT a.doctor_id) FROM doctor_assignments a JOIN users u ON u.id = a.user_id AND u.status = 'active' AND u.role <> 'admin'
          JOIN doctors d ON d.id = a.doctor_id AND d.is_active = 1) AS doctors_assigned`);
  const [repsWithout] = await db.query(
    `SELECT u.full_name FROM users u WHERE u.status = 'active' AND u.role = 'L1'
        AND NOT EXISTS (SELECT 1 FROM doctor_assignments a JOIN doctors d ON d.id = a.doctor_id AND d.is_active = 1 WHERE a.user_id = u.id) ORDER BY u.full_name`);
  const [noSlides] = await db.query(
    `SELECT p.name FROM products p WHERE p.is_active = 1 AND NOT EXISTS (SELECT 1 FROM detailing_assets a WHERE a.product_id = p.id) ORDER BY p.name`);
  const n = (x) => Number(x || 0);
  const steps = {
    company: { done: Boolean(c.company_name), hasLogo: n(c.has_logo) > 0 },
    products: { done: n(c.products) > 0, count: n(c.products) },
    detailing: { done: n(c.products_with_slides) > 0, productsWithSlides: n(c.products_with_slides), slides: n(c.slides), productsWithout: noSlides.map((r) => r.name) },
    team: { done: n(c.team) > 0, count: n(c.team), reps: n(c.reps) },
    doctors: { done: n(c.doctors_assigned) > 0, count: n(c.doctors), assigned: n(c.doctors_assigned), repsWithout: repsWithout.map((r) => r.full_name) },
  };
  return { steps, ready: Object.values(steps).every((s) => s.done) };
}

router.get('/onboarding', async (req, res) => {
  const [[sub]] = await platform.query('SELECT status, seats, UNIX_TIMESTAMP(trial_ends_at) * 1000 AS trial_ms FROM subscriptions WHERE org_id = ?', [req.org.id]);
  const p = await progress(req);
  res.json({
    status: sub.status, inSetup: sub.status === 'setup', seats: sub.seats,
    trialDays: config.TRIAL_DAYS, trialEndsAt: sub.trial_ms ? Number(sub.trial_ms) : null,
    pricing: { tiers: await listTiers(), addons: await listPaidAddons(), annualDiscountPercent: config.ANNUAL_DISCOUNT_PERCENT, minBilledUsers: config.MIN_BILLED_USERS, priceIncludesGst: config.PRICE_INCLUDES_GST, gstPercent: config.GST_PERCENT, trialSeats: config.TRIAL_SEATS },
    ...p,
  });
});

// Finish setup: start the free trial. The trial has every feature: Growth features plus the Billing and Payslips add-ons.
router.post('/onboarding/complete', async (req, res) => {
  const b = z.object({ addons: z.array(z.string().min(1).max(30)).max(5).default([]) }).safeParse(req.body ?? {});
  if (!b.success) return res.status(400).json({ error: 'Choose add-ons by name' });
  const [[sub]] = await platform.query('SELECT status FROM subscriptions WHERE org_id = ?', [req.org.id]);
  if (sub.status !== 'setup') return res.status(409).json({ error: 'Your free trial has already started.' });
  const p = await progress(req);
  if (!p.ready) {
    const missing = Object.entries(p.steps).filter(([, s]) => !s.done).map(([k]) => k);
    return res.status(409).json({ code: 'SETUP_INCOMPLETE', missing, error: `Finish these steps first: ${missing.join(', ')}.` });
  }
  await applyTierAddons(req.org.id, 'growth', TRIAL_ADDONS);
  await platform.query(
    "UPDATE subscriptions SET status = 'trialing', trial_ends_at = DATE_ADD(NOW(), INTERVAL ? DAY), setup_completed_at = NOW() WHERE org_id = ? AND status = 'setup'",
    [config.TRIAL_DAYS, req.org.id]);
  await platform.query('INSERT INTO platform_audit (org_id, action, detail) VALUES (?, ?, ?)', [req.org.id, 'setup.complete', `trial started by ${req.user.username} (${config.TRIAL_DAYS} days, every feature)`]);
  clearSubscriptionCache();
  const [[now]] = await platform.query('SELECT UNIX_TIMESTAMP(trial_ends_at) * 1000 AS trial_ms FROM subscriptions WHERE org_id = ?', [req.org.id]);
  res.json({ ok: true, trialEndsAt: Number(now.trial_ms), trialDays: config.TRIAL_DAYS });
});

export default router;
