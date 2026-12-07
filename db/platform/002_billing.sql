-- Billing: Razorpay subscription state, payments with GST invoice numbers, webhook idempotency.

ALTER TABLE subscriptions
  ADD COLUMN rz_status VARCHAR(20) NULL,
  ADD COLUMN cancel_at_period_end TINYINT(1) NOT NULL DEFAULT 0,
  ADD KEY idx_sub_rz (razorpay_subscription_id);

UPDATE plans SET price_per_user_paise = 99900 WHERE code = 'standard';   -- Rs 999 per user per month

CREATE TABLE payments (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  org_id INT UNSIGNED NOT NULL,
  razorpay_payment_id VARCHAR(40) NOT NULL,
  razorpay_subscription_id VARCHAR(40) NULL,
  razorpay_invoice_id VARCHAR(40) NULL,
  invoice_number VARCHAR(30) NOT NULL,
  amount_paise INT UNSIGNED NOT NULL,        -- total charged, GST included
  base_paise INT UNSIGNED NOT NULL,          -- taxable value
  gst_paise INT UNSIGNED NOT NULL,
  gst_percent DECIMAL(5,2) NOT NULL,
  currency CHAR(3) NOT NULL DEFAULT 'INR',
  seats INT UNSIGNED NOT NULL,
  period_start DATETIME NULL,
  period_end DATETIME NULL,
  paid_at DATETIME NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_pay_rzp (razorpay_payment_id),
  UNIQUE KEY uq_pay_invoice (invoice_number),
  KEY idx_pay_org (org_id, paid_at),
  CONSTRAINT fk_pay_org FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Razorpay can deliver the same webhook more than once; we process each event id once.
CREATE TABLE webhook_events (
  event_id VARCHAR(80) NOT NULL PRIMARY KEY,
  event VARCHAR(60) NOT NULL,
  received_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Gap-free invoice numbers per Indian financial year (April-March), e.g. CIP/26-27/000001
CREATE TABLE invoice_counters (
  fy CHAR(5) NOT NULL PRIMARY KEY,
  last_no INT UNSIGNED NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
