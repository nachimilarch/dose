-- Per-user plans (2026-12-10), replacing team pricing. List prices per user per month, before GST:
--   Starter Rs 299 (5 to 15 users), Growth Rs 499 (10+ users), Enterprise Rs 799 (50+ users, annual contract).
--   Add-ons Billing and Payslips: Rs 99 per user per month each on Starter and Growth; both included in Enterprise.
-- A Razorpay plan is now one per-user price per period, and the subscription quantity is the number of billed users.

INSERT IGNORE INTO plans (code, name, price_per_user_paise) VALUES ('starter', 'Starter', 29900), ('growth', 'Growth', 49900), ('enterprise', 'Enterprise', 79900);
UPDATE plans SET name = 'Starter', price_per_user_paise = 29900 WHERE code = 'starter';
UPDATE plans SET name = 'Growth', price_per_user_paise = 49900 WHERE code = 'growth';
UPDATE plans SET name = 'Enterprise', price_per_user_paise = 79900 WHERE code = 'enterprise';

-- Both add-ons are sold again, per user.
UPDATE addons SET per = 'user', price_per_user_paise = 9900, is_active = 1,
  description = 'GST invoices, purchases, stock and batches, customer payments, outstanding and sales reports' WHERE code = 'billing';
UPDATE addons SET per = 'user', price_per_user_paise = 9900, is_active = 1,
  description = 'Salary set-up, monthly payslips from attendance with allowances, ex-station allowance and deductions' WHERE code = 'payslips';
-- 'insights' is the switch for every Growth-only feature (kept under its old code so nothing else has to move).
UPDATE addons SET name = 'Growth features', price_per_user_paise = 0,
  description = 'Included in Growth and Enterprise: RCPA, campaigns, targets, secondary sales, reports, compliance grades, imports, AI assistant, live map' WHERE code = 'insights';

-- The paid add-ons in a company's plan (comma list), so the per-user price can be worked out again.
ALTER TABLE subscriptions ADD COLUMN plan_addons VARCHAR(100) NULL AFTER tier;

-- Existing companies. Nothing they use today is locked:
--  * Every company on a team plan (Starter or Growth), and every older paying company without a tier, moves to Growth
--    with the same user limit. The add-ons they have today (Billing, Payslips) stay switched on and are recorded as
--    part of their plan. What Razorpay charges them does not change until they change plan in Billing.
--  * Enterprise companies get Billing and Payslips (included in Enterprise).
--  * Companies in setup or the free trial keep the trial (tier stays empty) and get Billing too: the trial has every feature.
UPDATE subscriptions s
   SET s.tier = 'growth', s.plan_id = (SELECT id FROM plans WHERE code = 'growth'), s.teams = NULL, s.extra_reps = 0, s.pending_change = NULL
 WHERE s.tier IN ('starter', 'growth') OR (s.tier IS NULL AND s.status NOT IN ('setup', 'trialing'));
INSERT IGNORE INTO org_addons (org_id, addon_code) SELECT org_id, 'insights' FROM subscriptions WHERE tier IN ('growth', 'enterprise');
INSERT IGNORE INTO org_addons (org_id, addon_code) SELECT s.org_id, a.code FROM subscriptions s CROSS JOIN addons a WHERE s.tier = 'enterprise' AND a.code IN ('billing', 'payslips');
INSERT IGNORE INTO org_addons (org_id, addon_code) SELECT s.org_id, a.code FROM subscriptions s CROSS JOIN addons a WHERE s.tier IS NULL AND s.status IN ('setup', 'trialing') AND a.code IN ('billing', 'payslips', 'insights');
UPDATE subscriptions s
   SET s.plan_addons = (SELECT GROUP_CONCAT(oa.addon_code ORDER BY oa.addon_code) FROM org_addons oa WHERE oa.org_id = s.org_id AND oa.addon_code IN ('billing', 'payslips'))
 WHERE s.tier = 'growth';
