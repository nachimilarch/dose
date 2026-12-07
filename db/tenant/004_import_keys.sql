-- Lets a company's own ID for a doctor or chemist be used to re-import the same sheet without duplicates.
ALTER TABLE doctors ADD COLUMN code VARCHAR(30) NULL AFTER id, ADD UNIQUE KEY uq_doctors_code (code);
