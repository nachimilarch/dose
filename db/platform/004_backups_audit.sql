-- Backup catalogue (the files themselves live in BACKUP_DIR, encrypted) and an audit trail of platform-admin actions.
CREATE TABLE IF NOT EXISTS backups (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  org_id INT UNSIGNED NOT NULL,
  kind ENUM('scheduled','manual','pre_restore','pre_close') NOT NULL DEFAULT 'manual',
  file_name VARCHAR(190) NULL,
  bytes BIGINT UNSIGNED NULL,
  sha256 CHAR(64) NULL,
  schema_version INT NULL,
  status ENUM('ok','failed') NOT NULL DEFAULT 'ok',
  error VARCHAR(500) NULL,
  created_by INT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_backups_org (org_id, created_at),
  CONSTRAINT fk_backups_org FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS platform_audit (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  admin_id INT UNSIGNED NULL,
  admin_email VARCHAR(190) NULL,
  org_id INT UNSIGNED NULL,
  action VARCHAR(60) NOT NULL,
  detail VARCHAR(500) NULL,
  ip VARCHAR(64) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_audit_org (org_id, created_at),
  KEY idx_audit_time (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
