import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import readline from 'node:readline';
import { once } from 'node:events';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import * as tar from 'tar';
import mysql from 'mysql2/promise';
import { config } from '../config.js';
import { platform } from '../db/platform.js';
import { invalidateTenant } from '../db/tenants.js';
import { unsealRow } from '../lib/sealed.js';
import { offsiteEnabled, uploadOffsite } from './offsite.js';
import { dbServer } from '../db/server.js';
import { applyMigrations } from '../db/migrator.js';

/**
 * Per-company backup = one archive holding that company's rows (JSON lines, one file per table),
 * its uploaded files and a manifest. Taken from a consistent snapshot, encrypted at rest with a key derived from MASTER_KEY.
 * The same code (minus password hashes, unencrypted) produces the customer's own data export.
 */

const FORMAT = 1;
const MAGIC = Buffer.from('CBK1');
const storageRoot = () => path.resolve(config.STORAGE_DIR);
const key = () => Buffer.from(crypto.hkdfSync('sha256', Buffer.from(config.MASTER_KEY, 'hex'), Buffer.alloc(0), 'cipher-backup-v1', 32));
const stamp = () => new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');

export const backupDir = () => path.resolve(config.BACKUP_DIR);

function dbConnection(database) {
  return mysql.createConnection({
    ...dbServer,
    user: config.PROVISIONER_USER,
    password: config.PROVISIONER_PASSWORD,
    database,
    charset: 'utf8mb4',
    dateStrings: true,
    supportBigNumbers: true,
    bigNumberStrings: true,
    multipleStatements: true,
  });
}

const encodeValue = (v) => (Buffer.isBuffer(v) ? { $b64: v.toString('base64') } : v);
const decodeValue = (v) => (v && typeof v === 'object' && '$b64' in v ? Buffer.from(v.$b64, 'base64') : v);
const q = (name) => `\`${String(name).replace(/`/g, '``')}\``;

async function loadOrg(orgId) {
  const [[org]] = await platform.query('SELECT id, slug, name, db_name, status FROM organizations WHERE id = ?', [orgId]);
  if (!org || !org.db_name) throw new Error('Company has no database');
  return org;
}

/** Writes the company's data + files into `stage` and returns the manifest. */
async function stageData(org, stage, { includeSecrets }) {
  const conn = await dbConnection(org.db_name);
  const counts = {};
  try {
    await conn.query('SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    await conn.query('START TRANSACTION WITH CONSISTENT SNAPSHOT');
    const [tables] = await conn.query("SELECT table_name AS t FROM information_schema.tables WHERE table_schema = ? AND table_type = 'BASE TABLE' ORDER BY table_name", [org.db_name]);
    await fsp.mkdir(path.join(stage, 'data'), { recursive: true });
    for (const { t } of tables) {
      if (t === '_migrations') continue;
      const out = fs.createWriteStream(path.join(stage, 'data', `${t}.ndjson`));
      let n = 0;
      const rows = conn.connection.query(`SELECT * FROM ${q(t)}`).stream({ highWaterMark: 200 });
      for await (const raw of rows) {
        // The customer's own export is readable and holds no sign-in secrets; a backup keeps everything exactly as stored.
        const row = includeSecrets ? raw : unsealRow(t, raw);
        if (!includeSecrets && t === 'users') for (const k of ['password_hash', 'totp_secret_enc', 'totp_last_step', 'totp_recovery']) row[k] = null;
        const line = JSON.stringify(Object.fromEntries(Object.entries(row).map(([k, v]) => [k, encodeValue(v)]))) + '\n';
        if (!out.write(line)) await once(out, 'drain');
        n++;
      }
      out.end();
      await once(out, 'finish');
      counts[t] = n;
    }
    const [[v]] = await conn.query('SELECT COALESCE(MAX(version), 0) AS v FROM _migrations');
    await conn.query('COMMIT');
    var schemaVersion = Number(v.v);
  } finally {
    await conn.end();
  }
  let files = 0;
  const src = path.join(storageRoot(), String(org.id));
  if (fs.existsSync(src)) {
    await fsp.cp(src, path.join(stage, 'files', String(org.id)), { recursive: true });
    for await (const e of await fsp.opendir(src, { recursive: true })) if (e.isFile()) files++;
  }
  const manifest = {
    format: FORMAT, app: 'cipher-saas', createdAt: new Date().toISOString(),
    org: { id: org.id, slug: org.slug, name: org.name }, schemaVersion, includesSecrets: includeSecrets, tables: counts, files,
  };
  await fsp.writeFile(path.join(stage, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return manifest;
}

async function writeArchive(stage, destFile, { encrypt }) {
  const archive = tar.create({ gzip: true, cwd: stage, portable: true }, ['.']);
  const out = fs.createWriteStream(destFile, { mode: 0o600 });
  const hash = crypto.createHash('sha256');
  const write = async (buf) => { hash.update(buf); if (!out.write(buf)) await once(out, 'drain'); };
  if (encrypt) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
    await write(Buffer.concat([MAGIC, iv]));
    for await (const chunk of archive) await write(cipher.update(chunk));
    await write(cipher.final());
    await write(cipher.getAuthTag());
  } else {
    for await (const chunk of archive) await write(chunk);
  }
  out.end();
  await once(out, 'finish');
  return { bytes: (await fsp.stat(destFile)).size, sha256: hash.digest('hex') };
}

/**
 * Creates a backup (or export) archive. Returns { file, bytes, sha256, manifest }.
 * Backups (default) are recorded in the catalogue; pass record:false for the customer export.
 */
export async function createBackup(orgId, { kind = 'manual', createdBy = null, destDir = backupDir(), includeSecrets = true, encrypt = config.BACKUP_ENCRYPT, record = true } = {}) {
  const org = await loadOrg(orgId);
  const stage = await fsp.mkdtemp(path.join(os.tmpdir(), 'cipher-bk-'));
  let file;
  try {
    await fsp.mkdir(destDir, { recursive: true, mode: 0o700 });
    const manifest = await stageData(org, stage, { includeSecrets });
    file = path.join(destDir, `${org.slug}-${stamp()}-${crypto.randomBytes(3).toString('hex')}.${encrypt ? 'tgz.enc' : 'tgz'}`);
    const { bytes, sha256 } = await writeArchive(stage, file, { encrypt });
    let id = null;
    if (record) {
      const [r] = await platform.query(
        'INSERT INTO backups (org_id, kind, file_name, bytes, sha256, schema_version, status, created_by) VALUES (?,?,?,?,?,?,?,?)',
        [orgId, kind, path.basename(file), bytes, sha256, manifest.schemaVersion, 'ok', createdBy]
      );
      id = r.insertId;
    }
    return { id, file, bytes, sha256, manifest };
  } catch (e) {
    if (file) await fsp.rm(file, { force: true });
    if (record) await platform.query("INSERT INTO backups (org_id, kind, status, error, created_by) VALUES (?,?, 'failed', ?, ?)", [orgId, kind, String(e.message).slice(0, 500), createdBy]);
    throw e;
  } finally {
    await fsp.rm(stage, { recursive: true, force: true });
  }
}

/** Decrypts (if needed) and unpacks an archive into `dest`. Verifies the authentication tag, so tampering or a wrong key fails here. */
async function extractArchive(file, dest) {
  const fd = await fsp.open(file, 'r');
  let encrypted = false;
  let size;
  try {
    size = (await fd.stat()).size;
    const head = Buffer.alloc(4);
    await fd.read(head, 0, 4, 0);
    encrypted = head.equals(MAGIC);
    if (encrypted) {
      if (size < 4 + 12 + 16) throw new Error('Backup file is truncated');
      const iv = Buffer.alloc(12), tag = Buffer.alloc(16);
      await fd.read(iv, 0, 12, 4);
      await fd.read(tag, 0, 16, size - 16);
      const decipher = crypto.createDecipheriv('aes-256-gcm', key(), iv);
      decipher.setAuthTag(tag);
      // Decrypted to a private file first, so nothing is unpacked before the authentication tag has been checked.
      const plain = `${dest}.tgz`;
      try {
        await pipeline(fs.createReadStream(file, { start: 16, end: size - 17 }), decipher, fs.createWriteStream(plain, { mode: 0o600 }));
        await tar.extract({ file: plain, cwd: dest, strict: true });
      } finally {
        await fsp.rm(plain, { force: true });
      }
    } else {
      await tar.extract({ file, cwd: dest, strict: true });
    }
  } finally {
    await fd.close();
  }
}

async function readManifest(stage) {
  let m;
  try { m = JSON.parse(await fsp.readFile(path.join(stage, 'manifest.json'), 'utf8')); } catch { throw new Error('This is not a DOSE backup (no manifest)'); }
  if (m.app !== 'cipher-saas' || m.format !== FORMAT) throw new Error('Unsupported backup format');
  return m;
}

/**
 * Proves a recorded backup can be used, without touching live data: the file hash matches the catalogue, it decrypts and unpacks,
 * and every table and uploaded file listed in its manifest is there in full. The result is written to the catalogue.
 */
export async function verifyBackup(id, file) {
  const stage = await fsp.mkdtemp(path.join(os.tmpdir(), 'cipher-vf-'));
  try {
    const [[b]] = await platform.query('SELECT sha256 FROM backups WHERE id = ?', [id]);
    const hash = crypto.createHash('sha256');
    for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
    if (hash.digest('hex') !== b.sha256) throw new Error('The file is not the one that was written (hash differs)');
    await extractArchive(file, stage);
    const m = await readManifest(stage);
    let rows = 0;
    for (const [t, want] of Object.entries(m.tables)) {
      let n = 0;
      for await (const line of readline.createInterface({ input: fs.createReadStream(path.join(stage, 'data', `${t}.ndjson`)), crlfDelay: Infinity })) if (line) { JSON.parse(line); n++; }
      if (n !== want) throw new Error(`Table ${t} has ${n} rows, expected ${want}`);
      rows += n;
    }
    let files = 0;
    const dir = path.join(stage, 'files', String(m.org.id));
    if (fs.existsSync(dir)) for await (const e of await fsp.opendir(dir, { recursive: true })) if (e.isFile()) files++;
    if (files !== m.files) throw new Error(`${files} uploaded files, expected ${m.files}`);
    await platform.query('UPDATE backups SET verified_at = NOW(), verify_error = NULL WHERE id = ?', [id]);
    return { tables: Object.keys(m.tables).length, rows, files };
  } catch (e) {
    await platform.query('UPDATE backups SET verify_error = ? WHERE id = ?', [String(e.message).slice(0, 500), id]);
    throw e;
  } finally {
    await fsp.rm(stage, { recursive: true, force: true });
  }
}

/** Keeps the platform's user directory (used for password reset) in step with the restored users table. */
async function syncDirectory(org, conn) {
  const [users] = await conn.query('SELECT username, email FROM users');
  const names = users.map((u) => u.username);
  if (names.length) await platform.query('DELETE FROM user_directory WHERE org_id = ? AND username NOT IN (?)', [org.id, names]);
  else await platform.query('DELETE FROM user_directory WHERE org_id = ?', [org.id]);
  for (const u of users) {
    await platform.query(
      'INSERT INTO user_directory (org_id, username, email) VALUES (?,?,?) ON DUPLICATE KEY UPDATE email = VALUES(email), email_verified_at = IF(email <=> VALUES(email), email_verified_at, NULL)',
      [org.id, u.username, u.email]
    );
  }
}

/**
 * Replaces the company's data with the contents of a backup file.
 * A fresh safety backup is taken first; if loading fails, that safety backup is put back automatically.
 */
export async function restoreBackup(orgId, file, { createdBy = null, safety = true } = {}) {
  const org = await loadOrg(orgId);
  const stage = await fsp.mkdtemp(path.join(os.tmpdir(), 'cipher-rs-'));
  try {
    await extractArchive(file, stage);
    const manifest = await readManifest(stage);
    if (manifest.org.id !== org.id || manifest.org.slug !== org.slug) throw new Error(`This backup belongs to "${manifest.org.slug}", not "${org.slug}"`);
    if (!manifest.includesSecrets) throw new Error('This file is a data export, not a backup, and cannot be restored');
    const [[{ latest }]] = await platform.query('SELECT COALESCE(MAX(schema_version), 0) AS latest FROM organizations WHERE id = ?', [orgId]);
    if (manifest.schemaVersion > Number(latest)) throw new Error('This backup is from a newer version of DOSE than this server runs');

    let safetyBackup = null;
    if (safety) safetyBackup = await createBackup(orgId, { kind: 'pre_restore', createdBy });

    try {
      await loadInto(org, stage, manifest);
    } catch (e) {
      if (safetyBackup) {
        try { await restoreBackup(orgId, safetyBackup.file, { safety: false }); } catch (e2) { e.message += ` (automatic rollback also failed: ${e2.message})`; }
        e.message = `Restore failed and the previous data was put back: ${e.message}`;
      }
      throw e;
    }
    invalidateTenant(orgId);
    return { manifest, safetyBackupId: safetyBackup?.id ?? null };
  } finally {
    await fsp.rm(stage, { recursive: true, force: true });
  }
}

/** Replaces every row in the database `conn` is connected to with the rows in `stage`. */
async function loadRows(conn, dbName, stage) {
  await conn.query('SET FOREIGN_KEY_CHECKS = 0');
  const [tables] = await conn.query("SELECT table_name AS t FROM information_schema.tables WHERE table_schema = ? AND table_type = 'BASE TABLE'", [dbName]);
  for (const { t } of tables) if (t !== '_migrations') await conn.query(`TRUNCATE TABLE ${q(t)}`);
  for (const { t } of tables) {
    const f = path.join(stage, 'data', `${t}.ndjson`);
    if (t === '_migrations' || !fs.existsSync(f)) continue;
    const [cols] = await conn.query(`SHOW COLUMNS FROM ${q(t)}`);
    const known = new Set(cols.map((c) => c.Field));
    let batch = [], columns = null;
    const flush = async () => {
      if (!batch.length) return;
      await conn.query(`INSERT INTO ${q(t)} (${columns.map(q).join(',')}) VALUES ?`, [batch]);
      batch = [];
    };
    for await (const line of readline.createInterface({ input: fs.createReadStream(f), crlfDelay: Infinity })) {
      if (!line) continue;
      const row = JSON.parse(line);
      columns ??= Object.keys(row).filter((c) => known.has(c)); // columns added since the backup keep their defaults
      batch.push(columns.map((c) => decodeValue(row[c])));
      if (batch.length >= 500) await flush();
    }
    await flush();
  }
  await conn.query('SET FOREIGN_KEY_CHECKS = 1');
}

/**
 * Restore drill: loads a backup into a spare database made for it, compares every table with the backup's own counts, and drops the
 * spare database again. The company's live data is never touched.
 */
export async function drillBackup(id, file) {
  const started = Date.now();
  const stage = await fsp.mkdtemp(path.join(os.tmpdir(), 'cipher-dr-'));
  const name = `cipher_t_drill_${crypto.randomBytes(4).toString('hex')}`;
  let admin, conn, result;
  try {
    await extractArchive(file, stage);
    const m = await readManifest(stage);
    admin = await dbConnection();
    await admin.query(`CREATE DATABASE ${q(name)} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    conn = await dbConnection(name);
    await applyMigrations(conn, 'tenant');
    await loadRows(conn, name, stage);
    let rows = 0;
    for (const [t, want] of Object.entries(m.tables)) {
      const [[{ n }]] = await conn.query(`SELECT COUNT(*) AS n FROM ${q(t)}`);
      if (Number(n) !== want) throw new Error(`Table ${t} has ${n} rows after the restore, expected ${want}`);
      rows += want;
    }
    // Rows whose parent is missing would show a backup that loads but does not work.
    const [fks] = await conn.query(`SELECT table_name AS t, column_name AS c, referenced_table_name AS rt, referenced_column_name AS rc FROM information_schema.key_column_usage WHERE table_schema = ? AND referenced_table_name IS NOT NULL`, [name]);
    for (const k of fks) {
      const [[{ n }]] = await conn.query(`SELECT COUNT(*) AS n FROM ${q(k.t)} a LEFT JOIN ${q(k.rt)} b ON a.${q(k.c)} = b.${q(k.rc)} WHERE a.${q(k.c)} IS NOT NULL AND b.${q(k.rc)} IS NULL`);
      if (Number(n)) throw new Error(`${n} rows in ${k.t} point to a missing ${k.rt}`);
    }
    result = { tables: Object.keys(m.tables).length, rows, files: m.files, takenAt: m.createdAt, seconds: Math.round((Date.now() - started) / 100) / 10 };
    await platform.query('UPDATE backups SET drilled_at = NOW(), drill_result = ? WHERE id = ?', [`ok: ${rows} rows in ${result.tables} tables, ${result.seconds} s`, id]);
    return result;
  } catch (e) {
    await platform.query('UPDATE backups SET drilled_at = NOW(), drill_result = ? WHERE id = ?', [`failed: ${e.message}`.slice(0, 500), id]);
    throw e;
  } finally {
    await conn?.end();
    if (admin) { await admin.query(`DROP DATABASE IF EXISTS ${q(name)}`); await admin.end(); }
    await fsp.rm(stage, { recursive: true, force: true });
  }
}

async function loadInto(org, stage, manifest) {
  const conn = await dbConnection(org.db_name);
  try {
    await loadRows(conn, org.db_name, stage);
    await syncDirectory(org, conn);
  } finally {
    await conn.end();
  }
  const dest = path.join(storageRoot(), String(org.id));
  await fsp.rm(dest, { recursive: true, force: true });
  const src = path.join(stage, 'files', String(org.id));
  if (fs.existsSync(src)) await fsp.cp(src, dest, { recursive: true });
}

/** Deletes expired backup files and their catalogue rows. Always keeps each company's newest 3. */
export async function pruneBackups(log = () => {}) {
  const [rows] = await platform.query(
    `SELECT id, org_id, kind, file_name, created_at, TIMESTAMPDIFF(DAY, created_at, NOW()) AS age_days,
            ROW_NUMBER() OVER (PARTITION BY org_id ORDER BY created_at DESC, id DESC) AS rn
       FROM backups WHERE status = 'ok'`
  );
  let removed = 0;
  for (const b of rows) {
    const keepDays = b.kind === 'pre_restore' || b.kind === 'pre_close' ? 90 : config.BACKUP_KEEP_DAYS;
    if (b.rn <= 3 || b.age_days <= keepDays) continue;
    if (b.file_name) await fsp.rm(path.join(backupDir(), path.basename(b.file_name)), { force: true });
    await platform.query('DELETE FROM backups WHERE id = ?', [b.id]);
    removed++;
    log(`pruned ${b.file_name}`);
  }
  return removed;
}

/** Backs up every active company. Returns { ok, failed:[{slug,error}] }. */
export async function backupAll({ kind = 'scheduled', log = console.log } = {}) {
  const [orgs] = await platform.query("SELECT id, slug FROM organizations WHERE status = 'active' AND db_name IS NOT NULL ORDER BY id");
  const failed = [];
  let ok = 0;
  for (const o of orgs) {
    try {
      const r = await createBackup(o.id, { kind });
      log(`[backup] ${o.slug}: ${path.basename(r.file)} (${r.bytes} bytes)`);
      await verifyBackup(r.id, r.file);
      if (offsiteEnabled()) {
        try {
          await uploadOffsite(r.file);
          await platform.query('UPDATE backups SET offsite_at = NOW(), offsite_error = NULL WHERE id = ?', [r.id]);
        } catch (e) {
          await platform.query('UPDATE backups SET offsite_error = ? WHERE id = ?', [String(e.message).slice(0, 500), r.id]);
          throw new Error(`copy to S3 failed: ${e.message}`);
        }
      }
      ok++;
    } catch (e) {
      failed.push({ slug: o.slug, error: e.message });
      log(`[backup] ${o.slug} FAILED: ${e.message}`);
    }
  }
  const removed = await pruneBackups(log);
  log(`[backup] done: ${ok} ok, ${failed.length} failed, ${removed} old backups removed`);
  return { ok, failed };
}
