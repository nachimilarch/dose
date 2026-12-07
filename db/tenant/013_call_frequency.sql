-- How often each class of doctor should be called on in a month (A/B/C by default), with a per-doctor override.
CREATE TABLE call_frequency (
  category VARCHAR(40) NOT NULL PRIMARY KEY,
  visits_per_month TINYINT UNSIGNED NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
INSERT IGNORE INTO call_frequency (category, visits_per_month) VALUES ('A', 4), ('B', 2), ('C', 1);

ALTER TABLE doctors ADD COLUMN visits_per_month TINYINT UNSIGNED NULL;
