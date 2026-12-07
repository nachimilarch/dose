-- Add-ons are priced either per user (Payslips: per employee) or per company (Billing: one flat monthly fee).
ALTER TABLE addons ADD COLUMN per ENUM('user','company') NOT NULL DEFAULT 'user' AFTER price_per_user_paise;
UPDATE addons SET per = 'company' WHERE code = 'billing';

-- A per-company add-on is added to each Razorpay invoice as a one-off "add-on" item, queued for the next invoice.
CREATE TABLE IF NOT EXISTS rz_queued_addons (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  org_id INT UNSIGNED NOT NULL,
  addon_code VARCHAR(30) NOT NULL,
  rz_addon_id VARCHAR(40) NOT NULL,
  amount_paise INT UNSIGNED NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_rqa_org (org_id),
  CONSTRAINT fk_rqa_org FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- How much of a payment was per-company add-ons (for the invoice lines).
ALTER TABLE payments ADD COLUMN flat_paise INT UNSIGNED NOT NULL DEFAULT 0 AFTER seats;
