import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole, requireWritableSubscription } from '../middleware/auth.js';
import { bad, todayIST } from '../lib/access.js';
import { OWN } from '../lib/purgeUser.js';
import { NOTICES, AI_DISCLOSURE } from '../lib/legal.js';
import { audit } from '../lib/audit.js';
import { unsealRow } from '../lib/sealed.js';
import { notify } from '../notify/notify.js';
import { RETENTION } from '../lib/retention.js';

/**
 * Privacy tooling (DPDP Act 2023 / IT Act): notices people acknowledge (location tracking), a person's own data export,
 * and for the company admin: exports for one employee or doctor, erasing a doctor's identity, a register of data requests
 * with due dates, retention settings and the company audit log. Everything stays inside the company's own database.
 */
const router = Router();
router.use('/privacy', requireAuth);
const admin = [requireRole('admin')];
const adminWrite = [requireRole('admin'), requireWritableSubscription];

const idParam = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};

// ---------------- notices and consent ----------------

/** Latest action per purpose for one person: { location: { action, version, at } }. */
async function consentState(db, userId) {
  const [rows] = await db.query(
    `SELECT c.purpose, c.version, c.action, c.created_at FROM consents c
      WHERE c.user_id = ? AND c.id = (SELECT MAX(id) FROM consents x WHERE x.user_id = c.user_id AND x.purpose = c.purpose)`, [userId]);
  return Object.fromEntries(rows.map((r) => [r.purpose, { action: r.action, version: r.version, at: r.created_at }]));
}

// What the signed-in person still needs to see: a notice is pending when it was never acknowledged, or an older version was.
router.get('/privacy/notices', async (req, res) => {
  const state = await consentState(req.db, req.user.id);
  const pending = Object.entries(NOTICES)
    .filter(([purpose, version]) => !(state[purpose]?.action === 'granted' && state[purpose]?.version === version))
    .map(([purpose, version]) => ({ purpose, version, withdrawn: state[purpose]?.action === 'withdrawn' }));
  res.json({ versions: NOTICES, mine: state, pending });
});

router.post('/privacy/consents', async (req, res) => {
  const p = z.object({
    purpose: z.enum(Object.keys(NOTICES)),
    version: z.string().max(30),
    action: z.enum(['granted', 'withdrawn']),
  }).safeParse(req.body);
  if (!p.success) return bad(res, p);
  if (req.impersonator) return res.status(403).json({ error: 'Only the person themselves can acknowledge a notice, not support staff.' });
  if (p.data.version !== NOTICES[p.data.purpose]) return res.status(409).json({ error: 'This notice has been updated. Reload the page to read the current version.' });
  await req.db.query('INSERT INTO consents (user_id, purpose, version, action, ip, user_agent) VALUES (?,?,?,?,?,?)',
    [req.user.id, p.data.purpose, p.data.version, p.data.action, req.ip, String(req.headers['user-agent'] || '').slice(0, 255)]);
  res.status(201).json({ ok: true, mine: await consentState(req.db, req.user.id) });
});

// Admin: who has acknowledged each notice, and who has not or has withdrawn.
router.get('/privacy/consents', ...admin, async (req, res) => {
  const [users] = await req.db.query("SELECT id, full_name, username, role, status FROM users WHERE status = 'active' ORDER BY full_name");
  const [rows] = await req.db.query(
    `SELECT c.user_id, c.purpose, c.version, c.action, c.created_at FROM consents c
      WHERE c.id IN (SELECT MAX(id) FROM consents GROUP BY user_id, purpose)`);
  const by = new Map();
  for (const r of rows) by.set(`${r.user_id}:${r.purpose}`, r);
  res.json({
    versions: NOTICES,
    people: users.map((u) => ({
      id: u.id, name: u.full_name, username: u.username, role: u.role,
      notices: Object.fromEntries(Object.entries(NOTICES).map(([purpose, version]) => {
        const r = by.get(`${u.id}:${purpose}`);
        return [purpose, r ? { action: r.action, version: r.version, current: r.version === version, at: r.created_at } : null];
      })),
    })),
  });
});

// ---------------- data exports (right of access) ----------------

/** Every row DOSE holds about one employee: their profile and each table in the removal list (purgeUser.OWN). */
async function employeeData(db, id) {
  const [[user]] = await db.query('SELECT id, username, full_name, designation, role, email, phone, status, created_at FROM users WHERE id = ?', [id]);
  if (!user) return null;
  const out = { person: user, records: {} };
  const seen = new Set();
  for (const [table, column] of OWN) {
    const key = `${table}.${column}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const [rows] = await db.query('SELECT * FROM ?? WHERE ?? = ?', [table, column, id]);
    if (rows.length) out.records[key] = rows.map((r) => unsealRow(table, r));
  }
  const [consents] = await db.query('SELECT purpose, version, action, ip, created_at FROM consents WHERE user_id = ? ORDER BY id', [id]);
  if (consents.length) out.records['consents.user_id'] = consents;
  return out;
}

/** Every row that mentions one doctor: the doctor record and each table with a doctor_id column. */
async function doctorData(db, id) {
  const [[doctor]] = await db.query('SELECT * FROM doctors WHERE id = ?', [id]);
  if (!doctor) return null;
  const [cols] = await db.query(
    "SELECT TABLE_NAME AS t FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND COLUMN_NAME = 'doctor_id' ORDER BY TABLE_NAME");
  const out = { doctor, records: {} };
  for (const { t } of cols) {
    const [rows] = await db.query('SELECT * FROM ?? WHERE doctor_id = ?', [t, id]);
    if (rows.length) out.records[t] = rows;
  }
  // Samples and gifts handed over on this doctor's calls.
  const [items] = await db.query(
    `SELECT vi.* FROM dcr_visit_items vi JOIN dcr_visits v ON v.id = vi.visit_id WHERE v.doctor_id = ?`, [id]);
  if (items.length) out.records.dcr_visit_items = items;
  return out;
}

const sendJson = (res, filename, data) => {
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.json({ exportedAt: new Date().toISOString(), ...data });
};

// Anyone: a copy of their own data.
router.get('/privacy/me/export', async (req, res) => {
  const data = await employeeData(req.db, req.user.id);
  audit(req, 'privacy.self_export', 'user', req.user.id);
  sendJson(res, `my-data-${req.user.username}.json`, data);
});

router.get('/privacy/people/:id/export', ...admin, async (req, res) => {
  const id = idParam(req.params.id);
  const data = id && (await employeeData(req.db, id));
  if (!data) return res.status(404).json({ error: 'Person not found' });
  audit(req, 'privacy.employee_export', 'user', id);
  sendJson(res, `employee-${id}-data.json`, data);
});

router.get('/privacy/doctors/:id/export', ...admin, async (req, res) => {
  const id = idParam(req.params.id);
  const data = id && (await doctorData(req.db, id));
  if (!data) return res.status(404).json({ error: 'Doctor not found' });
  audit(req, 'privacy.doctor_export', 'doctor', id);
  sendJson(res, `doctor-${id}-data.json`, data);
});

// ---------------- erasure ----------------

// Erases a doctor's personal details on request. Visit, sample and RCPA records stay for the company's books and
// marketing-code records, but no longer say who the doctor was. Cannot be undone, so the caller must confirm.
router.post('/privacy/doctors/:id/anonymise', ...adminWrite, async (req, res) => {
  const id = idParam(req.params.id);
  const p = z.object({ confirm: z.literal(true, { error: 'Confirm that the details should be erased' }), requestId: z.number().int().positive().optional() }).safeParse(req.body);
  if (!p.success) return bad(res, p);
  const [[d]] = await req.db.query('SELECT id, anonymised_at FROM doctors WHERE id = ?', [id]);
  if (!d) return res.status(404).json({ error: 'Doctor not found' });
  if (d.anonymised_at) return res.status(409).json({ error: 'This doctor has already been erased' });
  const conn = await req.db.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query(
      `UPDATE doctors SET name = ?, code = NULL, phone = NULL, address = NULL, birthday = NULL, anniversary = NULL,
              latitude = NULL, longitude = NULL, location_set_by = NULL, location_set_at = NULL, is_active = 0, anonymised_at = NOW()
        WHERE id = ?`, [`Erased doctor #${id}`, id]);
    await conn.query('DELETE FROM doctor_assignments WHERE doctor_id = ?', [id]);
    if (p.data.requestId) {
      await conn.query("UPDATE privacy_requests SET status = 'done', closed_at = NOW(), handled_by = ?, outcome = COALESCE(outcome, 'Doctor details erased') WHERE id = ?", [req.user.id, p.data.requestId]);
    }
    await conn.query('INSERT INTO audit_log (user_id, action, entity, entity_id, meta) VALUES (?,?,?,?,?)',
      [req.user.id, 'privacy.doctor_erased', 'doctor', String(id), JSON.stringify({ requestId: p.data.requestId ?? null })]);
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
  res.json({ ok: true });
});

// ---------------- request register ----------------

const DEFAULT_DUE_DAYS = 30; // the company's own target; the law's outer limits are for its lawyer to confirm
const reqSchema = z.object({
  subjectKind: z.enum(['employee', 'doctor', 'chemist', 'other']),
  subjectRef: z.string().trim().max(40).optional().nullable(),
  subjectName: z.string().trim().min(1, 'Who is the request from?').max(150),
  kind: z.enum(['access', 'correction', 'erasure', 'grievance', 'withdraw_consent', 'nomination', 'other']),
  details: z.string().trim().max(4000).optional().nullable(),
  receivedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  dueDays: z.number().int().min(1).max(365).optional(),
});

router.get('/privacy/requests', ...admin, async (req, res) => {
  const [rows] = await req.db.query(
    `SELECT r.*, c.full_name AS created_by_name, h.full_name AS handled_by_name, (r.status IN ('open','in_progress') AND r.due_on < ?) AS overdue
       FROM privacy_requests r LEFT JOIN users c ON c.id = r.created_by LEFT JOIN users h ON h.id = r.handled_by
      ORDER BY r.status IN ('done','rejected'), r.due_on, r.id DESC LIMIT 500`, [todayIST()]);
  res.json(rows.map((r) => ({ ...r, overdue: !!r.overdue })));
});

router.post('/privacy/requests', ...adminWrite, async (req, res) => {
  const p = reqSchema.safeParse(req.body);
  if (!p.success) return bad(res, p);
  const d = p.data;
  const received = d.receivedOn || todayIST();
  const [r] = await req.db.query(
    `INSERT INTO privacy_requests (subject_kind, subject_ref, subject_name, kind, details, received_on, due_on, created_by)
     VALUES (?,?,?,?,?,?, DATE_ADD(?, INTERVAL ? DAY), ?)`,
    [d.subjectKind, d.subjectRef || null, d.subjectName, d.kind, d.details || null, received, received, d.dueDays ?? DEFAULT_DUE_DAYS, req.user.id]);
  audit(req, 'privacy.request_logged', 'privacy_request', r.insertId, { kind: d.kind, subjectKind: d.subjectKind });
  res.status(201).json({ id: r.insertId });
});

// Anyone signed in can ask for themselves: a copy, a correction, erasure, or to raise a grievance. It lands in the admin's register
// with the same due date. Works on a lapsed plan too, because a person's rights do not depend on the company's subscription.
router.get('/privacy/me/requests', async (req, res) => {
  const [rows] = await req.db.query(
    `SELECT id, kind, details, status, received_on, due_on, closed_at, outcome FROM privacy_requests
      WHERE subject_kind = 'employee' AND subject_ref = ? ORDER BY id DESC LIMIT 100`, [String(req.user.id)]);
  res.json(rows);
});

router.post('/privacy/me/requests', async (req, res) => {
  if (req.impersonator) return res.status(403).json({ error: 'Only the person themselves can send this request, not support staff.' });
  const p = z.object({
    kind: z.enum(['access', 'correction', 'erasure', 'grievance', 'withdraw_consent', 'nomination', 'other']),
    details: z.string().trim().min(5, 'Say in a few words what you need').max(4000),
  }).safeParse(req.body);
  if (!p.success) return bad(res, p);
  const [[{ n }]] = await req.db.query("SELECT COUNT(*) AS n FROM privacy_requests WHERE created_by = ? AND subject_ref = ? AND status IN ('open','in_progress')", [req.user.id, String(req.user.id)]);
  if (n >= 10) return res.status(429).json({ error: 'You already have 10 open requests. Please wait for an answer to those first.' });
  const today = todayIST();
  const [r] = await req.db.query(
    `INSERT INTO privacy_requests (subject_kind, subject_ref, subject_name, kind, details, received_on, due_on, created_by)
     VALUES ('employee',?,?,?,?,?, DATE_ADD(?, INTERVAL ? DAY), ?)`,
    [String(req.user.id), req.user.full_name, p.data.kind, p.data.details, today, today, DEFAULT_DUE_DAYS, req.user.id]);
  audit(req, 'privacy.request_logged', 'privacy_request', r.insertId, { kind: p.data.kind, subjectKind: 'employee', self: true });
  const [admins] = await req.db.query("SELECT id FROM users WHERE role = 'admin' AND status = 'active'");
  await notify(req.db, admins.map((a) => a.id), { kind: 'approval', title: 'New privacy request', body: `${req.user.full_name} sent a privacy request. Answer it within ${DEFAULT_DUE_DAYS} days.`, link: '/privacy-tools' });
  res.status(201).json({ id: r.insertId, dueDays: DEFAULT_DUE_DAYS });
});

router.patch('/privacy/requests/:id', ...adminWrite, async (req, res) => {
  const id = idParam(req.params.id);
  const p = z.object({ status: z.enum(['open', 'in_progress', 'done', 'rejected']), outcome: z.string().trim().max(500).optional().nullable() }).safeParse(req.body);
  if (!p.success) return bad(res, p);
  if (['done', 'rejected'].includes(p.data.status) && !p.data.outcome) return res.status(400).json({ error: 'Say what was done, or why the request was refused' });
  const closed = ['done', 'rejected'].includes(p.data.status);
  const [r] = await req.db.query(
    `UPDATE privacy_requests SET status = ?, outcome = COALESCE(?, outcome), handled_by = ?, closed_at = ${closed ? 'COALESCE(closed_at, NOW())' : 'NULL'} WHERE id = ?`,
    [p.data.status, p.data.outcome ?? null, req.user.id, id]);
  if (!r.affectedRows) return res.status(404).json({ error: 'Request not found' });
  audit(req, 'privacy.request_updated', 'privacy_request', id, { status: p.data.status });
  if (closed) {
    const [[own]] = await req.db.query("SELECT created_by, subject_ref FROM privacy_requests WHERE id = ? AND subject_kind = 'employee'", [id]);
    if (own?.created_by && own.subject_ref === String(own.created_by)) await notify(req.db, own.created_by, { kind: 'decision', title: 'Your privacy request was answered', body: String(p.data.outcome).slice(0, 200), link: '/account' });
  }
  res.json({ ok: true });
});

// ---------------- retention ----------------

router.get('/privacy/retention', ...admin, async (req, res) => {
  const keys = Object.values(RETENTION).map((r) => r.key);
  const [rows] = await req.db.query('SELECT `key`, value FROM settings WHERE `key` IN (?)', [keys]);
  const set = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  res.json(Object.fromEntries(Object.entries(RETENTION).map(([name, r]) => [name, { label: r.label, min: r.min, days: set[r.key] ? Number(set[r.key]) : null, suggested: r.suggested }])));
});

router.put('/privacy/retention', ...adminWrite, async (req, res) => {
  const shape = Object.fromEntries(Object.entries(RETENTION).map(([name, r]) => [name, z.number().int().min(r.min, `${r.label}: keep at least ${r.min} days`).max(3650).nullable().optional()]));
  const p = z.object(shape).safeParse(req.body);
  if (!p.success) return bad(res, p);
  for (const [name, days] of Object.entries(p.data)) {
    if (days === undefined) continue;
    const key = RETENTION[name].key;
    if (days === null) await req.db.query('DELETE FROM settings WHERE `key` = ?', [key]);
    else await req.db.query('INSERT INTO settings (`key`, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)', [key, String(days)]);
  }
  audit(req, 'privacy.retention_changed', 'settings', null, p.data);
  res.json({ ok: true });
});

// ---------------- AI assistant switch ----------------

// Off until an admin of the company turns it on, because questions and team figures (names included) go to an AI provider abroad.
router.get('/privacy/ai', ...admin, async (req, res) => {
  const [[s]] = await req.db.query("SELECT value FROM settings WHERE `key` = 'ai_enabled'");
  res.json({ enabled: s?.value === '1', disclosure: AI_DISCLOSURE });
});
router.put('/privacy/ai', ...adminWrite, async (req, res) => {
  const p = z.object({ enabled: z.boolean(), disclosureVersion: z.string().max(30).optional() }).safeParse(req.body);
  if (!p.success) return bad(res, p);
  if (p.data.enabled) {
    if (req.impersonator) return res.status(403).json({ error: 'Only the company\'s own admin can turn the AI assistant on, not support staff.' });
    if (p.data.disclosureVersion !== AI_DISCLOSURE.version) return res.status(409).json({ error: 'Read what is sent to the AI provider first, then confirm.' });
  }
  await req.db.query("INSERT INTO settings (`key`, value) VALUES ('ai_enabled', ?) ON DUPLICATE KEY UPDATE value = VALUES(value)", [p.data.enabled ? '1' : '0']);
  audit(req, 'privacy.ai_switch', 'settings', null, { enabled: p.data.enabled, disclosureVersion: p.data.enabled ? AI_DISCLOSURE.version : null });
  res.json({ ok: true });
});

// ---------------- audit log ----------------

router.get('/privacy/audit', ...admin, async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 500);
  const before = idParam(req.query.before);
  const where = [], args = [];
  if (before) { where.push('a.id < ?'); args.push(before); }
  if (req.query.show === 'signins') where.push("a.action LIKE 'auth.%'");
  if (req.query.show === 'changes') where.push("a.action NOT LIKE 'auth.login%'");
  const [rows] = await req.db.query(
    `SELECT a.id, a.user_id, u.full_name AS user_name, a.action, a.entity, a.entity_id, a.meta, a.created_at
       FROM audit_log a LEFT JOIN users u ON u.id = a.user_id ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY a.id DESC LIMIT ?`, [...args, limit]);
  res.json(rows);
});

export default router;
