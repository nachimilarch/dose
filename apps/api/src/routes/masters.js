import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { requireAuth, requireRole, requireWritableSubscription, teamUserIds } from '../middleware/auth.js';
import { registerImporter, optText, optNum, optDate } from '../imports/engine.js';
import { platform } from '../db/platform.js';
import { randomToken } from '../crypto.js';

// Chemists, plus bulk upload of doctors, chemists, team members and targets.
const router = Router();
router.use(requireAuth, requireWritableSubscription);

// ---------------- chemists ----------------
const chemistSchema = z.object({
  code: optText(30),
  name: z.string().trim().min(2).max(150),
  address: optText(255),
  phone: optText(20),
  dl_number: optText(40),
  gst_number: optText(20),
  type: optText(40),
  assignTo: z.array(z.number().int().positive()).max(20).default([]),
});

router.get('/chemists', async (req, res) => {
  if (req.user.role === 'admin') {
    const [rows] = await req.db.query('SELECT * FROM chemists WHERE is_active = 1 ORDER BY name');
    return res.json(rows);
  }
  const ids = [req.user.id, ...(await teamUserIds(req.db, req.user.id))];
  const [rows] = await req.db.query(
    `SELECT DISTINCT c.* FROM chemists c JOIN chemist_assignments a ON a.chemist_id = c.id
      WHERE c.is_active = 1 AND a.user_id IN (?) ORDER BY c.name`,
    [ids]
  );
  res.json(rows);
});

router.post('/chemists', requireRole('admin', 'L3', 'L2'), async (req, res) => {
  const p = chemistSchema.safeParse(req.body);
  if (!p.success) return res.status(400).json({ error: p.error.issues[0].message });
  const c = p.data;
  try {
    const [r] = await req.db.query(
      'INSERT INTO chemists (code, name, address, phone, dl_number, gst_number, type) VALUES (?,?,?,?,?,?,?)',
      [c.code, c.name, c.address, c.phone, c.dl_number, c.gst_number, c.type]
    );
    for (const uid of c.assignTo) await req.db.query('INSERT IGNORE INTO chemist_assignments (chemist_id, user_id) SELECT ?, id FROM users WHERE id = ?', [r.insertId, uid]);
    res.status(201).json({ id: r.insertId });
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'A chemist with this code already exists' });
    throw e;
  }
});

// ---------------- helpers shared by the importers ----------------
const splitNames = (s) => (s ? String(s).split(/[;,]/).map((x) => x.trim().toLowerCase()).filter(Boolean) : []);
const assignedTo = z.string().trim().max(500).nullish().transform((v) => splitNames(v));

/** Turns usernames named in the file into user ids; unknown or inactive ones become row errors. */
async function resolveAssignees(db, items) {
  const names = [...new Set(items.flatMap((i) => i.data.assigned_to))];
  const known = new Map();
  if (names.length) {
    const [rows] = await db.query("SELECT id, username FROM users WHERE status = 'active' AND username IN (?)", [names]);
    rows.forEach((r) => known.set(r.username, r.id));
  }
  const out = [], errors = [];
  for (const it of items) {
    const bad = it.data.assigned_to.find((u) => !known.has(u));
    if (bad) { errors.push({ row: it.row, message: `assigned_to: no active user "${bad}"` }); continue; }
    out.push({ row: it.row, data: { ...it.data, userIds: it.data.assigned_to.map((u) => known.get(u)) } });
  }
  return { items: out, errors };
}

const keep = (col) => `${col} = COALESCE(?, ${col})`; // a blank cell never erases what is already stored

/** Shared commit for doctors and chemists: match by company code, else by name + place; update or insert; add assignments. */
async function commitMasters(conn, items, { table, assignTable, fk, placeField, fields }) {
  const codes = items.map((i) => i.data.code).filter(Boolean);
  const names = [...new Set(items.map((i) => i.data.name.toLowerCase()))];
  const [byCode] = codes.length ? await conn.query(`SELECT id, code FROM ${table} WHERE code IN (?)`, [codes]) : [[]];
  const [byName] = await conn.query(`SELECT id, name, ${placeField} AS place FROM ${table} WHERE LOWER(name) IN (?)`, [names]);
  const codeMap = new Map(byCode.map((r) => [r.code, r.id]));
  const nameMap = new Map(byName.map((r) => [`${r.name.toLowerCase()}|${(r.place || '').toLowerCase()}`, r.id]));
  const used = new Set();
  let inserted = 0, updated = 0;
  for (const { data: d } of items) {
    let id = (d.code && codeMap.get(d.code)) || nameMap.get(`${d.name.toLowerCase()}|${(d[placeField] || '').toLowerCase()}`) || null;
    if (id && used.has(id)) id = null; // two different rows must not collapse onto one existing record
    const vals = fields.map((f) => d[f]);
    if (id) {
      await conn.query(`UPDATE ${table} SET name = ?, ${fields.map(keep).join(', ')}, is_active = 1 WHERE id = ?`, [d.name, ...vals, id]);
      updated++;
    } else {
      const [r] = await conn.query(`INSERT INTO ${table} (name, ${fields.join(', ')}) VALUES (?${', ?'.repeat(fields.length)})`, [d.name, ...vals]);
      id = r.insertId;
      inserted++;
    }
    used.add(id);
    for (const uid of d.userIds) await conn.query(`INSERT IGNORE INTO ${assignTable} (${fk}, user_id) VALUES (?, ?)`, [id, uid]);
  }
  return { inserted, updated };
}

// ---------------- doctors ----------------
const doctorRow = z.object({
  code: optText(30),
  name: z.string().trim().min(2).max(120),
  category: optText(40),
  speciality: optText(80),
  area: optText(80),
  hq: optText(80),
  ex_station: z.preprocess((v) => (/^(1|y|yes|true)$/i.test(String(v ?? '').trim()) ? 1 : 0), z.number()),
  address: optText(255),
  phone: optText(20),
  birthday: optDate,
  anniversary: optDate,
  latitude: optNum(90, { min: -90 }),
  longitude: optNum(180, { min: -180 }),
  assigned_to: assignedTo,
});
registerImporter(router, {
  path: 'doctors',
  kind: 'doctors',
  templateName: 'doctors-template.csv',
  templateCsv: 'code,name,category,speciality,area,hq,address,phone,birthday,anniversary,assigned_to\nD001,Dr Anil Rao,A,Cardiologist,Indiranagar,Bengaluru,12 MG Road,9876543210,1975-04-12,2001-11-20,ravi;meera\n',
  aliases: {
    code: ['code', 'doctor_code', 'doctor code', 'id'],
    name: ['name', 'doctor', 'doctor_name', 'doctor name', 'docname'],
    category: ['category', 'class', 'grade'],
    speciality: ['speciality', 'specialty', 'specialisation', 'specialization'],
    area: ['area', 'location', 'locality'],
    hq: ['hq', 'headquarter', 'headquarters'],
    ex_station: ['ex_station', 'ex station', 'exstation', 'ex-station'],
    address: ['address'],
    phone: ['phone', 'contact', 'mobile', 'phone number'],
    birthday: ['birthday', 'dob', 'date of birth'],
    anniversary: ['anniversary'],
    latitude: ['latitude', 'lat'],
    longitude: ['longitude', 'lng', 'long'],
    assigned_to: ['assigned_to', 'assigned to', 'rep', 'reps', 'empname', 'username'],
  },
  required: ['name'],
  schema: doctorRow,
  keyOf: (d) => (d.code ? `c:${d.code}` : `n:${d.name.toLowerCase()}|${(d.area || '').toLowerCase()}`),
  prepare: resolveAssignees,
  commit: (conn, items) => commitMasters(conn, items, {
    table: 'doctors', assignTable: 'doctor_assignments', fk: 'doctor_id', placeField: 'area',
    fields: ['code', 'category', 'speciality', 'area', 'hq', 'ex_station', 'address', 'phone', 'birthday', 'anniversary', 'latitude', 'longitude'],
  }),
  sample: ({ userIds, ...d }) => d,
});

// ---------------- chemists ----------------
const chemistRow = z.object({
  code: optText(30),
  name: z.string().trim().min(2).max(150),
  address: optText(255),
  phone: optText(20),
  dl_number: optText(40),
  gst_number: optText(20),
  type: optText(40),
  assigned_to: assignedTo,
});
registerImporter(router, {
  path: 'chemists',
  kind: 'chemists',
  templateName: 'chemists-template.csv',
  templateCsv: 'code,name,address,phone,dl_number,gst_number,type,assigned_to\nC001,Sri Medicals,5 Church St,9876500000,KA-B-12345,29ABCDE1234F1Z5,Retailer,ravi\n',
  aliases: {
    code: ['code', 'chemist_code', 'chemist code', 'customer_id', 'customer id', 'id'],
    name: ['name', 'chemist', 'chemist_name', 'chemist name', 'customer', 'custname'],
    address: ['address'],
    phone: ['phone', 'contact', 'mobile', 'phone number'],
    dl_number: ['dl_number', 'dl number', 'dl no', 'drug license', 'drug licence'],
    gst_number: ['gst_number', 'gst number', 'gstin', 'gst no'],
    type: ['type', 'kind'],
    assigned_to: ['assigned_to', 'assigned to', 'rep', 'reps', 'empname', 'username'],
  },
  required: ['name'],
  schema: chemistRow,
  keyOf: (d) => (d.code ? `c:${d.code}` : `n:${d.name.toLowerCase()}|${(d.address || '').toLowerCase()}`),
  prepare: resolveAssignees,
  commit: (conn, items) => commitMasters(conn, items, {
    table: 'chemists', assignTable: 'chemist_assignments', fk: 'chemist_id', placeField: 'address',
    fields: ['code', 'address', 'phone', 'dl_number', 'gst_number', 'type'],
  }),
  sample: ({ userIds, ...d }) => d,
});

// ---------------- team members ----------------
const ROLES = { admin: 'admin', l3: 'L3', l2: 'L2', l1: 'L1' };
const userRow = z.object({
  username: z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,50}$/, 'must be 3-50 letters, digits, . _ -'),
  full_name: z.string().trim().min(2).max(100),
  role: z.string().trim().toLowerCase().refine((r) => r in ROLES, 'must be admin, L3, L2 or L1').transform((r) => ROLES[r]),
  designation: optText(80),
  email: z.string().trim().toLowerCase().email('is not a valid email').max(190).or(z.literal('')).nullish().transform((v) => v || null),
  phone: optText(20),
  manager: z.string().trim().toLowerCase().max(50).nullish().transform((v) => v || null),
  password: z.string().max(128).nullish().transform((v) => v || null).refine((v) => v === null || v.length >= 10, 'must be at least 10 characters (or leave blank to generate one)'),
});
registerImporter(router, {
  path: 'users',
  kind: 'users',
  maxRows: 100, // each password is hashed, so keep uploads small
  templateName: 'team-template.csv',
  templateCsv: 'username,full_name,role,designation,email,phone,manager,password\nmeera,Meera Nair,L2,Area Manager,meera@example.com,9876500001,,\nravi,Ravi Kumar,L1,Field Executive,ravi@example.com,9876500002,meera,\n',
  aliases: {
    username: ['username', 'user', 'login'],
    full_name: ['full_name', 'full name', 'name', 'empname'],
    role: ['role', 'level', 'position'],
    designation: ['designation', 'title'],
    email: ['email', 'e-mail'],
    phone: ['phone', 'mobile', 'contact'],
    manager: ['manager', 'reports_to', 'reports to', 'manager_username'],
    password: ['password', 'temp_password', 'temporary password'],
  },
  required: ['username', 'full_name', 'role'],
  schema: userRow,
  keyOf: (u) => `u:${u.username}`,
  async prepare(db, items, req) {
    const errors = [];
    const [existing] = await db.query('SELECT username, role, status FROM users');
    const taken = new Set(existing.map((u) => u.username));
    const existingManagers = new Set(existing.filter((u) => u.status === 'active' && u.role !== 'L1').map((u) => u.username));
    let ok = items.filter((it) => {
      if (taken.has(it.data.username)) { errors.push({ row: it.row, message: `username: "${it.data.username}" already exists` }); return false; }
      return true;
    });
    // Managers may be people already in the company or people listed in this same file.
    const inFile = new Map(ok.map((it) => [it.data.username, it.data]));
    const chain = (start) => { const seen = new Set([start]); let cur = inFile.get(start)?.manager; while (cur && inFile.has(cur)) { if (seen.has(cur)) return true; seen.add(cur); cur = inFile.get(cur).manager; } return false; };
    ok = ok.filter((it) => {
      const m = it.data.manager;
      if (!m) return true;
      const fileMgr = inFile.get(m);
      if (!(fileMgr ? fileMgr.role !== 'L1' : existingManagers.has(m))) { errors.push({ row: it.row, message: `manager: "${m}" is not a manager (L2/L3/admin) in this company or file` }); return false; }
      if (chain(it.data.username)) { errors.push({ row: it.row, message: `manager: "${m}" would create a reporting loop` }); return false; }
      return true;
    });
    // A manager row that failed takes its reports with it, so nobody is silently left without a manager.
    const okNames = new Set(ok.map((it) => it.data.username));
    ok = ok.filter((it) => {
      const m = it.data.manager;
      if (m && inFile.has(m) && !okNames.has(m)) { errors.push({ row: it.row, message: `manager: "${m}" was not imported because of an error on its own row` }); return false; }
      return true;
    });
    const [[{ n }]] = await db.query("SELECT COUNT(*) AS n FROM users WHERE status = 'active'");
    const [[sub]] = await platform.query('SELECT seats FROM subscriptions WHERE org_id = ?', [req.org.id]);
    if (sub && n + ok.length > sub.seats) return { refusal: `Your plan allows ${sub.seats} active users, admins included, and you already have ${n}. This file would add ${ok.length}. Add users to your plan in Billing first.` };
    return { items: ok, errors };
  },
  async commit(conn, items) {
    const generated = [];
    const ids = new Map();
    for (const { data: u } of items) {
      const pw = u.password || randomToken(9); // 12 URL-safe characters
      if (!u.password) generated.push({ username: u.username, password: pw });
      const [r] = await conn.query(
        'INSERT INTO users (username, password_hash, full_name, designation, role, email, phone) VALUES (?,?,?,?,?,?,?)',
        [u.username, await bcrypt.hash(pw, 11), u.full_name, u.designation, u.role, u.email, u.phone]
      );
      ids.set(u.username, r.insertId);
    }
    for (const { data: u } of items) {
      if (!u.manager) continue;
      const managerId = ids.get(u.manager) ?? (await conn.query('SELECT id FROM users WHERE username = ?', [u.manager]))[0][0]?.id;
      await conn.query('INSERT INTO user_managers (user_id, manager_id) VALUES (?, ?)', [ids.get(u.username), managerId]);
    }
    return { inserted: items.length, updated: 0, extra: { generatedPasswords: generated } };
  },
  async afterCommit(req, items) {
    for (const { data: u } of items) {
      await platform.query('INSERT INTO user_directory (org_id, username, email) VALUES (?,?,?)', [req.org.id, u.username, u.email]);
    }
  },
  sample: ({ password, ...u }) => u,
});

// ---------------- targets ----------------
const monthCell = z.string().trim().refine((s) => /^\d{4}-(0[1-9]|1[0-2])(-\d{2})?$/.test(s), 'must be a month like 2026-11').transform((s) => `${s.slice(0, 7)}-01`);
const intCell = z.preprocess((v) => (v === '' || v == null ? null : Number(v)), z.number({ invalid_type_error: 'must be a number' }).int('must be a whole number').min(0).max(10_000_000).nullable());
const targetRow = z.object({
  username: z.string().trim().toLowerCase().min(1),
  product_code: z.string().trim().min(1).max(40),
  month: monthCell,
  target_qty: intCell,
  target_value: optNum(1e10),
  achieved_qty: intCell,
  achieved_value: optNum(1e10),
});
registerImporter(router, {
  path: 'targets',
  kind: 'targets',
  templateName: 'targets-template.csv',
  templateCsv: 'username,product_code,month,target_qty,target_value,achieved_qty,achieved_value\nravi,P001,2026-11,200,24000,,\n',
  aliases: {
    username: ['username', 'user', 'rep', 'empname'],
    product_code: ['product_code', 'product code', 'code', 'product'],
    month: ['month', 'date'],
    target_qty: ['target_qty', 'target qty', 'qty', 'target quantity'],
    target_value: ['target_value', 'target value', 'value'],
    achieved_qty: ['achieved_qty', 'achieve_qty', 'achieved qty'],
    achieved_value: ['achieved_value', 'achieve_value', 'achieved value'],
  },
  required: ['username', 'product_code', 'month'],
  schema: targetRow,
  keyOf: (t) => `t:${t.username}|${t.product_code}|${t.month}`,
  async prepare(db, items) {
    const [users] = await db.query("SELECT id, username FROM users WHERE status = 'active' AND username IN (?)", [[...new Set(items.map((i) => i.data.username))]]);
    const [prods] = await db.query('SELECT id, code FROM products WHERE is_active = 1 AND code IN (?)', [[...new Set(items.map((i) => i.data.product_code))]]);
    const u = new Map(users.map((r) => [r.username, r.id])), p = new Map(prods.map((r) => [r.code, r.id]));
    const out = [], errors = [];
    for (const it of items) {
      if (!u.has(it.data.username)) { errors.push({ row: it.row, message: `username: no active user "${it.data.username}"` }); continue; }
      if (!p.has(it.data.product_code)) { errors.push({ row: it.row, message: `product_code: no product "${it.data.product_code}". Import products first.` }); continue; }
      out.push({ row: it.row, data: { ...it.data, userId: u.get(it.data.username), productId: p.get(it.data.product_code) } });
    }
    return { items: out, errors };
  },
  async commit(conn, items) {
    let inserted = 0, updated = 0;
    for (const { data: t } of items) {
      const [[ex]] = await conn.query('SELECT id FROM targets WHERE user_id = ? AND product_id = ? AND month = ?', [t.userId, t.productId, t.month]);
      await conn.query(
        `INSERT INTO targets (user_id, product_id, month, target_qty, target_value, achieved_qty, achieved_value) VALUES (?,?,?,?,?,?,?)
         ON DUPLICATE KEY UPDATE target_qty = VALUES(target_qty), target_value = VALUES(target_value),
           achieved_qty = COALESCE(?, achieved_qty), achieved_value = COALESCE(?, achieved_value)`,
        [t.userId, t.productId, t.month, t.target_qty ?? 0, t.target_value ?? 0, t.achieved_qty ?? 0, t.achieved_value ?? 0, t.achieved_qty, t.achieved_value]
      );
      if (ex) updated++; else inserted++;
    }
    return { inserted, updated };
  },
  sample: ({ userId, productId, ...t }) => t,
});

export default router;
