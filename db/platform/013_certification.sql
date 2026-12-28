-- Certification hardening (2026-12-28).
-- A signed-out token stops working at once instead of living until it expires. Only a hash of the token is kept, and only until then.
CREATE TABLE revoked_sessions (
  token_hash CHAR(64) NOT NULL PRIMARY KEY,
  expires_at BIGINT UNSIGNED NOT NULL,       -- unix seconds
  KEY idx_rs_expires (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Security incident register, with who has to be told and by when (CERT-In directions 2022, DPDP Rules 2025).
CREATE TABLE incidents (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  title VARCHAR(200) NOT NULL,
  severity ENUM('low','medium','high','critical') NOT NULL,
  noticed_at DATETIME NOT NULL,              -- every deadline counts from here
  what_happened TEXT NOT NULL,
  affected VARCHAR(1000) NULL,               -- companies, people and kinds of data reached
  certin ENUM('pending','done','not_needed') NOT NULL DEFAULT 'pending',
  certin_at DATETIME NULL,
  customers ENUM('pending','done','not_needed') NOT NULL DEFAULT 'pending',
  customers_at DATETIME NULL,
  board ENUM('pending','done','not_needed') NOT NULL DEFAULT 'pending',
  board_at DATETIME NULL,
  reference VARCHAR(200) NULL,               -- CERT-In or Board reference numbers
  root_cause TEXT NULL,
  actions TEXT NULL,
  contained_at DATETIME NULL,
  closed_at DATETIME NULL,
  created_by VARCHAR(190) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- When a backup was last restored into a spare database and compared (scripts/restore-drill.js).
ALTER TABLE backups ADD COLUMN drilled_at DATETIME NULL, ADD COLUMN drill_result VARCHAR(500) NULL;
