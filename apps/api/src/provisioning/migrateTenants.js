import { platform, provisionerConnection } from '../db/platform.js';
import { applyMigrations } from '../db/migrator.js';

/** Applies any new tenant migrations to every active company database. */
export async function migrateAllTenants(log = console.log) {
  const [orgs] = await platform.query("SELECT id, slug, db_name FROM organizations WHERE status IN ('active','suspended') AND db_name IS NOT NULL");
  const results = [];
  for (const org of orgs) {
    const conn = await provisionerConnection(org.db_name);
    try {
      const version = await applyMigrations(conn, 'tenant');
      await platform.query('UPDATE organizations SET schema_version = ? WHERE id = ?', [version, org.id]);
      results.push({ slug: org.slug, version, ok: true });
      log(`[migrate] ${org.slug} -> v${version}`);
    } catch (e) {
      results.push({ slug: org.slug, ok: false, error: e.message });
      log(`[migrate] ${org.slug} FAILED: ${e.message}`);
    } finally {
      await conn.end();
    }
  }
  return results;
}
