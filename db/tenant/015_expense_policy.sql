-- Automatic TA/DA, bill photos and limits by grade. Grades follow the person's role: L1 field executive, L2 area manager, L3 regional manager.
CREATE TABLE expense_grades (
  role ENUM('L1','L2','L3') NOT NULL PRIMARY KEY,
  da_hq DECIMAL(10,2) NOT NULL DEFAULT 0,             -- daily allowance on a headquarters day
  da_exstation DECIMAL(10,2) NOT NULL DEFAULT 0,      -- daily allowance on a day with an ex-station call
  ta_per_km DECIMAL(8,2) NOT NULL DEFAULT 0,          -- travel allowance per km travelled (GPS distance of the day)
  lodging_limit DECIMAL(10,2) NULL,                   -- most claimable per day; NULL = no limit
  food_limit DECIMAL(10,2) NULL,
  daily_limit DECIMAL(10,2) NULL,                     -- most claimable per day in total
  bill_required_above DECIMAL(10,2) NULL              -- a bill photo is needed above this amount; NULL = never
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
INSERT IGNORE INTO expense_grades (role) VALUES ('L1'), ('L2'), ('L3');

ALTER TABLE expenses
  ADD COLUMN attachment_path VARCHAR(255) NULL,
  ADD COLUMN attachment_mime VARCHAR(60) NULL,
  ADD COLUMN auto_kind ENUM('DA','TA') NULL,
  ADD COLUMN km DECIMAL(8,2) NULL,
  ADD UNIQUE KEY uq_exp_auto (user_id, expense_date, auto_kind);
