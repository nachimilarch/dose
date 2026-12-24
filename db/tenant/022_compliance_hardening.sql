-- Compliance hardening (2026-12-24).
-- Two-factor sign-in (authenticator app) for company users. The secret is AES-GCM encrypted; recovery codes are SHA-256 hashes.
ALTER TABLE users
  ADD COLUMN totp_secret_enc VARCHAR(255) NULL,
  ADD COLUMN totp_enabled_at DATETIME NULL,
  ADD COLUMN totp_last_step BIGINT UNSIGNED NULL,      -- last accepted 30-second step, so a code cannot be replayed
  ADD COLUMN totp_recovery TEXT NULL;                  -- JSON list of unused recovery-code hashes

-- Bank account, PAN, UAN and ESI numbers are stored encrypted (lib/sealed.js), which needs longer columns.
ALTER TABLE employee_profiles
  MODIFY COLUMN account_no VARCHAR(255) NULL,
  MODIFY COLUMN pan VARCHAR(255) NULL,
  MODIFY COLUMN uan VARCHAR(255) NULL,
  MODIFY COLUMN esi_no VARCHAR(255) NULL;

-- UCPMP 2024: value of a sample pack or brand reminder, for the per-item cap and the yearly disclosure.
ALTER TABLE items ADD COLUMN unit_value DECIMAL(10,2) NULL;
