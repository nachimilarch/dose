-- Chemist and stockist call reports (with the same clinic-style location check as doctor calls) and per-chemist orders
-- that feed secondary sales and target achievement.

ALTER TABLE chemists
  ADD COLUMN latitude DECIMAL(10,7) NULL,
  ADD COLUMN longitude DECIMAL(10,7) NULL,
  ADD COLUMN location_set_by INT UNSIGNED NULL,
  ADD COLUMN location_set_at DATETIME NULL;

CREATE TABLE chemist_visits (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  chemist_id INT UNSIGNED NOT NULL,
  visit_date DATE NOT NULL,
  visit_time TIME NULL,
  outcome VARCHAR(255) NULL,
  latitude DECIMAL(10,7) NULL,
  longitude DECIMAL(10,7) NULL,
  distance_m INT UNSIGNED NULL,
  accuracy_m INT UNSIGNED NULL,
  client_ref VARCHAR(40) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_cv_day (user_id, chemist_id, visit_date),
  UNIQUE KEY uq_cv_ref (user_id, client_ref),
  KEY idx_cv_chemist (chemist_id, visit_date),
  CONSTRAINT fk_cv_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT fk_cv_chemist FOREIGN KEY (chemist_id) REFERENCES chemists(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- An order taken from a chemist, optionally to be supplied through a stockist (a chemist whose type is "stockist").
CREATE TABLE chemist_orders (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  chemist_id INT UNSIGNED NOT NULL,
  stockist_id INT UNSIGNED NULL,
  chemist_visit_id BIGINT UNSIGNED NULL,
  order_date DATE NOT NULL,
  status ENUM('Placed','Cancelled') NOT NULL DEFAULT 'Placed',
  total_value DECIMAL(14,2) NOT NULL DEFAULT 0,
  note VARCHAR(255) NULL,
  client_ref VARCHAR(40) NULL,
  cancelled_by INT UNSIGNED NULL,
  cancelled_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_co_ref (user_id, client_ref),
  KEY idx_co_user_date (user_id, order_date),
  KEY idx_co_chemist (chemist_id, order_date),
  KEY idx_co_stockist (stockist_id),
  CONSTRAINT fk_co_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT fk_co_chemist FOREIGN KEY (chemist_id) REFERENCES chemists(id),
  CONSTRAINT fk_co_stockist FOREIGN KEY (stockist_id) REFERENCES chemists(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE chemist_order_lines (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  order_id INT UNSIGNED NOT NULL,
  product_id INT UNSIGNED NOT NULL,
  qty INT UNSIGNED NOT NULL,                 -- paid units
  free_qty INT UNSIGNED NOT NULL DEFAULT 0,  -- scheme units given free (not counted as sales value)
  rate DECIMAL(12,2) NOT NULL,
  value DECIMAL(14,2) NOT NULL,
  scheme VARCHAR(120) NULL,
  KEY idx_col_order (order_id),
  KEY idx_col_product (product_id),
  CONSTRAINT fk_col_order FOREIGN KEY (order_id) REFERENCES chemist_orders(id) ON DELETE CASCADE,
  CONSTRAINT fk_col_product FOREIGN KEY (product_id) REFERENCES products(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Secondary-sales rows that came from an order (removed again if the order is cancelled).
ALTER TABLE secondary_sales ADD COLUMN order_id INT UNSIGNED NULL, ADD KEY idx_ss_order (order_id);
