-- Unix seconds (API clock) of the last password change. Sessions issued before this stop working.
ALTER TABLE users ADD COLUMN password_changed_at BIGINT UNSIGNED NULL;
