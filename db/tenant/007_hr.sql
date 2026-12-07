-- HR: salary structures, ex-station allowances, payslips, attendance corrections.

ALTER TABLE doctors ADD COLUMN ex_station TINYINT(1) NOT NULL DEFAULT 0 AFTER hq;

CREATE TABLE employee_profiles (
  user_id INT UNSIGNED NOT NULL PRIMARY KEY,
  emp_code VARCHAR(30) NULL,
  doj DATE NULL,
  hq VARCHAR(80) NULL,
  bank_name VARCHAR(80) NULL,
  account_no VARCHAR(30) NULL,
  pan VARCHAR(12) NULL,
  basic DECIMAL(12,2) NOT NULL DEFAULT 0,
  hra DECIMAL(12,2) NOT NULL DEFAULT 0,
  special_allowance DECIMAL(12,2) NOT NULL DEFAULT 0,
  conveyance DECIMAL(12,2) NOT NULL DEFAULT 0,
  da_per_day DECIMAL(10,2) NOT NULL DEFAULT 0,       -- daily allowance paid for every day reported
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_emp_code (emp_code),
  CONSTRAINT fk_ep_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Distance and rate for ex-station days, by the doctor's HQ. scope_user_id 0 = everyone; a person's own row overrides.
CREATE TABLE exstation_rates (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  scope_user_id INT UNSIGNED NOT NULL DEFAULT 0,
  area VARCHAR(80) NOT NULL,
  distance_km DECIMAL(8,2) NOT NULL,
  cost_per_km DECIMAL(8,2) NOT NULL,
  UNIQUE KEY uq_exrate (scope_user_id, area)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE payslip_adjustments (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  month DATE NOT NULL,                                -- first day of the month
  kind ENUM('arrear','deduction') NOT NULL,
  label VARCHAR(60) NOT NULL,
  amount DECIMAL(12,2) NOT NULL,
  reference VARCHAR(100) NULL,
  created_by INT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_pa_user_month (user_id, month),
  CONSTRAINT fk_pa_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE payslips (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  month DATE NOT NULL,
  net_pay DECIMAL(12,2) NOT NULL,
  snapshot TEXT NOT NULL,                             -- the full computed payslip as issued (JSON), so later changes never rewrite history
  issued_by INT UNSIGNED NULL,
  issued_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_payslip (user_id, month),
  CONSTRAINT fk_ps_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- A person asks for a missed or wrong attendance day to be corrected; their manager decides.
CREATE TABLE attendance_queries (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  work_date DATE NOT NULL,
  work_type VARCHAR(40) NOT NULL DEFAULT 'Field Work',
  reason VARCHAR(255) NOT NULL,
  status ENUM('Pending','Approved','Rejected') NOT NULL DEFAULT 'Pending',
  decided_by INT UNSIGNED NULL,
  decided_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_aq (user_id, work_date),
  CONSTRAINT fk_aq_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
