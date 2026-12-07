-- Email verification and password reset.
ALTER TABLE user_directory ADD COLUMN email_verified_at DATETIME NULL;

-- One-time links. Only a SHA-256 hash of the token is stored, so a database leak cannot be used to reset passwords.
CREATE TABLE IF NOT EXISTS auth_tokens (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  org_id INT UNSIGNED NOT NULL,
  username VARCHAR(50) NOT NULL,
  purpose ENUM('verify_email','reset_password') NOT NULL,
  email VARCHAR(190) NULL,
  token_hash CHAR(64) NOT NULL,
  expires_at DATETIME NOT NULL,
  used_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_token_hash (token_hash),
  KEY idx_tok_user (org_id, username, purpose),
  CONSTRAINT fk_tok_org FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
