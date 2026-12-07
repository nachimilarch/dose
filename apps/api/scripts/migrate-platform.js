import { provisionerConnection } from '../src/db/platform.js';
import { config } from '../src/config.js';
import { applyMigrations } from '../src/db/migrator.js';

const admin = await provisionerConnection();
await admin.query(`CREATE DATABASE IF NOT EXISTS \`${config.PLATFORM_DB_NAME}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
await admin.query(`USE \`${config.PLATFORM_DB_NAME}\``);
console.log('Platform schema at version', await applyMigrations(admin, 'platform'));
await admin.end();
