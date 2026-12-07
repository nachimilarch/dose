-- Area / region / zone roll-ups and a simple incentive calculation.
ALTER TABLE users
  ADD COLUMN area VARCHAR(80) NULL,
  ADD COLUMN region VARCHAR(80) NULL,
  ADD COLUMN zone VARCHAR(80) NULL;

-- Incentive slabs: the highest slab whose minimum the rep's target achievement reaches decides the rate paid on their achieved sales,
-- plus an optional fixed amount. No slabs means no incentive is calculated.
CREATE TABLE incentive_slabs (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  min_pct DECIMAL(6,2) NOT NULL,
  rate_pct DECIMAL(5,2) NOT NULL DEFAULT 0,
  fixed_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
  UNIQUE KEY uq_slab_min (min_pct)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
