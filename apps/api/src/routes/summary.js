import { Router } from 'express';
import { requireAuth, subscriptionWritable } from '../middleware/auth.js';
import { platform } from '../db/platform.js';

const router = Router();
router.use(requireAuth);

// One call for the dashboard: setup progress + plan status.
router.get('/summary', async (req, res) => {
  const [[c]] = await req.db.query(
    `SELECT
       (SELECT COUNT(*) FROM users WHERE status = 'active') AS users,
       (SELECT COUNT(*) FROM products WHERE is_active = 1) AS products,
       (SELECT COUNT(DISTINCT d.product_id) FROM detailing_assets d JOIN products p ON p.id = d.product_id AND p.is_active = 1) AS products_with_detailing,
       (SELECT COUNT(*) FROM doctors WHERE is_active = 1) AS doctors,
       (SELECT COUNT(*) FROM settings WHERE \`key\` = 'logo_path' AND value IS NOT NULL) AS has_logo`
  );
  const [[sub]] = await platform.query(
    `SELECT s.status, s.seats, p.name AS plan,
            GREATEST(0, CEIL((UNIX_TIMESTAMP(s.trial_ends_at) - UNIX_TIMESTAMP()) / 86400)) AS trial_days_left
       FROM subscriptions s JOIN plans p ON p.id = s.plan_id WHERE s.org_id = ?`,
    [req.org.id]
  );
  res.json({
    users: Number(c.users),
    products: Number(c.products),
    productsWithDetailing: Number(c.products_with_detailing),
    doctors: Number(c.doctors),
    hasLogo: Number(c.has_logo) > 0,
    writable: await subscriptionWritable(req.org.id),
    subscription: sub
      ? { status: sub.status, plan: sub.plan, seats: sub.seats, trialDaysLeft: sub.status === 'trialing' ? Number(sub.trial_days_left) : null }
      : null,
  });
});

export default router;
