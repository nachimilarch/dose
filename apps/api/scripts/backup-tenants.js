// Backs up every active company, then deletes expired backups. Run daily from cron or pm2:
//   0 2 * * *  cd /path/to/apps/api && node scripts/backup-tenants.js
import { backupAll } from '../src/backup/backup.js';
import { platform } from '../src/db/platform.js';

const { failed } = await backupAll();
await platform.end();
process.exit(failed.length ? 1 : 0);
