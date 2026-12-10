-- Numbered 020: 019 is taken by the handover migration on the same branch.
-- Privacy and compliance records (2026-12-10).
-- consents: append-only log of each person's acknowledgement or withdrawal of a notice (location tracking first).
CREATE TABLE consents (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  purpose VARCHAR(40) NOT NULL,            -- e.g. 'location'
  version VARCHAR(30) NOT NULL,            -- notice version the person saw
  action ENUM('granted','withdrawn') NOT NULL,
  ip VARCHAR(45) NULL,
  user_agent VARCHAR(255) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_consent_user (user_id, purpose, created_at),
  CONSTRAINT fk_consent_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Register of data requests and grievances (access, correction, erasure ...) so each one is answered and on time.
CREATE TABLE privacy_requests (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  subject_kind ENUM('employee','doctor','chemist','other') NOT NULL,
  subject_ref VARCHAR(40) NULL,            -- id of the person in DOSE, when there is one
  subject_name VARCHAR(150) NOT NULL,
  kind ENUM('access','correction','erasure','grievance','withdraw_consent','nomination','other') NOT NULL,
  details TEXT NULL,
  status ENUM('open','in_progress','done','rejected') NOT NULL DEFAULT 'open',
  received_on DATE NOT NULL,
  due_on DATE NOT NULL,
  closed_at DATETIME NULL,
  outcome VARCHAR(500) NULL,
  created_by INT UNSIGNED NULL,
  handled_by INT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_pr_status (status, due_on),
  CONSTRAINT fk_pr_creator FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_pr_handler FOREIGN KEY (handled_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- A doctor whose personal details were erased on request: their visit and sample records stay, without the identity.
ALTER TABLE doctors ADD COLUMN anonymised_at DATETIME NULL;

-- The audit log is read by date and by person.
ALTER TABLE audit_log ADD KEY idx_audit_user (user_id, created_at);
