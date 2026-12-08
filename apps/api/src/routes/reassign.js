import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole, requireWritableSubscription } from '../middleware/auth.js';
import { monthStr, bad, monthIST } from '../lib/access.js';

/** When someone leaves: hand their doctors, chemists, targets (and team) to a successor. History stays with the person who did the work. */
const router = Router();
router.use('/reassign', requireAuth, requireWritableSubscription, requireRole('admin'));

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
  if (!u) return res.status(404).json({ error: 'User not found' });
  res.json({ user: u, effectiveMonth: month.data, wouldMove: await scopeOf(req.db, u.id, month.data),
    note: 'Past visits, attendance, expenses, leave and RCPA stay with the person who recorded them.' });
});

router.post('/reassign', async (req, res) => {
  const p = z.object({ fromUserId: z.number().int().positive(), toUserId: z.number().int().positive(), reason: z.string().trim().max(255).optional(),
    effectiveMonth: monthStr.optional(), markResigned: z.boolean().default(true) }).safeParse(req.body);
  if (!p.success) return bad(res, p);
  const { fromUserId: from, toUserId: to, markResigned } = p.data;
  const month = p.data.effectiveMonth || monthIST();
  if (from === to) return res.status(400).json({ error: 'Choose a different person to take over' });
  const [users] = await req.db.query('SELECT id, role, status FROM users WHERE id IN (?,?)', [from, to]);
  const src = users.find((u) => u.id === from), dst = users.find((u) => u.id === to);
  if (!src || !dst) return res.status(404).json({ error: 'User not found' });
  if (dst.status !== 'active') return res.status(400).json({ error: 'The successor must be an active user' });
  if (req.user.id === from && markResigned) return res.status(400).json({ error: 'You cannot mark yourself as resigned' });

  const conn = await req.db.getConnection();
  try {
    await conn.beginTransaction();
    const moved = {};
    moved.doctors = (await conn.query('INSERT IGNORE INTO doctor_assignments (doctor_id, user_id) SELECT doctor_id, ? FROM doctor_assignments WHERE user_id = ?', [to, from]))[0].affectedRows;
    moved.chemists = (await conn.query('INSERT IGNORE INTO chemist_assignments (chemist_id, user_id) SELECT chemist_id, ? FROM chemist_assignments WHERE user_id = ?', [to, from]))[0].affectedRows;
    moved.targets = (await conn.query(
      `INSERT IGNORE INTO targets (user_id, product_id, month, target_qty, target_value) SELECT ?, product_id, month, target_qty, target_value FROM targets WHERE user_id = ? AND month >= ?`,
      [to, from, `${month}-01`]))[0].affectedRows;
    // A leaving manager's team reports to the successor (never to themselves, never creating a loop).
    const [loop] = await conn.query(
      `WITH RECURSIVE up (id) AS (SELECT ? UNION SELECT um.manager_id FROM user_managers um JOIN up ON um.user_id = up.id) SELECT 1 FROM up WHERE id <> ? AND id IN (SELECT user_id FROM user_managers WHERE manager_id = ?)`, [to, to, from]);
    if (loop.length) throw Object.assign(new Error('The successor reports into the leaving person\'s team, so their team cannot be handed over. Pick a different successor.'), { status: 400 });
    moved.reports = (await conn.query('INSERT IGNORE INTO user_managers (user_id, manager_id) SELECT user_id, ? FROM user_managers WHERE manager_id = ? AND user_id <> ?', [to, from, to]))[0].affectedRows;
    if (moved.reports) await conn.query('DELETE FROM user_managers WHERE manager_id = ?', [from]);
    if (markResigned) await conn.query("UPDATE users SET status = 'resigned' WHERE id = ?", [from]);
    const [a] = await conn.query('INSERT INTO reassignments (from_user_id, to_user_id, initiated_by, reason, effective_month, moved_json, marked_resigned) VALUES (?,?,?,?,?,?,?)',
      [from, to, req.user.id, p.data.reason || null, `${month}-01`, JSON.stringify(moved), markResigned ? 1 : 0]);
    await conn.commit();
    res.status(201).json({ id: a.insertId, moved, markedResigned: markResigned });
  } catch (e) {
    await conn.rollback();
    if (e.status) return res.status(e.status).json({ error: e.message });
    throw e;
  } finally {
    conn.release();
  }
});

router.get('/reassign/history', async (req, res) => {
  const [rows] = await req.db.query(
    `SELECT r.id, f.full_name AS from_name, COALESCE(t.full_name, 'Removed user') AS to_name, i.full_name AS by_name, r.reason, r.effective_month, r.moved_json, r.marked_resigned, r.created_at
       FROM reassignments r JOIN users f ON f.id = r.from_user_id LEFT JOIN users t ON t.id = r.to_user_id LEFT JOIN users i ON i.id = r.initiated_by ORDER BY r.id DESC LIMIT 200`);
  res.json(rows.map((r) => ({ ...r, moved: JSON.parse(r.moved_json), moved_json: undefined })));
});

export default router;
