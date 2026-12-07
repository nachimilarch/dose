-- PF / ESI / TDS on payslips. Off for everyone until HR switches it on per employee, so existing payslips are unchanged.
ALTER TABLE employee_profiles
  ADD COLUMN pf_applicable TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN esi_applicable TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN tds_monthly DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN uan VARCHAR(20) NULL,
  ADD COLUMN esi_no VARCHAR(20) NULL;
