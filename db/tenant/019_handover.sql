-- Full handover: a leaver's past work can move to their successor. Every moved row is listed, so the person who
-- originally recorded it can always be traced (and the move could be undone by hand).
ALTER TABLE reassignments
  MODIFY moved_json TEXT NOT NULL,
  ADD COLUMN history_moved TINYINT(1) NOT NULL DEFAULT 0 AFTER marked_resigned,
  ADD COLUMN personal_moved TINYINT(1) NOT NULL DEFAULT 0 AFTER history_moved,
  ADD COLUMN successor_created TINYINT(1) NOT NULL DEFAULT 0 AFTER personal_moved;

CREATE TABLE reassignment_rows (
  reassignment_id INT UNSIGNED NOT NULL,
  tbl VARCHAR(40) NOT NULL,
  row_key VARCHAR(64) NOT NULL,
  PRIMARY KEY (reassignment_id, tbl, row_key),
  CONSTRAINT fk_rr_reassignment FOREIGN KEY (reassignment_id) REFERENCES reassignments(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
