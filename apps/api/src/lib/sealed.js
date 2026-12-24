import { encrypt, decrypt } from '../crypto.js';

// Identity and bank numbers (PAN, bank account, UAN, ESI) are stored encrypted, so a copied database does not reveal them.
// Values written before sealing existed are plain text: reading accepts both, and migrateTenants seals the old rows.
const PREFIX = 'enc1:';
export const isSealed = (v) => typeof v === 'string' && v.startsWith(PREFIX);
export const seal = (v) => (v == null || v === '' ? null : isSealed(v) ? v : PREFIX + encrypt(String(v)));
export const unseal = (v) => (isSealed(v) ? decrypt(v.slice(PREFIX.length)) : v);

const PROFILE = ['account_no', 'pan', 'uan', 'esi_no'];
const SNAPSHOT = ['accountNo', 'pan', 'uan', 'esiNo']; // the same fields inside a payslip snapshot's "employee"
const mapKeys = (obj, keys, fn) => {
  const out = { ...obj };
  for (const k of keys) if (out[k] != null) out[k] = fn(out[k]);
  return out;
};

export const unsealProfile = (row) => mapKeys(row, PROFILE, unseal);
const mapSnapshot = (json, fn) => {
  const p = typeof json === 'string' ? JSON.parse(json) : json;
  return JSON.stringify(p?.employee ? { ...p, employee: mapKeys(p.employee, SNAPSHOT, fn) } : p);
};
export const sealSnapshot = (json) => mapSnapshot(json, seal);
export const unsealSnapshot = (json) => mapSnapshot(json, unseal);

/** One exported row, readable again: used by the customer's data export and the privacy exports. */
export function unsealRow(table, row) {
  if (table === 'employee_profiles') return unsealProfile(row);
  if (table === 'payslips' && row.snapshot != null) return { ...row, snapshot: unsealSnapshot(row.snapshot) };
  return row;
}

/** Seals rows written before sealing existed. Safe to run any number of times. Returns how many rows changed. */
export async function sealExisting(conn) {
  let changed = 0;
  const [profiles] = await conn.query('SELECT user_id, account_no, pan, uan, esi_no FROM employee_profiles');
  for (const p of profiles) {
    if (PROFILE.every((k) => p[k] == null || p[k] === '' || isSealed(p[k]))) continue;
    // The old values are part of the condition, so an edit made while this runs is never overwritten.
    const [r] = await conn.query(
      'UPDATE employee_profiles SET account_no = ?, pan = ?, uan = ?, esi_no = ? WHERE user_id = ? AND account_no <=> ? AND pan <=> ? AND uan <=> ? AND esi_no <=> ?',
      [...PROFILE.map((k) => seal(p[k])), p.user_id, ...PROFILE.map((k) => p[k])]);
    changed += r.affectedRows;
  }
  const [slips] = await conn.query('SELECT id, snapshot, issued_at FROM payslips');
  for (const s of slips) {
    const e = JSON.parse(typeof s.snapshot === 'string' ? s.snapshot : JSON.stringify(s.snapshot))?.employee;
    if (!e || SNAPSHOT.every((k) => e[k] == null || e[k] === '' || isSealed(e[k]))) continue;
    const [r] = await conn.query('UPDATE payslips SET snapshot = ? WHERE id = ? AND issued_at <=> ?', [sealSnapshot(s.snapshot), s.id, s.issued_at]);
    changed += r.affectedRows;
  }
  return changed;
}
