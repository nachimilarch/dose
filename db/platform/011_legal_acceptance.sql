-- Which version of the Terms and Privacy Policy each company's admin accepted at sign-up (2026-12-10).
CREATE TABLE IF NOT EXISTS legal_acceptances (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  org_id INT UNSIGNED NOT NULL,
  username VARCHAR(50) NOT NULL,
  document VARCHAR(30) NOT NULL,           -- 'terms', 'privacy', 'dpa'
  version VARCHAR(30) NOT NULL,
  ip VARCHAR(45) NULL,
  accepted_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_la_org (org_id, document),
  CONSTRAINT fk_la_org FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
