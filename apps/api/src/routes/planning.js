import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole, requireWritableSubscription } from '../middleware/auth.js';
import { notify } from '../notify/notify.js';
import { todayIST, dateStr, monthStr, bad, scope, inClause, range, managesUser, callableDoctors } from '../lib/access.js';

/** Daily call plans (which doctors a rep intends to visit) and monthly tour plans (where they will work). */
const router = Router();
router.use(requireAuth, requireWritableSubscription);

// ---- call plans ----
router.get('/plans', async (req, res) => {
  const s = await scope(req);
  if (s.error) return res.status(403).json({ error: s.error });
  const u = inClause(s.ids, 'p.user_id'), r = range(req.query, 'p.plan_date');
  const [rows] = await req.db.query(
    `SELECT p.id, p.user_id, us.full_name AS user_name, p.plan_date, d.id AS doctor_id, d.name AS doctor_name, d.category, d.area,
            EXISTS(SELECT 1 FROM dcr_visits v WHERE v.user_id = p.user_id AND v.doctor_id = p.doctor_id AND v.visit_date = p.plan_date) AS visited
       FROM call_plans p JOIN doctors d ON d.id = p.doctor_id JOIN users us ON us.id = p.user_id
      WHERE 1=1 ${u.sql} ${r.sql} ORDER BY p.plan_date, d.name LIMIT 2000`,
    [...u.args, ...r.args]
  );
  res.json(rows.map((x) => ({ ...x, visited: !!x.visited })));
});

const planSchema = z.object({ date: dateStr, doctorIds: z.array(z.number().int().positive()).min(1).max(100), userId: z.number().int().positive().optional() });
router.post('/plans', async (req, res) => {
  const p = planSchema.safeParse(req.body);
  if (!p.success) return bad(res, p);
  const owner = p.data.userId ?? req.user.id;
  if (owner !== req.user.id && !(await managesUser(req, owner))) return res.status(403).json({ error: 'You can only plan for yourself or your team' });
  if (p.data.date < todayIST() && req.user.role !== 'admin') return res.status(400).json({ error: 'Plans cannot be made for past dates' });
  const ids = [...new Set(p.data.doctorIds)];
  const allowed = await callableDoctors(req, owner, ids); // own doctors; for managers also their team's (joint calls)
  const rejected = ids.filter((i) => !allowed.has(i));
  if (rejected.length) return res.status(403).json({ error: 'Some doctors are not on that person\'s list or their team\'s', doctorIds: rejected });
  const [r] = await req.db.query('INSERT IGNORE INTO call_plans (user_id, doctor_id, plan_date, created_by) VALUES ?', [ids.map((d) => [owner, d, p.data.date, req.user.id])]);
  res.status(201).json({ added: r.affectedRows, alreadyPlanned: ids.length - r.affectedRows });
});

router.delete('/plans/:id', async (req, res) => {
  const [[row]] = await req.db.query('SELECT id, user_id, plan_date FROM call_plans WHERE id = ?', [Number(req.params.id)]);
  if (!row) return res.status(404).json({ error: 'Plan not found' });
  if (row.user_id !== req.user.id && !(await managesUser(req, row.user_id))) return res.status(403).json({ error: 'Not allowed' });
  await req.db.query('DELETE FROM call_plans WHERE id = ?', [row.id]);
  res.json({ ok: true });
});

// Admin edits a planned call: move it to another date, or swap the doctor.
router.patch('/plans/:id', requireRole('admin'), async (req, res) => {
  const p = z.object({ date: dateStr.optional(), doctorId: z.number().int().positive().optional() }).safeParse(req.body);
  if (!p.success) return bad(res, p);
  if (!p.data.date && !p.data.doctorId) return res.status(400).json({ error: 'Nothing to change' });
  const [[row]] = await req.db.query('SELECT id, user_id, doctor_id, plan_date FROM call_plans WHERE id = ?', [Number(req.params.id)]);
  if (!row) return res.status(404).json({ error: 'Plan not found' });
  const doctorId = p.data.doctorId ?? row.doctor_id;
  if (p.data.doctorId && !(await callableDoctors(req, row.user_id, [doctorId])).has(doctorId)) return res.status(403).json({ error: 'That doctor is not on this person\'s list or their team\'s' });
  try {
    await req.db.query('UPDATE call_plans SET plan_date = ?, doctor_id = ? WHERE id = ?', [p.data.date ?? row.plan_date, doctorId, row.id]);
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'That doctor is already planned for that day' });
    throw e;
  }
  res.json({ ok: true });
});

// ---- tour plans ----
const WORK_TYPES = ['Field Work', 'Joint Work', 'Office', 'Meeting', 'Training', 'Other'];
router.get('/tours', async (req, res) => {
  const m = monthStr.safeParse(req.query.month || todayIST().slice(0, 7));
  if (!m.success) return bad(res, m);
  const s = await scope(req);
  if (s.error) return res.status(403).json({ error: s.error });
  const u = inClause(s.ids, 't.user_id');
  const [rows] = await req.db.query(
    `SELECT t.id, t.user_id, us.full_name AS user_name, t.plan_date, t.work_type, t.area, t.note, t.status
       FROM tour_plans t JOIN users us ON us.id = t.user_id
      WHERE DATE_FORMAT(t.plan_date, '%Y-%m') = ? ${u.sql} ORDER BY t.plan_date, us.full_name`,
    [m.data, ...u.args]
  );
  res.json(rows);
});

/** The month's plan state for a person (Draft when nothing was ever submitted). */
async function monthRow(db, userId, month) {
  const [[r]] = await db.query('SELECT * FROM tour_months WHERE user_id = ? AND month = ?', [userId, `${month}-01`]);
  return r ?? { user_id: userId, status: 'Draft', late: 0, change_requested: 0 };
}
const lockedMsg = (status) => status === 'Approved'
  ? "This month's tour plan is approved and locked. Ask your manager to unlock it if it must change."
  : "This month's tour plan is waiting for approval. Your manager can send it back if it must change.";

router.put('/tours', async (req, res) => {
  const p = z.object({ date: dateStr, workType: z.enum(WORK_TYPES), area: z.string().trim().max(120).optional(), note: z.string().trim().max(255).optional() }).safeParse(req.body);
  if (!p.success) return bad(res, p);
  // Admin may add or edit a plan for anyone (any date, even a locked month); it is recorded as approved by them.
  const adminFor = req.user.role === 'admin' && req.body?.userId ? Number(req.body.userId) : null;
  if (adminFor) {
    const [[u]] = await req.db.query('SELECT id FROM users WHERE id = ?', [adminFor]);
    if (!u) return res.status(404).json({ error: 'User not found' });
    await req.db.query(
      `INSERT INTO tour_plans (user_id, plan_date, work_type, area, note, status, decided_by, decided_at) VALUES (?,?,?,?,?,'Approved',?,NOW())
       ON DUPLICATE KEY UPDATE work_type = VALUES(work_type), area = VALUES(area), note = VALUES(note), status = 'Approved', decided_by = VALUES(decided_by), decided_at = NOW()`,
      [adminFor, p.data.date, p.data.workType, p.data.area || null, p.data.note || null, req.user.id]
    );
    return res.json({ ok: true });
  }
  if (p.data.date < todayIST()) return res.status(400).json({ error: 'Tour plans cannot be changed for past dates' });
  const mrow = await monthRow(req.db, req.user.id, p.data.date.slice(0, 7));
  if (mrow.status === 'Submitted' || mrow.status === 'Approved') return res.status(409).json({ code: 'TOUR_LOCKED', error: lockedMsg(mrow.status) });
  if (mrow.status === 'Rejected') await req.db.query("UPDATE tour_months SET status = 'Draft' WHERE user_id = ? AND month = ?", [req.user.id, `${p.data.date.slice(0, 7)}-01`]); // editing a sent-back plan reopens it
  // Changing a plan sends it back for approval.
  await req.db.query(
    `INSERT INTO tour_plans (user_id, plan_date, work_type, area, note) VALUES (?,?,?,?,?)
     ON DUPLICATE KEY UPDATE work_type = VALUES(work_type), area = VALUES(area), note = VALUES(note), status = 'Pending', decided_by = NULL, decided_at = NULL`,
    [req.user.id, p.data.date, p.data.workType, p.data.area || null, p.data.note || null]
  );
  res.json({ ok: true });
});

router.delete('/tours/:date', async (req, res) => {
  const d = dateStr.safeParse(req.params.date);
  if (!d.success) return bad(res, d);
  if (req.user.role === 'admin' && req.query.userId) {
    const [r] = await req.db.query('DELETE FROM tour_plans WHERE user_id = ? AND plan_date = ?', [Number(req.query.userId), d.data]);
    return r.affectedRows ? res.json({ ok: true }) : res.status(404).json({ error: 'No plan for that person on that day' });
  }
  if (d.data < todayIST()) return res.status(400).json({ error: 'Tour plans cannot be changed for past dates' });
  const mrow = await monthRow(req.db, req.user.id, d.data.slice(0, 7));
  if (mrow.status === 'Submitted' || mrow.status === 'Approved') return res.status(409).json({ code: 'TOUR_LOCKED', error: lockedMsg(mrow.status) });
  await req.db.query('DELETE FROM tour_plans WHERE user_id = ? AND plan_date = ?', [req.user.id, d.data]);
  res.json({ ok: true });
});

// ---- month-level submit / approve / lock ----
const monthBody = z.object({ month: monthStr });

/** People who approve this person's plan: their managers, or the admins when they have none. */
async function approversOf(db, userId) {
  const [m] = await db.query('SELECT manager_id AS id FROM user_managers WHERE user_id = ?', [userId]);
  if (m.length) return m.map((x) => x.id);
  const [a] = await db.query("SELECT id FROM users WHERE role = 'admin' AND status = 'active'");
  return a.map((x) => x.id);
}

router.get('/tour-months', async (req, res) => {
  const m = monthStr.safeParse(req.query.month || todayIST().slice(0, 7));
  if (!m.success) return bad(res, m);
  const s = await scope(req);
  if (s.error) return res.status(403).json({ error: s.error });
  const u = inClause(s.ids, 'us.id');
  const [rows] = await req.db.query(
    `SELECT us.id AS user_id, us.full_name AS user_name, COALESCE(tm.status, 'Draft') AS status, tm.submitted_at, COALESCE(tm.late, 0) AS late, tm.decided_at, tm.remarks,
            COALESCE(tm.change_requested, 0) AS change_requested, tm.change_reason,
            (SELECT COUNT(*) FROM tour_plans t WHERE t.user_id = us.id AND DATE_FORMAT(t.plan_date, '%Y-%m') = ?) AS days
       FROM users us LEFT JOIN tour_months tm ON tm.user_id = us.id AND tm.month = ?
      WHERE us.status = 'active' AND us.role <> 'admin' ${u.sql} ORDER BY us.full_name`, [m.data, `${m.data}-01`, ...u.args]);
  res.json(rows.map((r) => ({ ...r, late: !!r.late, change_requested: !!r.change_requested })));
});

router.post('/tour-months/submit', async (req, res) => {
  const p = monthBody.safeParse(req.body);
  if (!p.success) return bad(res, p);
  const month = p.data.month, today = todayIST();
  if (month < today.slice(0, 7)) return res.status(400).json({ error: 'That month is over. Submit this month or a coming one.' });
  const mrow = await monthRow(req.db, req.user.id, month);
  if (mrow.status === 'Submitted' || mrow.status === 'Approved') return res.status(409).json({ code: 'TOUR_LOCKED', error: lockedMsg(mrow.status) });
  const [[{ n }]] = await req.db.query("SELECT COUNT(*) AS n FROM tour_plans WHERE user_id = ? AND DATE_FORMAT(plan_date, '%Y-%m') = ?", [req.user.id, month]);
  if (!n) return res.status(400).json({ error: 'Add at least one day to the plan before you submit it.' });
  // Late = after the company's deadline day of the month before (for the current month: the deadline has passed by definition).
  const [[dl]] = await req.db.query("SELECT value FROM settings WHERE `key` = 'tour_deadline_day'");
  const deadline = Number(dl?.value) || 0;
  const [y, mo] = month.split('-').map(Number);
  const prev = mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, '0')}`;
  const dueOn = deadline ? `${prev}-${String(deadline).padStart(2, '0')}` : null;
  const late = dueOn ? today > dueOn : false;
  await req.db.query(
    `INSERT INTO tour_months (user_id, month, status, submitted_at, late) VALUES (?,?, 'Submitted', NOW(), ?)
     ON DUPLICATE KEY UPDATE status = 'Submitted', submitted_at = NOW(), late = VALUES(late), decided_by = NULL, decided_at = NULL, remarks = NULL, change_requested = 0, change_reason = NULL`,
    [req.user.id, `${month}-01`, +late]);
  await req.db.query("UPDATE tour_plans SET status = 'Pending', decided_by = NULL, decided_at = NULL WHERE user_id = ? AND DATE_FORMAT(plan_date, '%Y-%m') = ?", [req.user.id, month]);
  await notify(req.db, await approversOf(req.db, req.user.id), { kind: 'approval', title: 'Tour plan to approve', body: `${req.user.full_name} submitted the ${month} tour plan${late ? ' (after the deadline)' : ''}.`, link: '/planning' });
  res.json({ ok: true, late, days: n });
});

const decisionBody = z.object({ userId: z.number().int().positive(), month: monthStr, status: z.enum(['Approved', 'Rejected']), remarks: z.string().trim().max(255).optional() });
router.post('/tour-months/decision', requireRole('admin', 'L3', 'L2'), async (req, res) => {
  const p = decisionBody.safeParse(req.body);
  if (!p.success) return bad(res, p);
  const d = p.data;
  if (!(await managesUser(req, d.userId))) return res.status(403).json({ error: "Only the person's manager can decide this" });
  const mrow = await monthRow(req.db, d.userId, d.month);
  if (mrow.status !== 'Submitted') return res.status(409).json({ error: mrow.status === 'Draft' ? 'This plan has not been submitted yet' : `Already ${mrow.status.toLowerCase()}` });
  if (d.status === 'Rejected' && !d.remarks) return res.status(400).json({ error: 'Say what to change when you send a plan back' });
  await req.db.query("UPDATE tour_months SET status = ?, decided_by = ?, decided_at = NOW(), remarks = ? WHERE user_id = ? AND month = ?", [d.status, req.user.id, d.remarks ?? null, d.userId, `${d.month}-01`]);
  await req.db.query("UPDATE tour_plans SET status = ?, decided_by = ?, decided_at = NOW() WHERE user_id = ? AND DATE_FORMAT(plan_date, '%Y-%m') = ?", [d.status, req.user.id, d.userId, d.month]);
  await notify(req.db, d.userId, { kind: 'decision', title: `Tour plan ${d.status === 'Approved' ? 'approved' : 'sent back'}`, body: d.status === 'Approved' ? `Your ${d.month} tour plan is approved and locked.` : `Your ${d.month} tour plan needs changes: ${d.remarks}`, link: '/planning' });
  res.json({ ok: true });
});

// The rep asks for an approved plan to be opened up; the manager unlocks it (or an admin).
router.post('/tour-months/request-change', async (req, res) => {
  const p = monthBody.extend({ reason: z.string().trim().min(3, 'Say why the plan must change').max(255) }).safeParse(req.body);
  if (!p.success) return bad(res, p);
  const mrow = await monthRow(req.db, req.user.id, p.data.month);
  if (mrow.status !== 'Approved') return res.status(409).json({ error: 'Only an approved plan needs a change request. You can edit the plan now.' });
  await req.db.query('UPDATE tour_months SET change_requested = 1, change_reason = ? WHERE user_id = ? AND month = ?', [p.data.reason, req.user.id, `${p.data.month}-01`]);
  await notify(req.db, await approversOf(req.db, req.user.id), { kind: 'approval', title: 'Tour plan change requested', body: `${req.user.full_name} asks to change the ${p.data.month} plan: ${p.data.reason}`, link: '/planning' });
  res.json({ ok: true });
});

router.post('/tour-months/unlock', requireRole('admin', 'L3', 'L2'), async (req, res) => {
  const p = monthBody.extend({ userId: z.number().int().positive() }).safeParse(req.body);
  if (!p.success) return bad(res, p);
  if (!(await managesUser(req, p.data.userId))) return res.status(403).json({ error: "Only the person's manager can unlock this" });
  const mrow = await monthRow(req.db, p.data.userId, p.data.month);
  if (mrow.status !== 'Approved' && mrow.status !== 'Submitted') return res.status(409).json({ error: 'This plan is already open for editing' });
  await req.db.query("UPDATE tour_months SET status = 'Draft', change_requested = 0, change_reason = NULL, decided_by = NULL, decided_at = NULL WHERE user_id = ? AND month = ?", [p.data.userId, `${p.data.month}-01`]);
  await req.db.query("UPDATE tour_plans SET status = 'Pending', decided_by = NULL, decided_at = NULL WHERE user_id = ? AND DATE_FORMAT(plan_date, '%Y-%m') = ?", [p.data.userId, p.data.month]);
  await notify(req.db, p.data.userId, { kind: 'info', title: 'Tour plan unlocked', body: `Your ${p.data.month} tour plan is open for changes. Submit it again when done.`, link: '/planning' });
  res.json({ ok: true });
});

router.patch('/tours/:id/decision', async (req, res) => {
  const p = z.object({ status: z.enum(['Approved', 'Rejected']) }).safeParse(req.body);
  if (!p.success) return bad(res, p);
  const [[t]] = await req.db.query('SELECT id, user_id, status FROM tour_plans WHERE id = ?', [Number(req.params.id)]);
  if (!t) return res.status(404).json({ error: 'Tour plan not found' });
  if (!(await managesUser(req, t.user_id))) return res.status(403).json({ error: 'Only the person\'s manager can decide this' });
  if (t.status !== 'Pending') return res.status(409).json({ error: 'Already decided' });
  await req.db.query('UPDATE tour_plans SET status = ?, decided_by = ?, decided_at = NOW() WHERE id = ?', [p.data.status, req.user.id, t.id]);
  res.json({ ok: true });
});

export default router;
