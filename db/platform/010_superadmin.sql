-- Superadmin (operator console) hardening: two-factor login (TOTP), disabling an operator, and a richer audit trail.
ALTER TABLE platform_admins
  ADD COLUMN totp_secret_enc VARCHAR(255) NULL,          -- AES-GCM with MASTER_KEY; NULL until two-factor is set up
  ADD COLUMN totp_enabled_at DATETIME NULL,
  ADD COLUMN totp_last_step BIGINT UNSIGNED NULL,        -- last accepted 30-second step, so a code cannot be replayed
  ADD COLUMN disabled_at DATETIME NULL,
  ADD COLUMN password_changed_at BIGINT UNSIGNED NULL,   -- console sessions issued before this are refused
  ADD COLUMN last_login_at DATETIME NULL;

ALTER TABLE platform_audit
  ADD COLUMN target_user VARCHAR(60) NULL AFTER org_id,
  ADD KEY idx_audit_action (action, created_at);
