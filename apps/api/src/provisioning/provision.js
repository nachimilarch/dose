import nodeCrypto from 'node:crypto';
import mysql from 'mysql2/promise';
import bcrypt from 'bcryptjs';
import { config } from '../config.js';
import { platform, provisionerConnection } from '../db/platform.js';
import { applyMigrations } from '../db/migrator.js';
import { encrypt, randomToken } from '../crypto.js';
import { RETENTION } from '../lib/retention.js';

const RESERVED_SLUGS = new Set(['admin', 'api', 'www', 'app', 'platform', 'support', 'billing', 'static', 'files', 'login', 'signup', 'cipher', 'test']);

export const slugify = (s) =>
  s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

export function validateSlug(slug) {
  if (!/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/.test(slug)) return 'Company code must be 3-40 letters, digits or hyphens';
  if (RESERVED_SLUGS.has(slug)) return 'That company code is reserved';
  return null;
}

export class ProvisionError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

/**
 * Creates a brand-new company: its own database, its own restricted DB user, the tenant schema,
 * the first admin, default branding and a trial subscription. Rolls everything back on failure.
 */
/** `setup: true` (self sign-up): the company starts in setup and its free trial begins when setup is finished. */
export async function provisionOrganization({ name, slug, adminName, adminUsername, adminEmail, adminPassword, setup = false }) {
  const slugError = validateSlug(slug);
  if (slugError) throw new ProvisionError(slugError);

  let orgId;
  try {
    const [r] = await platform.query('INSERT INTO organizations (slug, name, status) VALUES (?, ?, ?)', [slug, name, 'provisioning']);
    orgId = r.insertId;
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') throw new ProvisionError('That company code is already taken', 409);
    throw e;
  }

  // The suffix is not secret: it only guarantees MySQL's password policy (upper, lower, digit, special) is met,
  // which a random token alone misses about one time in three.
  const dbPass = `${randomToken(24)}aA1!`;
  const host = config.TENANT_DB_USER_HOST;
  const admin = await provisionerConnection();
  let dbName = null;
  let dbUser = null;
  let dbCreated = false;
  let userCreated = false;

  try {
    // Default names are cipher_t_<id> / ct_<id>. The MySQL server can still hold a database or user with
    // that name (an older install, a test run, a half-removed company), which made sign-up fail with a 500.
    // Never reuse or drop those: pick a free name with a random suffix instead. Real names go in organizations.
    for (let attempt = 0; !userCreated; attempt++) {
      if (attempt >= 6) throw new Error('Could not find a free database name for the new company');
      const suffix = attempt === 0 ? '' : `_${nodeCrypto.randomBytes(3).toString('hex')}`;
      const name = `cipher_t_${orgId}${suffix}`;
      const user = `ct_${orgId}${suffix}`;
      try {
        await admin.query(`CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
      } catch (e) {
        if (e.code === 'ER_DB_CREATE_EXISTS') continue;
        throw e;
      }
      dbName = name;
      dbCreated = true;
      try {
        await admin.query(`CREATE USER ${admin.escape(user)}@${admin.escape(host)} IDENTIFIED BY ${admin.escape(dbPass)}`);
      } catch (e) {
        // The statement holds the new company's database password: never let it reach a log.
        if (e.sql) e.sql = '[statement hidden]';
        if (e.code !== 'ER_CANNOT_USER') throw e;
        // That user name is taken: drop only the database we just made, then try another name.
        await admin.query(`DROP DATABASE IF EXISTS \`${name}\``);
        dbName = null;
        dbCreated = false;
        continue;
      }
      dbUser = user;
      userCreated = true;
    }
    // Privileges on THIS database only: the user cannot see any other company's data.
    await admin.query(
      `GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, DROP, REFERENCES ON \`${dbName}\`.* TO ${admin.escape(dbUser)}@${admin.escape(host)}`
    );
    await admin.query(`USE \`${dbName}\``);
    const version = await applyMigrations(admin, 'tenant');

    // Seed through the company's own restricted user, which also proves the grants work.
    const tenant = await mysql.createConnection({
      host: config.PLATFORM_DB_HOST,
      port: config.PLATFORM_DB_PORT,
      user: dbUser,
      password: dbPass,
      database: dbName,
    });
    try {
      const hash = await bcrypt.hash(adminPassword, 11);
      await tenant.query(
        'INSERT INTO users (username, password_hash, full_name, designation, role, email) VALUES (?, ?, ?, ?, ?, ?)',
        [adminUsername, hash, adminName, 'Administrator', 'admin', adminEmail]
      );
      await tenant.query('INSERT INTO settings (`key`, value) VALUES (?, ?), (?, ?), (?, ?), (?, ?), (?, ?)', [
        'company_name', name,
        'primary_color', '#5B52A3',
        'accent_color', '#E81858',
        RETENTION.location_pings.key, String(RETENTION.location_pings.suggested),
        RETENTION.notifications.key, String(RETENTION.notifications.suggested),
      ]);
    } finally {
      await tenant.end();
    }

    const [[trial]] = await platform.query("SELECT id FROM plans WHERE code = 'trial'");
    await platform.query('INSERT INTO user_directory (org_id, username, email) VALUES (?, ?, ?)', [orgId, adminUsername, adminEmail]);
    await platform.query(
      setup
        ? 'INSERT INTO subscriptions (org_id, plan_id, status, seats, trial_ends_at) VALUES (?, ?, ?, ?, NULL)'
        : 'INSERT INTO subscriptions (org_id, plan_id, status, seats, trial_ends_at, setup_completed_at) VALUES (?, ?, ?, ?, DATE_ADD(NOW(), INTERVAL ? DAY), NOW())',
      setup ? [orgId, trial.id, 'setup', config.TRIAL_SEATS] : [orgId, trial.id, 'trialing', config.TRIAL_SEATS, config.TRIAL_DAYS]
    );
    // Setup and the free trial include every feature: Growth features plus the Billing and Payslips add-ons.
    await platform.query("INSERT IGNORE INTO org_addons (org_id, addon_code) SELECT ?, code FROM addons WHERE code IN ('billing', 'payslips', 'insights')", [orgId]);
    await platform.query(
      "UPDATE organizations SET status = 'active', db_name = ?, db_user = ?, db_pass_enc = ?, schema_version = ? WHERE id = ?",
      [dbName, dbUser, encrypt(dbPass), version, orgId]
    );
    return { id: orgId, slug, name };
  } catch (err) {
    // Roll back everything so a failed signup leaves no half-built company behind.
    try { if (dbCreated) await admin.query(`DROP DATABASE IF EXISTS \`${dbName}\``); } catch {}
    try { if (userCreated) await admin.query(`DROP USER IF EXISTS ${admin.escape(dbUser)}@${admin.escape(host)}`); } catch {}
    try { await platform.query('DELETE FROM organizations WHERE id = ?', [orgId]); } catch {}
    throw err;
  } finally {
    await admin.end();
  }
}

/** Permanently removes a company's database and DB user (used by tests and the future delete flow). */
export async function destroyOrganization(orgId) {
  const [[org]] = await platform.query('SELECT db_name, db_user FROM organizations WHERE id = ?', [orgId]);
  const admin = await provisionerConnection();
  try {
    if (org?.db_name) await admin.query(`DROP DATABASE IF EXISTS \`${org.db_name}\``);
    if (org?.db_user) await admin.query(`DROP USER IF EXISTS ${admin.escape(org.db_user)}@${admin.escape(config.TENANT_DB_USER_HOST)}`);
  } finally {
    await admin.end();
  }
  await platform.query('DELETE FROM organizations WHERE id = ?', [orgId]);
}
