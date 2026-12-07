-- Team-wise pricing (2026-12-06): Starter / Growth per team (1 manager + up to 8 reps), extra reps, monthly or annual, + GST.
-- One Razorpay plan per (amount, period); the subscription quantity is always 1 and the plan amount is the whole bill.

ALTER TABLE razorpay_plans
  ADD COLUMN period ENUM('monthly','yearly') NOT NULL DEFAULT 'monthly' AFTER unit_paise,
  DROP PRIMARY KEY,
  ADD PRIMARY KEY (unit_paise, period),
  ADD UNIQUE KEY uq_rzp_plan (plan_id);

ALTER TABLE subscriptions
  ADD COLUMN tier VARCHAR(20) NULL AFTER seats,
  ADD COLUMN teams INT UNSIGNED NULL AFTER tier,
  ADD COLUMN extra_reps INT UNSIGNED NOT NULL DEFAULT 0 AFTER teams,
  ADD COLUMN billing_cycle ENUM('monthly','annual') NOT NULL DEFAULT 'monthly' AFTER extra_reps,
  ADD COLUMN pending_change TEXT NULL;   -- JSON: a plan change Razorpay applies at the end of the paid cycle

ALTER TABLE payments ADD COLUMN description VARCHAR(255) NULL AFTER flat_paise;

INSERT IGNORE INTO plans (code, name, price_per_user_paise) VALUES
  ('starter', 'Starter', 249900),
  ('growth', 'Growth', 399900);

-- Billing (invoicing) is no longer sold. Companies that already have it keep it; nobody new is offered it.
UPDATE addons SET description = 'No longer sold. Kept for companies that already use it.' WHERE code = 'billing';
UPDATE addons SET description = 'Included in the Growth plan: salary set-up, monthly payslips with allowances and deductions' WHERE code = 'payslips';

-- Plan-based access. Growth (and the free trial, and Enterprise) carry Payslips and Advanced dashboards; Starter carries neither.
INSERT IGNORE INTO addons (code, name, description, price_per_user_paise, per, sort_order) VALUES
  ('insights', 'Advanced dashboards', 'Included in the Growth plan: compliance and coverage, live map and routes, targets against achievement, secondary sales', 0, 'company', 3);
INSERT IGNORE INTO plans (code, name, price_per_user_paise) VALUES ('enterprise', 'Enterprise', 0);
-- Companies that exist today keep every Growth feature (they started before plans): nothing they use is locked.
INSERT IGNORE INTO org_addons (org_id, addon_code) SELECT o.id, a.code FROM organizations o CROSS JOIN addons a WHERE a.code IN ('payslips', 'insights');
