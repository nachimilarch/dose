import { migrateAllTenants } from '../src/provisioning/migrateTenants.js';
import { platform } from '../src/db/platform.js';

const results = await migrateAllTenants();
await platform.end();
process.exit(results.every((r) => r.ok) ? 0 : 1);
