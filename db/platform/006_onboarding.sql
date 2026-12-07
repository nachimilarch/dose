-- A new company first goes through setup (products, detailing, team, doctors); the 30-day free trial starts only after that.
ALTER TABLE subscriptions
  MODIFY status ENUM('setup','trialing','active','past_due','canceled','expired') NOT NULL DEFAULT 'trialing',
  ADD COLUMN setup_completed_at DATETIME NULL;
UPDATE subscriptions SET setup_completed_at = created_at WHERE setup_completed_at IS NULL;
