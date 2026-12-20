-- Products the rep chose to detail to each doctor (2026-12-20).
-- The first call to a doctor starts with nothing ticked; the products ticked when the call is reported are stored here
-- and come back ticked on the next call to the same doctor, whoever reports it. Each company has its own database, so
-- the memory is per company and per doctor. Reporting a call with a different selection replaces the stored set.
CREATE TABLE doctor_detail_picks (
  doctor_id INT UNSIGNED NOT NULL,
  product_id INT UNSIGNED NOT NULL,
  position SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  updated_by INT UNSIGNED NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (doctor_id, product_id),
  CONSTRAINT fk_ddp_doctor FOREIGN KEY (doctor_id) REFERENCES doctors(id) ON DELETE CASCADE,
  CONSTRAINT fk_ddp_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
