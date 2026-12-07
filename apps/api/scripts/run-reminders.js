// Sends reminders to every active company. Schedule from cron (all times IST):
//   30 11 * * 1-6  node scripts/run-reminders.js nudge     (people clocked in with no calls yet)
//   30 19 * * 1-6  node scripts/run-reminders.js digest    (each manager's team summary)
//   0 8  * * *     node scripts/run-reminders.js events    (doctor birthdays / anniversaries)
import { runReminders } from '../src/notify/reminders.js';
import { platform } from '../src/db/platform.js';
import { closeAllTenantPools } from '../src/db/tenants.js';

const kind = process.argv[2];
if (!['nudge', 'digest', 'events'].includes(kind)) {
  console.error('Usage: node scripts/run-reminders.js nudge|digest|events');
  process.exit(2);
}
const r = await runReminders(kind);
console.log(`[reminders:${kind}] ${r.companies} companies, ${r.failed.length} failed`);
await closeAllTenantPools();
await platform.end();
process.exit(r.failed.length ? 1 : 0);
