import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { requireAuth, requireRole, requireWritableSubscription, teamUserIds } from '../middleware/auth.js';
import { platform } from '../db/platform.js';
import { monthStr, bad, monthIST } from '../lib/access.js';
import { WORK, PERSONAL, countGroup, moveGroup } from '../lib/handover.js';

/**
 * When someone leaves: hand their doctors, chemists, targets and team to a successor, an existing person or one created
 * on the spot. With moveHistory their past field work moves too (with movePersonal, also their attendance, leave and
 * claims). Every moved row is listed under the handover, so who first recorded it is never lost.
 * Admins hand over anyone; L3 and L2 managers hand over people in their own team.
 */
const router = Router();
router.use('/reassign', requireAuth, requireWritableSubscription, requireRole('admin', 'L3', 'L2'));

const LOWER = { admin: ['admin', 'L3', 'L2', 'L1'], L3: ['L2', 'L1'], L2: ['L1'] };
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };

/** People this user may hand over from (null = anyone). */
const teamOf = async (req) => (req.user.role === 'admin' ? null : await teamUserIds(req.db, req.user.id));

async function scopeOf(db, fromId, month) {
  const [[r]] = await db.query(
    `SELECT (SELECT COUNT(*) FROM doctor_assignments WHERE user_id = ?) AS doctors,
            (SELECT COUNT(*) FROM chemist_assignments WHERE user_id = ?) AS chemists,
            (SELECT COUNT(*) FROM targets WHERE user_id = ? AND month >= ?) AS targets,
            (SELECT COUNT(*) FROM user_managers WHERE manager_id = ?) AS reports`, [fromId, fromId, fromId, `${month}-01`, fromId]);
  return Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Number(v)]));
}

router.get('/reassign/preview', async (req, res) => {
  const month = monthStr.safeParse(req.query.effectiveMonth || monthIST());
  if (!month.success) return bad(res, month);
  const [[u]] = await req.db.query('SELECT id, username, full_name, role, status FROM users WHERE id = ?', [Number(req.query.fromUserId)]);
  const team = await teamOf(req);
  if (!u || (team && !team.includes(u.id))) return res.status(404).json({ error: 'User not found' });
  res.json({ user: u, effectiveMonth: month.data, wouldMove: await scopeOf(req.db, u.id, month.data),
    history: await countGroup(req.db, WORK, u.id), personal: await countGroup(req.db, PERSONAL, u.id),
    note: 'Payslips, salary and bank details always stay with the person. Without "move past work", visits, attendance, expenses, leave and RCPA stay with the person who recorded them.' });
});

const newUserSchema = z.object({
  username: z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,50}$/, 'Username: 3 to 50 letters, numbers, dots, dashes or underscores'),
  password: z.string().min(10, 'Password must be at least 10 characters').max(128),
  fullName: z.string().trim().min(2).max(100),
  designation: z.string().trim().max(80).optional(),
  role: z.enum(['admin', 'L3', 'L2', 'L1']),
  email: z.string().trim().email().max(190).optional(),
  phone: z.string().trim().max(20).optional(),
  managerIds: z.array(z.number().int().positive()).max(5).optional(),
});

router.post('/reassign', async (req, res) => {
  const p = z.object({
    fromUserId: z.number().int().positive(),
    toUserId: z.number().int().positive().optional(),
    newUser: newUserSchema.optional(),
    reason: z.string().trim().max(255).optional(),
    effectiveMonth: monthStr.optional(),
    markResigned: z.boolean().default(true),
    moveHistory: z.boolean().default(false),
    movePersonal: z.boolean().default(false),
  }).refine((b) => !!b.toUserId !== !!b.newUser, 'Choose who takes over, or add a new person').safeParse(req.body);
  if (!p.success) return bad(res, p);
  const { fromUserId: from, newUser, markResigned, moveHistory } = p.data;
  const movePersonal = moveHistory && p.data.movePersonal;
  const month = p.data.effectiveMonth || monthIST();
  const team = await teamOf(req);
  const mine = (id) => !team || id === req.user.id || team.includes(id);

  let to = p.data.toUserId, created = null, result;
  const conn = await req.db.getConnection();
  try {
    await conn.beginTransaction();
    // Locked first: two handovers at once cannot both take the last seat, or the last admin.
    const [active] = await conn.query("SELECT id, role FROM users WHERE status = 'active' FOR UPDATE");
    const [[src]] = await conn.query('SELECT id, username, full_name, role, status FROM users WHERE id = ?', [from]);
    if (!src || (team && !team.includes(from))) fail('User not found', 404);
    if (req.user.id === from && markResigned) fail('You cannot mark yourself as resigned');
    if (markResigned && src.status === 'active' && src.role === 'admin' && active.filter((a) => a.role === 'admin').length === 1) fail('A company needs at least one active admin');

    if (newUser) {
      if (!LOWER[req.user.role].includes(newUser.role)) fail('You can only add people below your own level');
      if (newUser.managerIds && team) fail('The new person reports to whoever the leaving person reported to');
      // The leaver's seat is freed in the same step, so a full plan can still replace someone.
      const [[sub]] = await platform.query('SELECT seats FROM subscriptions WHERE org_id = ?', [req.org.id]);
      const freed = markResigned && src.status === 'active' ? 1 : 0;
      if (sub && active.length - freed + 1 > sub.seats) fail(`Your plan allows ${sub.seats} active users, admins included. Add users to your plan in Billing, or mark the leaving person as resigned.`, 402);
      const managerIds = newUser.managerIds
        ?? (await conn.query('SELECT manager_id FROM user_managers WHERE user_id = ?', [from]))[0].map((r) => r.manager_id);
      const [r] = await conn.query(
        'INSERT INTO users (username, password_hash, full_name, designation, role, email, phone) VALUES (?,?,?,?,?,?,?)',
        [newUser.username, await bcrypt.hash(newUser.password, 11), newUser.fullName, newUser.designation || null, newUser.role, newUser.email || null, newUser.phone || null]);
      to = r.insertId;
      for (const m of managerIds) {
        if (m === from && markResigned) continue;
        const [[mgr]] = await conn.query('SELECT id FROM users WHERE id = ?', [m]);
        if (!mgr) fail('Manager not found');
        await conn.query('INSERT INTO user_managers (user_id, manager_id) VALUES (?, ?)', [to, m]);
      }
      created = { id: to, username: newUser.username, email: newUser.email || null, phone: newUser.phone || null };
    } else {
      if (from === to) fail('Choose a different person to take over');
      const [[dst]] = await conn.query('SELECT id, status FROM users WHERE id = ?', [to]);
      if (!dst || !mine(to)) fail('User not found', 404);
      if (dst.status !== 'active') fail('The successor must be an active user');
    }

    const [a] = await conn.query(
      `INSERT INTO reassignments (from_user_id, to_user_id, initiated_by, reason, effective_month, moved_json, marked_resigned, history_moved, personal_moved, successor_created)
       VALUES (?,?,?,?,?,'{}',?,?,?,?)`,
      [from, to, req.user.id, p.data.reason || null, `${month}-01`, markResigned ? 1 : 0, moveHistory ? 1 : 0, movePersonal ? 1 : 0, created ? 1 : 0]);
    const reassignmentId = a.insertId;

    const moved = {}, kept = {};
    moved.doctors = (await conn.query('INSERT IGNORE INTO doctor_assignments (doctor_id, user_id) SELECT doctor_id, ? FROM doctor_assignments WHERE user_id = ?', [to, from]))[0].affectedRows;
    moved.chemists = (await conn.query('INSERT IGNORE INTO chemist_assignments (chemist_id, user_id) SELECT chemist_id, ? FROM chemist_assignments WHERE user_id = ?', [to, from]))[0].affectedRows;
    if (moveHistory) {
      // The leaver no longer covers these doctors and chemists, and their samples in hand are now the successor's.
      await conn.query('DELETE FROM doctor_assignments WHERE user_id = ?', [from]);
      await conn.query('DELETE FROM chemist_assignments WHERE user_id = ?', [from]);
      moved.stockInHand = Number((await conn.query('SELECT COUNT(*) AS n FROM item_stock WHERE user_id = ? AND qty <> 0', [from]))[0][0].n);
      await conn.query(
        'INSERT INTO item_stock (user_id, item_id, qty) SELECT ?, s.item_id, s.qty FROM item_stock s WHERE s.user_id = ? AND s.qty <> 0 ON DUPLICATE KEY UPDATE qty = item_stock.qty + VALUES(qty)', [to, from]);
      await conn.query('DELETE FROM item_stock WHERE user_id = ?', [from]);
      for (const group of movePersonal ? [WORK, PERSONAL] : [WORK]) {
        const r = await moveGroup(conn, group, from, to, reassignmentId);
        Object.assign(moved, r.moved); Object.assign(kept, r.kept);
      }
    } else {
      moved.targets = (await conn.query(
        `INSERT IGNORE INTO targets (user_id, product_id, month, target_qty, target_value) SELECT ?, product_id, month, target_qty, target_value FROM targets WHERE user_id = ? AND month >= ?`,
        [to, from, `${month}-01`]))[0].affectedRows;
    }
    // A leaving manager's team reports to the successor (never to themselves, never creating a loop).
    const [loop] = await conn.query(
      `WITH RECURSIVE up (id) AS (SELECT ? UNION SELECT um.manager_id FROM user_managers um JOIN up ON um.user_id = up.id) SELECT 1 FROM up WHERE id <> ? AND id IN (SELECT user_id FROM user_managers WHERE manager_id = ?)`, [to, to, from]);
    if (loop.length) fail('The successor reports into the leaving person\'s team, so their team cannot be handed over. Pick a different successor.');
    moved.reports = (await conn.query('INSERT IGNORE INTO user_managers (user_id, manager_id) SELECT user_id, ? FROM user_managers WHERE manager_id = ? AND user_id <> ?', [to, from, to]))[0].affectedRows;
    if (moved.reports) await conn.query('DELETE FROM user_managers WHERE manager_id = ?', [from]);
    if (markResigned) await conn.query("UPDATE users SET status = 'resigned' WHERE id = ?", [from]);

    for (const k of Object.keys(moved)) if (!moved[k] && !['doctors', 'chemists', 'targets', 'reports'].includes(k)) delete moved[k];
    await conn.query('UPDATE reassignments SET moved_json = ? WHERE id = ?', [JSON.stringify(Object.keys(kept).length ? { ...moved, keptWithLeaver: kept } : moved), reassignmentId]);
    result = { id: reassignmentId, toUserId: to, createdUserId: created?.id ?? null, moved, keptWithLeaver: kept, markedResigned: markResigned };
    await conn.query('INSERT INTO audit_log (user_id, action, entity, entity_id, meta) VALUES (?,?,?,?,?)',
      [req.user.id, 'user.handover', 'user', String(from), JSON.stringify({ reassignmentId, from: src.username, to, createdSuccessor: created?.username ?? null, markResigned, moveHistory, movePersonal, moved, kept })]);
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'That username already exists' });
    if (e.status) return res.status(e.status).json({ error: e.message });
    throw e;
  } finally {
    conn.release();
  }
  if (created) await platform.query('INSERT INTO user_directory (org_id, username, email, phone) VALUES (?,?,?,?)', [req.org.id, created.username, created.email, created.phone]);
  res.status(201).json(result);
});

router.get('/reassign/history', async (req, res) => {
  const team = await teamOf(req);
  const [rows] = await req.db.query(
    `SELECT r.id, f.full_name AS from_name, COALESCE(t.full_name, 'Removed user') AS to_name, i.full_name AS by_name, r.reason, r.effective_month, r.moved_json,
            r.marked_resigned, r.history_moved, r.personal_moved, r.successor_created, r.created_at
       FROM reassignments r JOIN users f ON f.id = r.from_user_id LEFT JOIN users t ON t.id = r.to_user_id LEFT JOIN users i ON i.id = r.initiated_by
      ${team ? 'WHERE r.initiated_by = ? OR r.from_user_id IN (?)' : ''} ORDER BY r.id DESC LIMIT 200`, team ? [req.user.id, team.length ? team : [0]] : []);
  res.json(rows.map(({ moved_json: m, ...r }) => { const { keptWithLeaver = {}, ...moved } = JSON.parse(m); return { ...r, moved, keptWithLeaver }; }));
});

/** Which records a handover moved, table by table, so the original author can always be traced. */
router.get('/reassign/:id/rows', async (req, res) => {
  const team = await teamOf(req);
  const [[r]] = await req.db.query('SELECT id, from_user_id, initiated_by FROM reassignments WHERE id = ?', [Number(req.params.id)]);
  if (!r || (team && r.initiated_by !== req.user.id && !team.includes(r.from_user_id))) return res.status(404).json({ error: 'Handover not found' });
  const [rows] = await req.db.query('SELECT tbl, row_key FROM reassignment_rows WHERE reassignment_id = ? ORDER BY tbl, row_key + 0', [r.id]);
  const out = {};
  for (const x of rows) (out[x.tbl] ??= []).push(x.row_key);
  res.json({ id: r.id, originalUserId: r.from_user_id, rows: out });
});

export default router;
