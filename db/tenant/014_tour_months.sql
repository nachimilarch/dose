-- Month-level tour plan: a rep fills the month, submits it, the manager approves, and an approved plan is locked
-- (changes need the manager to unlock it). The day rows stay in tour_plans.
CREATE TABLE tour_months (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  month DATE NOT NULL,                                  -- first day of the month
  status ENUM('Draft','Submitted','Approved','Rejected') NOT NULL DEFAULT 'Draft',
  submitted_at DATETIME NULL,
  late TINYINT(1) NOT NULL DEFAULT 0,
  decided_by INT UNSIGNED NULL,
  decided_at DATETIME NULL,
  remarks VARCHAR(255) NULL,
  change_requested TINYINT(1) NOT NULL DEFAULT 0,
  change_reason VARCHAR(255) NULL,
  UNIQUE KEY uq_tour_month (user_id, month),
  CONSTRAINT fk_tm_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_tm_decider FOREIGN KEY (decided_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Day of the month before which next month's plan must be submitted (0 = no deadline). Later submissions are flagged late.
INSERT IGNORE INTO settings (`key`, value) VALUES ('tour_deadline_day', '0');
