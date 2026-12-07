-- Cipher2.0 doctor-call flow: plan -> detail -> geofence check -> report.

-- Who pinned the clinic location, and when (the first visit pins it; later visits are checked against it).
ALTER TABLE doctors
  ADD COLUMN location_set_by INT UNSIGNED NULL AFTER longitude,
  ADD COLUMN location_set_at DATETIME NULL AFTER location_set_by;

-- How the report passed the geofence, and which plan it closed.
ALTER TABLE dcr_visits
  ADD COLUMN plan_id INT UNSIGNED NULL AFTER doctor_id,
  ADD COLUMN distance_m INT UNSIGNED NULL AFTER longitude,
  ADD COLUMN accuracy_m INT UNSIGNED NULL AFTER distance_m,
  ADD KEY idx_dcr_doctor_day (doctor_id, user_id, visit_date);

-- Products detailed during the call (in the order shown).
CREATE TABLE dcr_visit_products (
  visit_id BIGINT UNSIGNED NOT NULL,
  product_id INT UNSIGNED NOT NULL,
  position SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (visit_id, product_id),
  CONSTRAINT fk_dvp_visit FOREIGN KEY (visit_id) REFERENCES dcr_visits(id) ON DELETE CASCADE,
  CONSTRAINT fk_dvp_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Which doctor specialities a product is detailed to (Cipher2.0's category -> products map).
-- A product with no rows here is detailed to every doctor.
ALTER TABLE products ADD COLUMN detailing_order INT NOT NULL DEFAULT 0 AFTER mrp;
CREATE TABLE detailing_specialities (
  product_id INT UNSIGNED NOT NULL,
  speciality VARCHAR(80) NOT NULL,
  PRIMARY KEY (product_id, speciality),
  KEY idx_ds_speciality (speciality),
  CONSTRAINT fk_ds_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT IGNORE INTO settings (`key`, value) VALUES ('geofence_radius_m', '100');
