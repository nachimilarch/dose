import mysql from 'mysql2/promise';
import { config } from '../config.js';
import { platform } from './platform.js';
import { decrypt } from '../crypto.js';

// orgId -> { pool, org, loadedAt, lastUsed }
const cache = new Map();
const ORG_TTL_MS = 30_000;

async function loadOrg(orgId) {
  const [rows] = await platform.query(
    'SELECT id, slug, name, status, db_name, db_user, db_pass_enc FROM organizations WHERE id = ?',
    [orgId]
  );
  return rows[0] || null;
}

export function buildTenantPool(org) {
  return mysql.createPool({
    host: config.PLATFORM_DB_HOST,
    port: config.PLATFORM_DB_PORT,
    user: org.db_user,
    password: decrypt(org.db_pass_enc),
    database: org.db_name,
    connectionLimit: 5,
    dateStrings: true,
    charset: 'utf8mb4',
  });
}

function evictIfNeeded() {
  if (cache.size <= config.MAX_TENANT_POOLS) return;
  const oldest = [...cache.entries()].sort((a, b) => a[1].lastUsed - b[1].lastUsed)[0];
  if (oldest) {
    oldest[1].pool.end().catch(() => {});
    cache.delete(oldest[0]);
  }
}

/** Returns { org, db } for an active company. `db` is a pool that can only see that company's database. */
export async function getTenant(orgId) {
  const now = Date.now();
  let entry = cache.get(orgId);
  if (entry && now - entry.loadedAt < ORG_TTL_MS) {
    entry.lastUsed = now;
    return { org: entry.org, db: entry.pool };
  }
  const org = await loadOrg(orgId);
  if (!org || org.status !== 'active' || !org.db_name) {
    if (entry) {
      entry.pool.end().catch(() => {});
      cache.delete(orgId);
    }
    return null;
  }
  if (entry) {
    entry.org = org;
    entry.loadedAt = now;
    entry.lastUsed = now;
  } else {
    entry = { pool: buildTenantPool(org), org, loadedAt: now, lastUsed: now };
    cache.set(orgId, entry);
    evictIfNeeded();
  }
  return { org: entry.org, db: entry.pool };
}

export function invalidateTenant(orgId) {
  const entry = cache.get(orgId);
  if (entry) {
    entry.pool.end().catch(() => {});
    cache.delete(orgId);
  }
}

export async function closeAllTenantPools() {
  await Promise.all([...cache.values()].map((e) => e.pool.end().catch(() => {})));
  cache.clear();
}
