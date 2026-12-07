-- Distribution: parties, batch stock, purchases, GST invoices, credit/debit notes, collections, secondary sales.

CREATE TABLE parties (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  type ENUM('customer','vendor') NOT NULL,
  name VARCHAR(150) NOT NULL,
  gstin VARCHAR(20) NULL,
  address VARCHAR(255) NULL,
  state_code CHAR(2) NULL,                 -- first two digits of GSTIN
  phone VARCHAR(20) NULL,
  dl_number VARCHAR(40) NULL,
  credit_days SMALLINT UNSIGNED NOT NULL DEFAULT 30,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_party (type, name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE counters (
  name VARCHAR(60) NOT NULL PRIMARY KEY,
  value INT UNSIGNED NOT NULL DEFAULT 0
) ENGINE=InnoDB;

CREATE TABLE stock_batches (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  product_id INT UNSIGNED NOT NULL,
  batch VARCHAR(50) NOT NULL,
  expiry DATE NULL,
  qty INT NOT NULL DEFAULT 0,
  cost DECIMAL(12,2) NULL,
  pts DECIMAL(12,2) NULL, ptr DECIMAL(12,2) NULL, mrp DECIMAL(12,2) NULL,   -- batch prices; fall back to the product's
  UNIQUE KEY uq_batch (product_id, batch),
  CONSTRAINT fk_sb_product FOREIGN KEY (product_id) REFERENCES products(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE stock_ledger (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  batch_id INT UNSIGNED NOT NULL,
  product_id INT UNSIGNED NOT NULL,
  change_type ENUM('IN','OUT') NOT NULL,
  qty INT UNSIGNED NOT NULL,
  ref_type VARCHAR(20) NOT NULL,           -- PURCHASE, INVOICE, CREDIT_NOTE, DEBIT_NOTE, ADJUST, CANCEL
  ref_no VARCHAR(40) NULL,
  entry_date DATE NOT NULL,
  created_by INT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_sl_batch (batch_id), KEY idx_sl_ref (ref_type, ref_no), KEY idx_sl_date (entry_date),
  CONSTRAINT fk_sl_batch FOREIGN KEY (batch_id) REFERENCES stock_batches(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE purchases (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  vendor_id INT UNSIGNED NOT NULL,
  bill_no VARCHAR(40) NOT NULL,
  bill_date DATE NOT NULL,
  total DECIMAL(14,2) NOT NULL DEFAULT 0,
  created_by INT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_purchase (vendor_id, bill_no),
  CONSTRAINT fk_pu_vendor FOREIGN KEY (vendor_id) REFERENCES parties(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE purchase_lines (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  purchase_id INT UNSIGNED NOT NULL,
  batch_id INT UNSIGNED NOT NULL,
  product_id INT UNSIGNED NOT NULL,
  qty INT UNSIGNED NOT NULL,
  cost DECIMAL(12,2) NOT NULL,
  CONSTRAINT fk_pl_purchase FOREIGN KEY (purchase_id) REFERENCES purchases(id) ON DELETE CASCADE,
  CONSTRAINT fk_pl_batch FOREIGN KEY (batch_id) REFERENCES stock_batches(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE invoices (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  invoice_no VARCHAR(40) NOT NULL,
  invoice_date DATE NOT NULL,
  party_id INT UNSIGNED NOT NULL,
  bill_type ENUM('PTS','PTR','MRP') NOT NULL DEFAULT 'PTS',
  discount_pct DECIMAL(5,2) NOT NULL DEFAULT 0,
  intra_state TINYINT(1) NOT NULL DEFAULT 1,
  taxable DECIMAL(14,2) NOT NULL,
  gst DECIMAL(14,2) NOT NULL,
  round_off DECIMAL(5,2) NOT NULL DEFAULT 0,
  grand DECIMAL(14,2) NOT NULL,
  notes VARCHAR(400) NULL,
  status ENUM('active','cancelled') NOT NULL DEFAULT 'active',
  cancelled_at DATETIME NULL,
  created_by INT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_invoice_no (invoice_no),
  KEY idx_inv_date (invoice_date), KEY idx_inv_party (party_id),
  CONSTRAINT fk_inv_party FOREIGN KEY (party_id) REFERENCES parties(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE invoice_lines (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  invoice_id INT UNSIGNED NOT NULL,
  batch_id INT UNSIGNED NOT NULL,
  product_id INT UNSIGNED NOT NULL,
  product_name VARCHAR(150) NOT NULL,
  batch VARCHAR(50) NOT NULL,
  expiry DATE NULL,
  hsn VARCHAR(20) NULL,
  qty INT UNSIGNED NOT NULL,
  free_qty INT UNSIGNED NOT NULL DEFAULT 0,
  rate DECIMAL(12,2) NOT NULL,
  mrp DECIMAL(12,2) NULL,
  gst_pct DECIMAL(5,2) NOT NULL,
  taxable DECIMAL(14,2) NOT NULL,
  gst_amt DECIMAL(14,2) NOT NULL,
  KEY idx_il_invoice (invoice_id),
  CONSTRAINT fk_il_invoice FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE CASCADE,
  CONSTRAINT fk_il_batch FOREIGN KEY (batch_id) REFERENCES stock_batches(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Credit notes (customer returns, stock back in) and debit notes (returns to a vendor, stock out).
CREATE TABLE trade_notes (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kind ENUM('CN','DN') NOT NULL,
  note_no VARCHAR(40) NOT NULL,
  note_date DATE NOT NULL,
  party_id INT UNSIGNED NOT NULL,
  intra_state TINYINT(1) NOT NULL DEFAULT 1,
  taxable DECIMAL(14,2) NOT NULL,
  gst DECIMAL(14,2) NOT NULL,
  total DECIMAL(14,2) NOT NULL,
  remarks VARCHAR(255) NULL,
  created_by INT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_note_no (note_no),
  CONSTRAINT fk_tn_party FOREIGN KEY (party_id) REFERENCES parties(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE trade_note_lines (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  note_id INT UNSIGNED NOT NULL,
  batch_id INT UNSIGNED NOT NULL,
  product_id INT UNSIGNED NOT NULL,
  product_name VARCHAR(150) NOT NULL,
  batch VARCHAR(50) NOT NULL,
  qty INT UNSIGNED NOT NULL,
  rate DECIMAL(12,2) NOT NULL,
  gst_pct DECIMAL(5,2) NOT NULL,
  taxable DECIMAL(14,2) NOT NULL,
  gst_amt DECIMAL(14,2) NOT NULL,
  CONSTRAINT fk_tnl_note FOREIGN KEY (note_id) REFERENCES trade_notes(id) ON DELETE CASCADE,
  CONSTRAINT fk_tnl_batch FOREIGN KEY (batch_id) REFERENCES stock_batches(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Money received against invoices. Field staff record "Pending"; an admin approves (or records directly as Approved).
CREATE TABLE collections (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  invoice_id INT UNSIGNED NOT NULL,
  party_id INT UNSIGNED NOT NULL,
  amount DECIMAL(14,2) NOT NULL,
  mode ENUM('Cash','Cheque','UPI','Bank Transfer','Other') NOT NULL DEFAULT 'Cash',
  reference VARCHAR(60) NULL,
  pay_date DATE NOT NULL,
  status ENUM('Pending','Approved','Rejected') NOT NULL DEFAULT 'Pending',
  recorded_by INT UNSIGNED NULL,
  decided_by INT UNSIGNED NULL,
  decided_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_col_invoice (invoice_id), KEY idx_col_party (party_id),
  CONSTRAINT fk_col_invoice FOREIGN KEY (invoice_id) REFERENCES invoices(id),
  CONSTRAINT fk_col_party FOREIGN KEY (party_id) REFERENCES parties(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Stockist-reported secondary sales per rep and product; they feed the achieved figures on targets.
CREATE TABLE secondary_sales (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  product_id INT UNSIGNED NOT NULL,
  sale_date DATE NOT NULL,
  qty INT UNSIGNED NOT NULL,
  value DECIMAL(14,2) NOT NULL DEFAULT 0,
  created_by INT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_ss_user_month (user_id, sale_date),
  CONSTRAINT fk_ss_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_ss_product FOREIGN KEY (product_id) REFERENCES products(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
