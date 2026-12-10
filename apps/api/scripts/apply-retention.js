// Deletes data older than each company's retention settings (Privacy settings in the app). Companies that set nothing keep everything.
// Schedule daily from cron (IST):  30 2 * * *  cd /path/to/apps/api && node scripts/apply-retention.js
import { applyRetentionAll } from '../src/lib/retention.js';
import { platform } from '../src/db/platform.js';
import { closeAllTenantPools } from '../src/db/tenants.js';

const r = await applyRetentionAll();
console.log(`[retention] ${r.companies} companies, ${r.failed.length} failed`);
await closeAllTenantPools();
await platform.end();
process.exit(r.failed.length ? 1 : 0);
