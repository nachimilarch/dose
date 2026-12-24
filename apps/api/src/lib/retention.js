import { platform } from '../db/platform.js';
import { getTenant } from '../db/tenants.js';

// Retention a company admin can set (Privacy settings). Unset = keep everything, which is how DOSE behaved before.
// New companies start with the suggested GPS and notification periods; companies that already exist are never changed for them.
// Business records with legal retention periods (invoices, payslips, call reports, stock) are deliberately not here.
export const RETENTION = {
  location_pings: { key: 'retention_location_days', min: 30, suggested: 365, label: 'GPS route points',
    sql: 'DELETE FROM location_pings WHERE recorded_at < DATE_SUB(NOW(), INTERVAL ? DAY) LIMIT 50000' },
  notifications: { key: 'retention_notifications_days', min: 30, suggested: 180, label: 'Read notifications',
    sql: 'DELETE FROM notifications WHERE read_at IS NOT NULL AND created_at < DATE_SUB(NOW(), INTERVAL ? DAY) LIMIT 50000' },
  audit_log: { key: 'retention_audit_days', min: 365, suggested: 1095, label: 'Company audit log', // at least a year of logs, as the DPDP Rules ask
    sql: 'DELETE FROM audit_log WHERE created_at < DATE_SUB(NOW(), INTERVAL ? DAY) LIMIT 50000' },
};

/** Deletes what is past the company's retention settings. Returns { table: rowsDeleted }. */
export async function applyRetentionFor(db) {
  const [rows] = await db.query('SELECT `key`, value FROM settings WHERE `key` IN (?)', [Object.values(RETENTION).map((r) => r.key)]);
  const set = Object.fromEntries(rows.map((r) => [r.key, Number(r.value)]));
  const out = {};
  for (const [name, r] of Object.entries(RETENTION)) {
    const days = set[r.key];
    if (!Number.isInteger(days) || days < r.min) continue; // unset or below the floor: keep
    let total = 0;
    for (;;) { // in batches, so a big first run does not hold long locks
      const [res] = await db.query(r.sql, [days]);
      total += res.affectedRows;
      if (res.affectedRows < 50000) break;
    }
    out[name] = total;
  }
  if (Object.values(out).some(Boolean)) {
    await db.query('INSERT INTO audit_log (user_id, action, entity, meta) VALUES (NULL, ?, ?, ?)', ['retention.applied', 'settings', JSON.stringify(out)]);
  }
  return out;
}

export async function applyRetentionAll() {
  const [orgs] = await platform.query("SELECT id, slug FROM organizations WHERE status = 'active'");
  const result = { companies: 0, failed: [] };
  for (const o of orgs) {
    try {
      const t = await getTenant(o.id);
      if (!t) continue;
      await applyRetentionFor(t.db);
      result.companies++;
    } catch (e) {
      result.failed.push({ slug: o.slug, error: e.message });
      console.error(`[retention] ${o.slug}: ${e.message}`);
    }
  }
  return result;
}
