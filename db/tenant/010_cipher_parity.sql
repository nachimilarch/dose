-- Cipher2.0 parity: automatic 11 PM clock-out is recorded as such; doctors carry the details reps keep (Cipher's doclist).
ALTER TABLE attendance ADD COLUMN auto_clocked_out TINYINT(1) NOT NULL DEFAULT 0;
ALTER TABLE doctors ADD COLUMN added_by INT UNSIGNED NULL;
