/** Helpers for invoicing, stock and collections. Money is DECIMAL(,2) in the database; arithmetic rounds to paise at each line. */
export const num = (v) => { const n = Number(String(v ?? '').replace(/,/g, '')); return Number.isFinite(n) ? n : 0; };
export const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

export class BookError extends Error {
  constructor(message, status = 400, extra = {}) { super(message); this.status = status; Object.assign(this, extra); }
}

/** Indian financial year of an ISO date: 2026-10-05 -> "2026-27". */
export function fy(iso) {
  const [y, m] = iso.split('-').map(Number);
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}
export const stateOf = (gstin) => (/^\d{2}/.test(gstin || '') ? gstin.slice(0, 2) : null);

/** Runs fn(conn) in a transaction on a tenant pool; BookError and others propagate after rollback. */
export async function tx(db, fn) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const out = await fn(conn);
    await conn.commit();
    return out;
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}

/** Next gap-free number for a named counter (row-locked, so concurrent invoices never share a number). */
export async function nextNumber(conn, name) {
  await conn.query('INSERT INTO counters (name, value) VALUES (?, 0) ON DUPLICATE KEY UPDATE name = name', [name]);
  const [[row]] = await conn.query('SELECT value FROM counters WHERE name = ? FOR UPDATE', [name]);
  await conn.query('UPDATE counters SET value = value + 1 WHERE name = ?', [name]);
  return row.value + 1;
}

export async function sellerInfo(db) {
  const [rows] = await db.query("SELECT `key`, value FROM settings WHERE `key` IN ('company_name','address','phone','email','gst_number','bank_details','invoice_terms','invoice_prefix','dl_number')");
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

/** Price a line from the database values. MRP bills are tax-inclusive (tax is backed out); PTS/PTR add tax on top. */
export function priceLine({ billType, discountPct, rate, qty, gstPct }) {
  const disc = Math.min(Math.max(num(discountPct), 0), 100);
  if (billType === 'MRP') {
    const gross = r2(rate * qty * (1 - disc / 100));
    const taxable = r2(gross / (1 + gstPct / 100));
    return { taxable, gst: r2(gross - taxable) };
  }
  const taxable = r2(rate * qty * (1 - disc / 100));
  return { taxable, gst: r2((taxable * gstPct) / 100) };
}

export const split = (gst, intra) => (intra ? { cgst: r2(gst / 2), sgst: r2(gst - r2(gst / 2)), igst: 0 } : { cgst: 0, sgst: 0, igst: gst });

/** Moves stock for a batch and writes the ledger. delta > 0 = in. Refuses to go below zero unless allowNegative. */
export async function moveStock(conn, { batchId, productId, delta, refType, refNo, date, userId, allowNegative = false, label }) {
  const [[b]] = await conn.query('SELECT id, qty, batch FROM stock_batches WHERE id = ? FOR UPDATE', [batchId]);
  if (!b) throw new BookError('Batch not found', 404);
  if (b.qty + delta < 0 && !allowNegative) throw new BookError(`Not enough stock for ${label || 'batch ' + b.batch}: have ${b.qty}, need ${-delta}`, 409, { shortfall: { batchId, have: b.qty, need: -delta } });
  await conn.query('UPDATE stock_batches SET qty = qty + ? WHERE id = ?', [delta, batchId]);
  if (delta) await conn.query('INSERT INTO stock_ledger (batch_id, product_id, change_type, qty, ref_type, ref_no, entry_date, created_by) VALUES (?,?,?,?,?,?,?,?)',
    [batchId, productId, delta > 0 ? 'IN' : 'OUT', Math.abs(delta), refType, refNo, date, userId]);
}

/** Amount received (approved) per invoice. */
export const PAID_SQL = "COALESCE((SELECT SUM(c.amount) FROM collections c WHERE c.invoice_id = i.id AND c.status = 'Approved'), 0)";
