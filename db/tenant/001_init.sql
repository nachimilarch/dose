-- Tenant template v1: the structure every company's private database starts with.
-- Cleaned-up equivalent of Milarch's Cipher core: real primary keys, foreign keys,
-- DECIMAL money, DATE columns, one user id instead of name strings.

CREATE TABLE IF NOT EXISTS _migrations (
  version INT NOT NULL PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- Company profile & branding as key/value (company_name, logo_path, primary_color, gst_number ...)
CREATE TABLE settings (
  `key` VARCHAR(60) NOT NULL PRIMARY KEY,
  value TEXT NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Roles keep Cipher's meaning: L1 executive, L2 area manager, L3 regional manager, admin.
CREATE TABLE users (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(50) NOT NULL,
  password_hash VARCHAR(100) NOT NULL,
  full_name VARCHAR(100) NOT NULL,
  designation VARCHAR(80) NULL,
  role ENUM('admin','L3','L2','L1') NOT NULL DEFAULT 'L1',
  email VARCHAR(190) NULL,
  phone VARCHAR(20) NULL,
  status ENUM('active','inactive','resigned') NOT NULL DEFAULT 'active',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_users_username (username)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- A person can report to several managers (replaces the comma-separated manager_id string).
CREATE TABLE user_managers (
  user_id INT UNSIGNED NOT NULL,
  manager_id INT UNSIGNED NOT NULL,
  PRIMARY KEY (user_id, manager_id),
  KEY idx_um_manager (manager_id),
  CONSTRAINT fk_um_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_um_mgr FOREIGN KEY (manager_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE doctors (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  category VARCHAR(40) NULL,            -- e.g. A / B / C class
  speciality VARCHAR(80) NULL,
  area VARCHAR(80) NULL,
  hq VARCHAR(80) NULL,
  address VARCHAR(255) NULL,
  latitude DECIMAL(10,7) NULL,
  longitude DECIMAL(10,7) NULL,
  phone VARCHAR(20) NULL,
  birthday DATE NULL,
  anniversary DATE NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_doctors_area (area)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Which executive covers which doctor (a doctor may be shared by several people).
CREATE TABLE doctor_assignments (
  doctor_id INT UNSIGNED NOT NULL,
  user_id INT UNSIGNED NOT NULL,
  PRIMARY KEY (doctor_id, user_id),
  KEY idx_da_user (user_id),
  CONSTRAINT fk_da_doctor FOREIGN KEY (doctor_id) REFERENCES doctors(id) ON DELETE CASCADE,
  CONSTRAINT fk_da_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE chemists (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(30) NULL,
  name VARCHAR(150) NOT NULL,
  address VARCHAR(255) NULL,
  phone VARCHAR(20) NULL,
  dl_number VARCHAR(40) NULL,
  gst_number VARCHAR(20) NULL,
  type VARCHAR(40) NULL,                -- retailer / stockist ...
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  UNIQUE KEY uq_chemists_code (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE chemist_assignments (
  chemist_id INT UNSIGNED NOT NULL,
  user_id INT UNSIGNED NOT NULL,
  PRIMARY KEY (chemist_id, user_id),
  KEY idx_ca_user (user_id),
  CONSTRAINT fk_ca_chemist FOREIGN KEY (chemist_id) REFERENCES chemists(id) ON DELETE CASCADE,
  CONSTRAINT fk_ca_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE products (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(40) NOT NULL,
  name VARCHAR(150) NOT NULL,
  packaging VARCHAR(40) NULL,
  hsn_code VARCHAR(20) NULL,
  gst_percent DECIMAL(5,2) NULL,
  pts DECIMAL(12,2) NULL,               -- price to stockist
  ptr DECIMAL(12,2) NULL,               -- price to retailer
  mrp DECIMAL(12,2) NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_products_code (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Detailing slides/images the company uploads per product. Files live in per-company storage.
CREATE TABLE detailing_assets (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  product_id INT UNSIGNED NOT NULL,
  file_path VARCHAR(255) NOT NULL,      -- relative to the company's storage root; never user-supplied
  original_name VARCHAR(200) NULL,
  mime_type VARCHAR(60) NOT NULL,
  size_bytes INT UNSIGNED NOT NULL,
  sort_order INT NOT NULL DEFAULT 0,
  uploaded_by INT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_detailing_product (product_id, sort_order),
  CONSTRAINT fk_detailing_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
  CONSTRAINT fk_detailing_user FOREIGN KEY (uploaded_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Daily call report: one row per doctor visit.
CREATE TABLE dcr_visits (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  doctor_id INT UNSIGNED NOT NULL,
  visit_date DATE NOT NULL,
  visit_time TIME NULL,
  work_type VARCHAR(40) NULL,
  joint_work_user_id INT UNSIGNED NULL,
  outcome VARCHAR(255) NULL,
  latitude DECIMAL(10,7) NULL,
  longitude DECIMAL(10,7) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_dcr_user_date (user_id, visit_date),
  KEY idx_dcr_doctor (doctor_id),
  CONSTRAINT fk_dcr_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT fk_dcr_doctor FOREIGN KEY (doctor_id) REFERENCES doctors(id),
  CONSTRAINT fk_dcr_joint FOREIGN KEY (joint_work_user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE attendance (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  work_date DATE NOT NULL,
  work_type VARCHAR(40) NULL,
  clock_in_at DATETIME NULL,
  clock_out_at DATETIME NULL,
  clock_in_lat DECIMAL(10,7) NULL,
  clock_in_lng DECIMAL(10,7) NULL,
  clock_out_lat DECIMAL(10,7) NULL,
  clock_out_lng DECIMAL(10,7) NULL,
  total_distance_km DECIMAL(10,2) NOT NULL DEFAULT 0,
  status ENUM('Present','Absent','Half Day','Leave') NOT NULL DEFAULT 'Present',
  UNIQUE KEY uq_att_user_date (user_id, work_date),
  CONSTRAINT fk_att_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE location_pings (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  attendance_id BIGINT UNSIGNED NULL,
  latitude DECIMAL(10,7) NOT NULL,
  longitude DECIMAL(10,7) NOT NULL,
  accuracy_m FLOAT NULL,
  battery_pct TINYINT UNSIGNED NULL,
  recorded_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_ping_user_time (user_id, recorded_at),
  CONSTRAINT fk_ping_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Monthly targets and achievements per executive per product (month = first day of month).
CREATE TABLE targets (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  product_id INT UNSIGNED NOT NULL,
  month DATE NOT NULL,
  target_qty INT UNSIGNED NOT NULL DEFAULT 0,
  target_value DECIMAL(14,2) NOT NULL DEFAULT 0,
  achieved_qty INT UNSIGNED NOT NULL DEFAULT 0,
  achieved_value DECIMAL(14,2) NOT NULL DEFAULT 0,
  UNIQUE KEY uq_target (user_id, product_id, month),
  CONSTRAINT fk_tgt_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_tgt_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE expenses (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  expense_date DATE NOT NULL,
  category VARCHAR(80) NOT NULL,
  amount DECIMAL(12,2) NOT NULL,
  description VARCHAR(255) NULL,
  status ENUM('Pending','Approved','Rejected') NOT NULL DEFAULT 'Pending',
  decided_by INT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_exp_user_date (user_id, expense_date),
  CONSTRAINT fk_exp_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT fk_exp_decider FOREIGN KEY (decided_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE leaves (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  from_date DATE NOT NULL,
  to_date DATE NOT NULL,
  leave_type VARCHAR(40) NOT NULL,
  reason VARCHAR(255) NULL,
  days DECIMAL(4,1) NOT NULL,
  status ENUM('Pending','Approved','Rejected') NOT NULL DEFAULT 'Pending',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_leave_user (user_id),
  CONSTRAINT fk_leave_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE holidays (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  holiday_date DATE NOT NULL,
  title VARCHAR(100) NOT NULL,
  UNIQUE KEY uq_holiday_date (holiday_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- History of bulk uploads (products, doctors ...) with per-row problems for the admin to fix.
CREATE TABLE import_jobs (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kind VARCHAR(30) NOT NULL,
  file_name VARCHAR(200) NULL,
  status ENUM('previewed','committed','failed') NOT NULL,
  total_rows INT UNSIGNED NOT NULL DEFAULT 0,
  valid_rows INT UNSIGNED NOT NULL DEFAULT 0,
  inserted_rows INT UNSIGNED NOT NULL DEFAULT 0,
  updated_rows INT UNSIGNED NOT NULL DEFAULT 0,
  errors TEXT NULL,                       -- JSON array of {row, message}
  created_by INT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_import_user FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE audit_log (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NULL,
  action VARCHAR(60) NOT NULL,
  entity VARCHAR(40) NULL,
  entity_id VARCHAR(40) NULL,
  meta TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_audit_time (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
