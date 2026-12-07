-- Offline-safe visit submission: the mobile app tags each queued visit with a client-generated id,
-- so a retried upload can never create a duplicate.
ALTER TABLE dcr_visits
  ADD COLUMN client_ref VARCHAR(40) NULL AFTER outcome,
  ADD UNIQUE KEY uq_dcr_client_ref (user_id, client_ref);

ALTER TABLE expenses
  ADD COLUMN decided_at DATETIME NULL AFTER decided_by;

ALTER TABLE leaves
  ADD COLUMN decided_by INT UNSIGNED NULL,
  ADD COLUMN decided_at DATETIME NULL,
  ADD CONSTRAINT fk_leave_decider FOREIGN KEY (decided_by) REFERENCES users(id) ON DELETE SET NULL;
