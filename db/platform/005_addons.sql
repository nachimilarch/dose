-- Pricing: Rs 499 per user per month (GST inclusive) for the core field-force app,
-- plus optional per-user add-ons a company switches on from Billing.

UPDATE plans SET price_per_user_paise = 49900 WHERE code = 'standard';

CREATE TABLE IF NOT EXISTS addons (
  code VARCHAR(30) NOT NULL PRIMARY KEY,
  name VARCHAR(80) NOT NULL,
  description VARCHAR(255) NOT NULL,
  price_per_user_paise INT UNSIGNED NOT NULL,   -- added to every seat, per month, same GST treatment as the base price
  sort_order INT NOT NULL DEFAULT 0,
  is_active TINYINT(1) NOT NULL DEFAULT 1
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT IGNORE INTO addons (code, name, description, price_per_user_paise, sort_order) VALUES
  ('billing', 'Billing', 'GST invoices, purchases, stock and batches, customer payments, outstanding and sales reports', 9900, 1),
  ('payslips', 'Payslips', 'Salary set-up, monthly payslips with allowances and deductions, ex-station allowances', 9900, 2);

CREATE TABLE IF NOT EXISTS org_addons (
  org_id INT UNSIGNED NOT NULL,
  addon_code VARCHAR(30) NOT NULL,
  enabled_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (org_id, addon_code),
  CONSTRAINT fk_oa_org FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE,
  CONSTRAINT fk_oa_addon FOREIGN KEY (addon_code) REFERENCES addons(code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Companies that existed before add-ons keep everything they had.
INSERT IGNORE INTO org_addons (org_id, addon_code) SELECT o.id, a.code FROM organizations o CROSS JOIN addons a;

-- Razorpay plans are fixed-price, so each per-user amount (base + chosen add-ons) gets its own plan, created on demand.
CREATE TABLE IF NOT EXISTS razorpay_plans (
  unit_paise INT UNSIGNED NOT NULL PRIMARY KEY,
  plan_id VARCHAR(40) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- What the company is currently charged per user, so a later add-on price change is visible against it.
ALTER TABLE subscriptions ADD COLUMN unit_paise INT UNSIGNED NULL AFTER seats;
