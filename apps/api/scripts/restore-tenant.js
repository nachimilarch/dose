// Restores one company from a backup file. DESTRUCTIVE: replaces that company's data.
//   node scripts/restore-tenant.js <company-code> <backup-file> --yes
import path from 'node:path';
import { restoreBackup, backupDir } from '../src/backup/backup.js';
import { platform } from '../src/db/platform.js';

const [slug, fileArg, flag] = process.argv.slice(2);
if (!slug || !fileArg || flag !== '--yes') {
  console.error('Usage: node scripts/restore-tenant.js <company-code> <backup-file> --yes\nThis replaces the company\'s current data with the backup (a safety backup is taken first).');
  process.exit(2);
}
const [[org]] = await platform.query('SELECT id FROM organizations WHERE slug = ?', [slug]);
if (!org) { console.error(`No company with code "${slug}"`); process.exit(1); }
const file = path.isAbsolute(fileArg) || fileArg.includes(path.sep) ? fileArg : path.join(backupDir(), fileArg);
try {
  const r = await restoreBackup(org.id, file);
  console.log(`Restored ${slug} from ${path.basename(file)} (backup taken ${r.manifest.createdAt}). Safety backup id: ${r.safetyBackupId}`);
  await platform.end();
} catch (e) {
  console.error(`Restore failed: ${e.message}`);
  await platform.end();
  process.exit(1);
}
