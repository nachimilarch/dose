import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../db');

function listMigrations(kind) {
  const dir = path.join(root, kind);
  return fs
    .readdirSync(dir)
    .filter((f) => /^\d+_.+\.sql$/.test(f))
    .sort()
    .map((f) => ({
      version: parseInt(f.split('_')[0], 10),
      name: f,
      sql: fs.readFileSync(path.join(dir, f), 'utf8'),
    }));
}

/**
 * Applies pending migrations of `kind` ('platform' | 'tenant') using a connection that already
 * has the target database selected and multipleStatements enabled. Returns the latest version.
 */
export async function applyMigrations(conn, kind) {
  await conn.query(
    `CREATE TABLE IF NOT EXISTS _migrations (
       version INT NOT NULL PRIMARY KEY,
       name VARCHAR(120) NOT NULL,
       applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
     ) ENGINE=InnoDB`
  );
  const [done] = await conn.query('SELECT version FROM _migrations');
  const applied = new Set(done.map((r) => r.version));
  let latest = done.reduce((m, r) => Math.max(m, r.version), 0);
  for (const m of listMigrations(kind)) {
    if (applied.has(m.version)) continue;
    await conn.query(m.sql);
    await conn.query('INSERT INTO _migrations (version, name) VALUES (?, ?)', [m.version, m.name]);
    latest = Math.max(latest, m.version);
  }
  return latest;
}

export const latestVersion = (kind) => listMigrations(kind).reduce((m, x) => Math.max(m, x.version), 0);
