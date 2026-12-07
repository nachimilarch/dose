// Creates a new DOSE company from an old Cipher (PHP) MySQL dump.
//   node scripts/import-cipher-legacy.js <dump.sql> <php-site-folder> "<Company Name>" <company-code> <admin-username>
// Existing bcrypt password hashes are copied, so people sign in with their old password.
// Refuses to touch an existing company. If anything fails, the half-built company is removed.
import fs from 'node:fs/promises';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { provisionOrganization, destroyOrganization } from '../src/provisioning/provision.js';
import { getTenant, closeAllTenantPools } from '../src/db/tenants.js';
import { platform } from '../src/db/platform.js';
import { saveTenantFile, sniffImage } from '../src/files/storage.js';
import { randomToken } from '../src/crypto.js';

const [dumpPath, siteDir, companyName, slug, adminUsername] = process.argv.slice(2);
if (!adminUsername) {
  console.error('Usage: node scripts/import-cipher-legacy.js <dump.sql> <php-site-folder> "<Company Name>" <company-code> <admin-username>');
  process.exit(1);
}

/** Reads the INSERT statements of a phpMyAdmin dump into { table: [ {column: string|null} ] }. */
function parseDump(sql) {
  const tables = {};
  for (const m of sql.matchAll(/INSERT INTO `(\w+)` \(([^)]*)\) VALUES/g)) {
    const cols = [...m[2].matchAll(/`(\w+)`/g)].map((c) => c[1]);
    const rows = (tables[m[1]] ??= []);
    let p = m.index + m[0].length;
    for (;;) {
      while (' \n\r\t,'.includes(sql[p])) p++;
      if (sql[p] === ';') break;
      if (sql[p] !== '(') throw new Error(`Cannot parse table ${m[1]} at offset ${p}`);
      p++;
      const vals = [];
      for (;;) {
        while (' ,'.includes(sql[p])) p++;
        if (sql[p] === ')') { p++; break; }
        if (sql[p] === "'") {
          let s = '';
          for (p++; ; p++) {
            if (sql[p] === '\\') { const c = sql[++p]; s += { n: '\n', r: '\r', t: '\t', 0: '\0' }[c] ?? c; }
            else if (sql[p] === "'") { if (sql[p + 1] === "'") { s += "'"; p++; } else { p++; break; } }
            else s += sql[p];
          }
          vals.push(s);
        } else {
          let q = p;
          while (!',)'.includes(sql[q])) q++;
          const v = sql.slice(p, q).trim();
          vals.push(v === 'NULL' ? null : v);
          p = q;
        }
      }
      rows.push(Object.fromEntries(cols.map((c, i) => [c, vals[i]])));
    }
  }
  return tables;
}

const clean = (s, max) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, max) || null;
const norm = (s) => (s ?? '').toLowerCase().replace(/\bdr\b\.?/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
const user = (s) => (s ?? '').trim().toLowerCase();
const date = (s) => (/^[12]\d{3}-\d\d-\d\d$/.test(s ?? '') ? s : null);
const coord = (s, max) => { const n = Number(s); return s?.trim() && Number.isFinite(n) && n !== 0 && Math.abs(n) <= max ? n : null; };
const title = (u) => u.replace(/^syv\./, '').split(/[._]/).map((w) => w[0]?.toUpperCase() + w.slice(1)).join(' ');

const T = parseDump(await fs.readFile(dumpPath, 'utf8'));
const rows = (t) => T[t] ?? [];

const accounts = [
  ...rows('users').map((u) => ({ username: user(u.username), name: u.EmpName, designation: u.designation, role: u.position, hash: u.password, manager: user(u.manager_id) })),
  ...rows('manager').map((u) => ({ username: user(u.username), name: u.EmpName, designation: clean(u.Designation === 'NA' ? '' : u.Designation, 80), role: 'admin', hash: u.password })),
];
if (!accounts.some((a) => a.username === adminUsername && a.role === 'admin')) throw new Error(`${adminUsername} is not an admin in the dump`);

// Former staff: anyone with field activity but no login any more.
const activity = [['attendance', 'username'], ['docreport', 'username'], ['doctorlist', 'empname'], ['doclist', 'empname'], ['chemlist', 'empname'], ['tourprogram', 'username']];
const known = new Set(accounts.map((a) => a.username));
const former = [...new Set(activity.flatMap(([t, c]) => rows(t).map((r) => user(r[c]))))].filter((u) => u && !known.has(u));

const org = await provisionOrganization({ name: companyName, slug, adminName: 'pending', adminUsername, adminEmail: null, adminPassword: randomToken(32) });
let conn;
try {
  const { db } = await getTenant(org.id);
  conn = await db.getConnection();
  await conn.beginTransaction();
  const q = async (sql, p) => (await conn.query(sql, p))[0];
  const bulk = async (sql, values) => { for (let i = 0; i < values.length; i += 1000) await q(sql, [values.slice(i, i + 1000)]); };

  // ---- people ----
  const uid = {};
  for (const a of accounts) {
    if (!/^\$2[aby]\$\d\d\$.{53}$/.test(a.hash)) throw new Error(`Unrecognised password hash for ${a.username}`);
    const role = ['admin', 'L3', 'L2', 'L1'].includes(a.role) ? a.role : 'L1';
    const vals = [a.hash, clean(a.name, 100), clean(a.designation, 80), role];
    if (a.username === adminUsername) {
      await q('UPDATE users SET password_hash=?, full_name=?, designation=?, role=? WHERE username=?', [...vals, a.username]);
      uid[a.username] = (await q('SELECT id FROM users WHERE username=?', [a.username]))[0].id;
    } else {
      uid[a.username] = (await q('INSERT INTO users (password_hash, full_name, designation, role, username) VALUES (?,?,?,?,?)', [...vals, a.username])).insertId;
    }
  }
  for (const u of former) {
    const unusable = await bcrypt.hash(randomToken(32), 10);
    uid[u] = (await q("INSERT INTO users (username, password_hash, full_name, designation, role, status) VALUES (?,?,?,?,'L1','resigned')", [u, unusable, title(u), 'Former staff'])).insertId;
  }
  for (const u of [...accounts.filter((a) => a.role !== 'admin'), ...former.map((username) => ({ username, manager: adminUsername }))]) {
    for (const m of (u.manager ?? '').split(',').map(user)) {
      if (uid[m] && m !== u.username) await q('INSERT IGNORE INTO user_managers (user_id, manager_id) VALUES (?,?)', [uid[u.username], uid[m]]);
    }
  }

  // ---- doctors: one per name + address from the master list, shared between the people who list them ----
  const byKey = new Map(), byName = new Map(), byUserName = new Map(), assigned = new Set();
  const addDoctor = async (d) => {
    const id = (await q('INSERT INTO doctors SET ?', [d])).insertId;
    const n = norm(d.name);
    if (!byName.has(n)) byName.set(n, id);
    return id;
  };
  for (const r of rows('doclist')) {
    const name = clean(r.docname, 120);
    if (!name) continue;
    const key = `${norm(name)}|${norm(r.area) || `${r.latitude},${r.longitude}`}`;
    let id = byKey.get(key);
    if (!id) {
      id = await addDoctor({ name, category: clean(r.category, 40), area: clean(r.hq || r.area, 80), hq: clean(r.hq, 80), address: clean(r.area, 255), latitude: coord(r.latitude, 90), longitude: coord(r.longitude, 180), birthday: date(r.Birthday), anniversary: date(r.Anniversary) });
      byKey.set(key, id);
    }
    const u = uid[user(r.empname)];
    if (u) { assigned.add(`${id},${u}`); byUserName.set(`${u}|${norm(name)}`, id); }
  }
  await bulk('INSERT INTO doctor_assignments (doctor_id, user_id) VALUES ?', [...assigned].map((s) => s.split(',').map(Number)));
  const fromMaster = byKey.size;
  // Names that only appear in plans or reports are kept as inactive doctors so history stays complete.
  const doctorId = async (u, rawName, category) => {
    const name = clean(rawName, 120) ?? 'Unnamed';
    return byUserName.get(`${u}|${norm(name)}`) ?? byName.get(norm(name)) ?? addDoctor({ name, category: clean(category, 40), is_active: 0 });
  };

  // ---- call plans (old doctorlist) ----
  const plans = [];
  for (const r of rows('doctorlist')) {
    const u = uid[user(r.empname)], d = date(r.date);
    if (u && d) plans.push([u, await doctorId(u, r.docname, r.category), d]);
  }
  await bulk('INSERT IGNORE INTO call_plans (user_id, doctor_id, plan_date) VALUES ?', plans);

  // ---- daily call reports ----
  const visits = [];
  for (const r of rows('docreport')) {
    const u = uid[user(r.username)], d = date(r._date);
    if (!u || !d) throw new Error(`Visit ${r.sno} has no user or date`);
    const lat = coord(r.latitude, 90), lng = coord(r.longitude, 180);
    // Old rows sometimes hold a note ("doctor feedback") where the latitude should be.
    const note = lat === null && /[a-z]{3}/i.test(r.latitude ?? '') ? clean(r.latitude, 255) : null;
    visits.push([u, await doctorId(u, r.docname), d, r.time || null, clean(r.work_type, 40), uid[user(r.manager_id)] ?? null, note, lat !== null && lng !== null ? lat : null, lat !== null && lng !== null ? lng : null, `legacy-${r.sno}`]);
  }
  await bulk('INSERT INTO dcr_visits (user_id, doctor_id, visit_date, visit_time, work_type, joint_work_user_id, outcome, latitude, longitude, client_ref) VALUES ?', visits);

  // ---- attendance: one row per person per day ----
  const days = new Map();
  for (const r of rows('attendance')) {
    const u = uid[user(r.username)], d = date(r.date);
    if (u && d) days.set(`${u}|${d}`, [u, d, clean(r.work_type || r.work, 40)]);
  }
  await bulk('INSERT INTO attendance (user_id, work_date, work_type) VALUES ?', [...days.values()]);

  // ---- chemists and the doctors they serve ----
  const chem = new Map(), chemUsers = new Set(), docChem = new Set();
  for (const r of rows('chemlist')) {
    const name = clean(r.Name, 150);
    if (!name) continue;
    const key = `${norm(name)}|${norm(r.Address)}`;
    if (!chem.has(key)) chem.set(key, (await q('INSERT INTO chemists (name, address, type) VALUES (?,?,?)', [name, clean(r.Address, 255), 'retailer'])).insertId);
    const u = uid[user(r.empname)];
    if (u) chemUsers.add(`${chem.get(key)},${u}`);
    const doc = byUserName.get(`${u}|${norm(r.docname)}`) ?? byName.get(norm(r.docname));
    if (doc) docChem.add(`${doc},${chem.get(key)}`);
  }
  const pairs = (s) => [...s].map((x) => x.split(',').map(Number));
  if (chemUsers.size) await bulk('INSERT INTO chemist_assignments (chemist_id, user_id) VALUES ?', pairs(chemUsers));
  if (docChem.size) await bulk('INSERT INTO doctor_chemists (doctor_id, chemist_id) VALUES ?', pairs(docChem));

  // ---- tour plans and holidays ----
  for (const r of rows('tourprogram')) {
    const u = uid[user(r.username)], d = date(r.date);
    if (u && d) await q('INSERT IGNORE INTO tour_plans (user_id, plan_date, work_type, area, note) VALUES (?,?,?,?,?)', [u, d, 'Field Work', clean(`${r.area_from} to ${r.area_to}`, 120), `Doctors ${r.no_doc}, chemists ${r.no_chem}, POB ${r.pob}`]);
  }
  for (const r of rows('holidays')) {
    if (date(r.date)) await q('INSERT IGNORE INTO holidays (holiday_date, title) VALUES (?,?)', [r.date, clean(r.events, 100)]);
  }

  // ---- products and detailing images ----
  const files = new Map((await fs.readdir(siteDir)).map((f) => [f.toLowerCase(), f]));
  const codes = new Set(), missing = [];
  for (const r of rows('products')) {
    const name = clean(r.Product_Name, 150);
    if (!name) continue;
    let code = name.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 36);
    if (codes.has(code)) code += `-${r.sno}`;
    codes.add(code);
    const pid = (await q('INSERT INTO products (code, name) VALUES (?,?)', [code, name])).insertId;
    let order = 0;
    for (const img of (r.imgpath ?? '').split(',').map((s) => s.trim()).filter(Boolean)) {
      const f = files.get(img.toLowerCase());
      const buf = f && (await fs.readFile(path.join(siteDir, f)));
      const kind = buf && sniffImage(buf);
      if (!kind) { missing.push(img); continue; }
      const rel = await saveTenantFile(org.id, 'detailing', buf, kind.ext);
      await q('INSERT INTO detailing_assets (product_id, file_path, original_name, mime_type, size_bytes, sort_order, uploaded_by) VALUES (?,?,?,?,?,?,?)', [pid, rel, f, kind.mime, buf.length, ++order, uid[adminUsername]]);
    }
  }

  await conn.commit();
  for (const a of accounts) await platform.query('INSERT IGNORE INTO user_directory (org_id, username) VALUES (?,?)', [org.id, a.username]);

  const report = {};
  for (const t of ['users', 'doctors', 'doctor_assignments', 'call_plans', 'dcr_visits', 'attendance', 'chemists', 'doctor_chemists', 'tour_plans', 'holidays', 'products', 'detailing_assets']) {
    report[t] = (await q(`SELECT COUNT(*) AS n FROM ${t}`))[0].n;
  }
  console.log({ company: slug, ...report, doctorsFromMaster: fromMaster, formerStaff: former.length, missingImages: missing });
  console.table(await q(`SELECT u.username, u.full_name, u.role,
    (SELECT COUNT(*) FROM dcr_visits v WHERE v.user_id=u.id) AS visits,
    (SELECT COUNT(*) FROM doctor_assignments d WHERE d.user_id=u.id) AS doctors
    FROM users u WHERE u.status='active' ORDER BY u.role DESC, u.username`));
  const [[sub]] = await platform.query('SELECT status, seats, trial_ends_at FROM subscriptions WHERE org_id=?', [org.id]);
  console.log(sub);
} catch (e) {
  await conn?.rollback().catch(() => {});
  conn?.release();
  conn = null;
  await destroyOrganization(org.id);
  await fs.rm(path.resolve(process.env.STORAGE_DIR || './storage', String(org.id)), { recursive: true, force: true });
  throw e;
} finally {
  conn?.release();
  await closeAllTenantPools();
  await platform.end();
}
