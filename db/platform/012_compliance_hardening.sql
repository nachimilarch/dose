-- Compliance hardening (2026-12-24).
-- GST credit notes for refunds of DOSE's own subscription invoices (CGST Act s.34). One per Razorpay refund.
CREATE TABLE credit_notes (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  org_id INT UNSIGNED NOT NULL,
  payment_id INT UNSIGNED NOT NULL,
  razorpay_refund_id VARCHAR(40) NOT NULL,
  note_number VARCHAR(30) NOT NULL,
  amount_paise INT UNSIGNED NOT NULL,        -- refunded, GST included
  base_paise INT UNSIGNED NOT NULL,
  gst_paise INT UNSIGNED NOT NULL,
  gst_percent DECIMAL(5,2) NOT NULL,
  refunded_at DATETIME NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_cn_refund (razorpay_refund_id),
  UNIQUE KEY uq_cn_number (note_number),
  KEY idx_cn_payment (payment_id),
  CONSTRAINT fk_cn_org FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE,
  CONSTRAINT fk_cn_payment FOREIGN KEY (payment_id) REFERENCES payments(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Evidence for backups: when each file was copied off the server, and when it was last opened and checked.
ALTER TABLE backups
  ADD COLUMN offsite_at DATETIME NULL,
  ADD COLUMN offsite_error VARCHAR(500) NULL,
  ADD COLUMN verified_at DATETIME NULL,
  ADD COLUMN verify_error VARCHAR(500) NULL;
