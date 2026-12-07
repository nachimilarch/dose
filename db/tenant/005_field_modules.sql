-- Call plans, tour plans, RCPA, campaigns, reassignment audit.

CREATE TABLE call_plans (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  doctor_id INT UNSIGNED NOT NULL,
  plan_date DATE NOT NULL,
  created_by INT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_plan (user_id, doctor_id, plan_date),
  KEY idx_plan_date (plan_date),
  CONSTRAINT fk_plan_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_plan_doctor FOREIGN KEY (doctor_id) REFERENCES doctors(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE tour_plans (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  plan_date DATE NOT NULL,
  work_type VARCHAR(40) NOT NULL,
  area VARCHAR(120) NULL,
  note VARCHAR(255) NULL,
  status ENUM('Pending','Approved','Rejected') NOT NULL DEFAULT 'Pending',
  decided_by INT UNSIGNED NULL,
  decided_at DATETIME NULL,
  UNIQUE KEY uq_tour (user_id, plan_date),
  CONSTRAINT fk_tour_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_tour_decider FOREIGN KEY (decided_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Which chemists fill a doctor's prescriptions (used by RCPA).
CREATE TABLE doctor_chemists (
  doctor_id INT UNSIGNED NOT NULL,
  chemist_id INT UNSIGNED NOT NULL,
  PRIMARY KEY (doctor_id, chemist_id),
  KEY idx_dc_chemist (chemist_id),
  CONSTRAINT fk_dc_doctor FOREIGN KEY (doctor_id) REFERENCES doctors(id) ON DELETE CASCADE,
  CONSTRAINT fk_dc_chemist FOREIGN KEY (chemist_id) REFERENCES chemists(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE rcpa_entries (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  entry_date DATE NOT NULL,
  doctor_id INT UNSIGNED NOT NULL,
  chemist_id INT UNSIGNED NOT NULL,
  product_id INT UNSIGNED NOT NULL,
  own_rx INT UNSIGNED NOT NULL DEFAULT 0,
  comp1_name VARCHAR(150) NULL, comp1_company VARCHAR(150) NULL, comp1_rx INT UNSIGNED NOT NULL DEFAULT 0,
  comp2_name VARCHAR(150) NULL, comp2_rx INT UNSIGNED NOT NULL DEFAULT 0,
  comp3_name VARCHAR(150) NULL, comp3_rx INT UNSIGNED NOT NULL DEFAULT 0,
  market_share_pct TINYINT UNSIGNED NOT NULL DEFAULT 0,
  scheme_given VARCHAR(255) NULL,
  remarks VARCHAR(500) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_rcpa_user_date (user_id, entry_date),
  CONSTRAINT fk_rcpa_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT fk_rcpa_doctor FOREIGN KEY (doctor_id) REFERENCES doctors(id),
  CONSTRAINT fk_rcpa_chemist FOREIGN KEY (chemist_id) REFERENCES chemists(id),
  CONSTRAINT fk_rcpa_product FOREIGN KEY (product_id) REFERENCES products(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE campaigns (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(150) NOT NULL,
  description VARCHAR(500) NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  target_categories VARCHAR(200) NULL,        -- comma separated doctor categories; empty = all
  status ENUM('draft','active','closed') NOT NULL DEFAULT 'active',
  created_by INT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE campaign_coverage (
  campaign_id INT UNSIGNED NOT NULL,
  user_id INT UNSIGNED NOT NULL,
  doctor_id INT UNSIGNED NOT NULL,
  done TINYINT(1) NOT NULL DEFAULT 0,
  done_date DATE NULL,
  notes VARCHAR(255) NULL,
  recorded_by INT UNSIGNED NULL,
  PRIMARY KEY (campaign_id, user_id, doctor_id),
  KEY idx_cc_user (user_id),
  CONSTRAINT fk_cc_campaign FOREIGN KEY (campaign_id) REFERENCES campaigns(id) ON DELETE CASCADE,
  CONSTRAINT fk_cc_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_cc_doctor FOREIGN KEY (doctor_id) REFERENCES doctors(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE reassignments (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  from_user_id INT UNSIGNED NOT NULL,
  to_user_id INT UNSIGNED NOT NULL,
  initiated_by INT UNSIGNED NULL,
  reason VARCHAR(255) NULL,
  effective_month DATE NOT NULL,
  moved_json VARCHAR(500) NOT NULL,
  marked_resigned TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_re_from FOREIGN KEY (from_user_id) REFERENCES users(id),
  CONSTRAINT fk_re_to FOREIGN KEY (to_user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
