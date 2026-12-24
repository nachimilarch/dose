import { BookError } from './books.js';

// Uniform Code for Pharmaceutical Marketing Practices 2024, clause 5.1: at most 12 sample packs of a drug per practitioner per year,
// samples worth at most 2% of domestic sales, and brand reminders worth at most Rs 1,000 each.
export const SAMPLE_PACKS_PER_YEAR = 12;
export const REMINDER_MAX_VALUE = 1000;
export const SAMPLE_SALES_PCT = 2;

/** First and last day of the April-to-March year holding an ISO date (or of the year starting in `startYear`). */
export function fyRange(isoOrYear) {
  let y = isoOrYear;
  if (typeof isoOrYear === 'string') { const [yy, m] = isoOrYear.split('-').map(Number); y = m >= 4 ? yy : yy - 1; }
  return { startYear: y, from: `${y}-04-01`, to: `${y + 1}-03-31`, label: `${y}-${String((y + 1) % 100).padStart(2, '0')}` };
}

// Packs of the same product count together, whatever the pack is called; a sample not linked to a product counts by itself.
export const DRUG_KEY = "COALESCE(CONCAT('p', i.product_id), CONCAT('i', i.id))";

/** Packs of each drug this doctor has had this year, from everyone in the company: Map(drugKey -> qty). */
export async function samplesThisYear(db, doctorId, date) {
  const y = fyRange(date);
  const [rows] = await db.query(
    `SELECT ${DRUG_KEY} AS k, SUM(x.qty) AS qty FROM dcr_visit_items x JOIN dcr_visits v ON v.id = x.visit_id JOIN items i ON i.id = x.item_id
      WHERE v.doctor_id = ? AND i.kind = 'sample' AND v.visit_date BETWEEN ? AND ? GROUP BY k`, [doctorId, y.from, y.to]);
  return new Map(rows.map((r) => [r.k, Number(r.qty)]));
}

export async function sampleLimitMode(db) {
  const [[r]] = await db.query("SELECT value FROM settings WHERE `key` = 'sample_limit_mode'");
  return ['off', 'warn', 'block'].includes(r?.value) ? r.value : 'warn';
}

/** Checks a call's samples against the yearly limit, before they are saved. Returns warnings, or refuses in "block" mode. */
export async function checkSampleLimit(conn, doctorId, date, qtyByItem) {
  const mode = await sampleLimitMode(conn);
  if (mode === 'off' || !qtyByItem.size) return [];
  const [items] = await conn.query(`SELECT i.id, i.name, ${DRUG_KEY} AS k FROM items i WHERE i.id IN (?) AND i.kind = 'sample'`, [[...qtyByItem.keys()]]);
  if (!items.length) return [];
  if (mode === 'block') await conn.query('SELECT id FROM doctors WHERE id = ? FOR UPDATE', [doctorId]); // two reps at once cannot both slip under the limit
  const had = await samplesThisYear(conn, doctorId, date);
  const drugs = new Map();
  for (const it of items) {
    const d = drugs.get(it.k) || { names: [], qty: 0 };
    d.names.push(it.name); d.qty += qtyByItem.get(it.id); drugs.set(it.k, d);
  }
  const over = [...drugs].filter(([k, d]) => (had.get(k) || 0) + d.qty > SAMPLE_PACKS_PER_YEAR)
    .map(([k, d]) => `${d.names.join(', ')}: ${had.get(k) || 0} packs already given this year, ${d.qty} more goes over the UCPMP limit of ${SAMPLE_PACKS_PER_YEAR} per doctor.`);
  if (over.length && mode === 'block') throw new BookError(over.join(' '), 409, { code: 'SAMPLE_LIMIT' });
  return over;
}
