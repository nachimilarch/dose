-- A handover record outlives the successor: when that person is removed the record stays and their id is cleared.
ALTER TABLE reassignments MODIFY to_user_id INT UNSIGNED NULL;
