import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { requireAuth, requireRole, requireWritableSubscription, teamUserIds } from '../middleware/auth.js';
import { platform } from '../db/platform.js';

const router = Router();
router.use(requireAuth, requireWritableSubscription);

const createSchema = z.object({
  username: z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,50}$/),
  password: z.string().min(10).max(128),
  fullName: z.string().trim().min(2).max(100),
  designation: z.string().trim().max(80).optional(),
  role: z.enum(['admin', 'L3', 'L2', 'L1']),
  email: z.string().trim().email().max(190).optional(),
  phone: z.string().trim().max(20).optional(),
  managerIds: z.array(z.number().int().positive()).max(5).default([]),
});

router.get('/users', requireRole('admin', 'L3', 'L2'), async (req, res) => {
  // Admins see everyone; managers see themselves and the people beneath them, not the whole company.
  const ids = req.user.role === 'admin' ? null : [req.user.id, ...(await teamUserIds(req.db, req.user.id))];
  const [rows] = await req.db.query(
    `SELECT u.id, u.username, u.full_name, u.designation, u.role, u.email, u.phone, u.status,
            GROUP_CONCAT(um.manager_id) AS manager_ids
       FROM users u LEFT JOIN user_managers um ON um.user_id = u.id
      ${ids ? 'WHERE u.id IN (?)' : ''} GROUP BY u.id ORDER BY u.full_name`,
    ids ? [ids] : []
  );
  res.json(rows.map((r) => ({ ...r, manager_ids: r.manager_ids ? r.manager_ids.split(',').map(Number) : [] })));
});

router.post('/users', requireRole('admin'), async (req, res) => {
  const body = createSchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: body.error.issues[0].message });
  const d = body.data;

  // Seat limit comes from the company's subscription.
  const [[sub]] = await platform.query('SELECT seats FROM subscriptions WHERE org_id = ?', [req.org.id]);
  const [[{ n }]] = await req.db.query("SELECT COUNT(*) AS n FROM users WHERE status = 'active'");
  if (sub && n >= sub.seats) return res.status(402).json({ error: `Your plan allows ${sub.seats} active users. Add a team or extra reps in Billing to add more.` });

  const conn = await req.db.getConnection();
  try {
    await conn.beginTransaction();
    const [r] = await conn.query(
      'INSERT INTO users (username, password_hash, full_name, designation, role, email, phone) VALUES (?,?,?,?,?,?,?)',
      [d.username, await bcrypt.hash(d.password, 11), d.fullName, d.designation || null, d.role, d.email || null, d.phone || null]
    );
    for (const m of d.managerIds) {
      const [[mgr]] = await conn.query('SELECT id FROM users WHERE id = ?', [m]);
      if (!mgr) throw Object.assign(new Error('Manager not found'), { status: 400 });
      await conn.query('INSERT INTO user_managers (user_id, manager_id) VALUES (?, ?)', [r.insertId, m]);
    }
    await conn.commit();
    await platform.query('INSERT INTO user_directory (org_id, username, email, phone) VALUES (?,?,?,?)', [req.org.id, d.username, d.email || null, d.phone || null]);
    res.status(201).json({ id: r.insertId });
  } catch (e) {
    await conn.rollback();
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'That username already exists' });
    if (e.status === 400) return res.status(400).json({ error: e.message });
    throw e;
  } finally {
    conn.release();
  }
});

router.patch('/users/:id/status', requireRole('admin'), async (req, res) => {
  const status = z.enum(['active', 'inactive', 'resigned']).safeParse(req.body?.status);
  if (!status.success) return res.status(400).json({ error: 'Invalid status' });
  if (Number(req.params.id) === req.user.id) return res.status(400).json({ error: 'You cannot change your own status' });
  const [r] = await req.db.query('UPDATE users SET status = ? WHERE id = ?', [status.data, req.params.id]);
  if (!r.affectedRows) return res.status(404).json({ error: 'User not found' });
  res.json({ ok: true });
});

// Admin removes a user for good. Anyone with history (visits, attendance, expenses...) is kept as inactive instead, so records never lose their author.
router.delete('/users/:id', requireRole('admin'), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid user' });
  if (id === req.user.id) return res.status(400).json({ error: 'You cannot remove yourself' });
  const [[u]] = await req.db.query('SELECT id, username, role, status FROM users WHERE id = ?', [id]);
  if (!u) return res.status(404).json({ error: 'User not found' });
  if (u.role === 'admin' && u.status === 'active') {
    const [[{ n }]] = await req.db.query("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND status = 'active' AND id <> ?", [id]);
    if (!n) return res.status(400).json({ error: 'A company needs at least one active admin' });
  }
  try {
    await req.db.query('DELETE FROM users WHERE id = ?', [id]);
  } catch (e) {
    if (e.code !== 'ER_ROW_IS_REFERENCED_2' && e.code !== 'ER_ROW_IS_REFERENCED') throw e;
    await req.db.query("UPDATE users SET status = 'inactive' WHERE id = ?", [id]);
    return res.json({ ok: true, removed: false, deactivated: true, note: 'This person has recorded work (visits, attendance or expenses), so they were deactivated instead of deleted. Their history stays.' });
  }
  await platform.query('DELETE FROM user_directory WHERE org_id = ? AND username = ?', [req.org.id, u.username]);
  res.json({ ok: true, removed: true });
});

export default router;
