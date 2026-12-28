// Proves that backups can be restored: loads each company's newest backup into a spare database, compares every table, and drops it again.
//   node scripts/restore-drill.js             uses the copy on this server
//   node scripts/restore-drill.js --offsite   downloads the S3 copy first (do this one every quarter)
// Live data is never touched. The result is kept with the backup and shows in the evidence pack (scripts/evidence.js).
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { platform } from '../src/db/platform.js';
import { drillBackup, backupDir } from '../src/backup/backup.js';
import { downloadOffsite, offsiteEnabled } from '../src/backup/offsite.js';

const offsite = process.argv.includes('--offsite');
if (offsite && !offsiteEnabled()) { console.error('BACKUP_S3_BUCKET is not set'); process.exit(1); }
const [rows] = await platform.query(
  `SELECT b.id, b.file_name, o.slug FROM backups b JOIN organizations o ON o.id = b.org_id
    WHERE o.status = 'active' AND b.id IN (SELECT MAX(id) FROM backups WHERE status = 'ok' GROUP BY org_id) ORDER BY o.slug`);
let failed = 0;
for (const b of rows) {
  const tmp = offsite ? await fsp.mkdtemp(path.join(os.tmpdir(), 'dose-drill-')) : null;
  const file = path.join(tmp ?? backupDir(), b.file_name);
  try {
    if (offsite) await downloadOffsite(b.file_name, file);
    const r = await drillBackup(b.id, file);
    console.log(`[drill] ${b.slug}: OK, ${r.rows} rows in ${r.tables} tables restored and compared in ${r.seconds} s (backup of ${r.takenAt}, ${offsite ? 'S3' : 'server'} copy)`);
  } catch (e) {
    failed++;
    console.log(`[drill] ${b.slug}: FAILED, ${e.message}`);
  } finally { if (tmp) await fsp.rm(tmp, { recursive: true, force: true }); }
}
console.log(`[drill] ${rows.length - failed} of ${rows.length} companies restored`);
await platform.end();
process.exit(failed || !rows.length ? 1 : 0);
