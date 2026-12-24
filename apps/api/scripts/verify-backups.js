// Opens each company's newest backup and checks it: file hash, decryption, row counts per table and uploaded files.
//   node scripts/verify-backups.js             checks the copy on this server
//   node scripts/verify-backups.js --offsite   downloads and checks the S3 copy instead (do this once a quarter and keep the output)
// Nothing in any company's live data is touched. To practise a full restore, see docs/OPERATIONS.md.
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { platform } from '../src/db/platform.js';
import { verifyBackup, backupDir } from '../src/backup/backup.js';
import { downloadOffsite, offsiteEnabled } from '../src/backup/offsite.js';

const offsite = process.argv.includes('--offsite');
if (offsite && !offsiteEnabled()) { console.error('BACKUP_S3_BUCKET is not set'); process.exit(1); }
const [rows] = await platform.query(
  `SELECT b.id, b.file_name, b.created_at, o.slug FROM backups b JOIN organizations o ON o.id = b.org_id
    WHERE o.status = 'active' AND b.id IN (SELECT MAX(id) FROM backups WHERE status = 'ok' GROUP BY org_id) ORDER BY o.slug`);
let failed = 0;
for (const b of rows) {
  const tmp = offsite ? await fsp.mkdtemp(path.join(os.tmpdir(), 'dose-verify-')) : null;
  const file = path.join(tmp ?? backupDir(), b.file_name);
  try {
    if (offsite) await downloadOffsite(b.file_name, file);
    const r = await verifyBackup(b.id, file);
    console.log(`[verify] ${b.slug}: OK, ${r.rows} rows in ${r.tables} tables, ${r.files} files, taken ${b.created_at}`);
  } catch (e) {
    failed++;
    console.log(`[verify] ${b.slug}: FAILED, ${e.message}`);
  } finally { if (tmp) await fsp.rm(tmp, { recursive: true, force: true }); }
}
console.log(`[verify] ${rows.length - failed} of ${rows.length} backups are good`);
await platform.end();
process.exit(failed || !rows.length ? 1 : 0);
