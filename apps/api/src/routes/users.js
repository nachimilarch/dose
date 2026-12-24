import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { requireAuth, requireRole, requireWritableSubscription, teamUserIds } from '../middleware/auth.js';
import { platform } from '../db/platform.js';
import { deleteTenantFile } from '../files/storage.js';
import { passwordProblem } from '../lib/passwordPolicy.js';
import { purgeUser, userHistory } from '../lib/purgeUser.js';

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

// Edit: left out = unchanged, empty = cleared. The username is never editable.
const updateSchema = createSchema.pick({ fullName: true, role: true, designation: true, phone: true }).extend({
  email: z.union([z.literal(''), createSchema.shape.email.unwrap()]).optional(),
  managerIds: z.array(z.number().int().positive()).max(5).optional(),
  password: createSchema.shape.password.optional(),
});

router.get('/users', requireRole('admin', 'L3', 'L2'), async (req, res) => {
  // Admins see everyone; managers see themselves and the people beneath them, not the whole company.
  const ids = req.user.role === 'admin' ? null : [req.user.id, ...(await teamUserIds(req.db, req.user.id))];
  const [rows] = await req.db.query(
    `SELECT u.id, u.username, u.full_name, u.designation, u.role, u.email, u.phone, u.status,
            (u.totp_enabled_at IS NOT NULL) AS two_factor, GROUP_CONCAT(um.manager_id) AS manager_ids
       FROM users u LEFT JOIN user_managers um ON um.user_id = u.id
      ${ids ? 'WHERE u.id IN (?)' : ''} GROUP BY u.id ORDER BY u.full_name`,
    ids ? [ids] : []
  );
  res.json(rows.map((r) => ({ ...r, two_factor: !!r.two_factor, manager_ids: r.manager_ids ? r.manager_ids.split(',').map(Number) : [] })));
});

router.post('/users', requireRole('admin'), async (req, res) => {
  const body = createSchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: body.error.issues[0].message });
  const d = body.data;
  const weak = passwordProblem(d.password, { username: d.username, company: req.org.slug });
  if (weak) return res.status(400).json({ error: weak });

  // Seat limit comes from the company's subscription. Every active user takes a seat, admins included.
  const [[sub]] = await platform.query('SELECT seats FROM subscriptions WHERE org_id = ?', [req.org.id]);
  const [[{ n }]] = await req.db.query("SELECT COUNT(*) AS n FROM users WHERE status = 'active'");
  if (sub && n >= sub.seats) return res.status(402).json({ error: `Your plan allows ${sub.seats} active users, admins included. Add users to your plan in Billing to add more.` });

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

router.put('/users/:id', requireRole('admin'), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid user' });
  const body = updateSchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: body.error.issues[0].message });
  const d = body.data;
  if (id === req.user.id && d.role !== 'admin') return res.status(400).json({ error: 'You cannot remove your own admin role' });
  // Your own password needs the current one, which the Account page asks for.
  if (id === req.user.id && d.password) return res.status(400).json({ error: 'Change your own password from the Account page' });
  const managerIds = d.managerIds && [...new Set(d.managerIds)];
  if (managerIds?.includes(id)) return res.status(400).json({ error: 'A person cannot report to themselves' });
  const hash = d.password ? await bcrypt.hash(d.password, 11) : null;
  const refuse = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };

  const conn = await req.db.getConnection();
  try {
    await conn.beginTransaction();
    // Locked first, so two edits at once cannot demote each other's last admin or build a reporting loop between them.
    const [admins] = await conn.query("SELECT id FROM users WHERE role = 'admin' AND status = 'active' FOR UPDATE");
    const [[u]] = await conn.query('SELECT username, designation, role, email, phone FROM users WHERE id = ?', [id]);
    if (!u) refuse('User not found', 404);
    const weak = d.password && passwordProblem(d.password, { username: u.username, company: req.org.slug });
    if (weak) refuse(weak);
    if (d.role !== 'admin' && admins.some((a) => a.id === id) && admins.length === 1) refuse('A company needs at least one active admin');

    const keep = (next, current) => (next === undefined ? current : next || null);
    const email = keep(d.email, u.email), phone = keep(d.phone, u.phone);
    await conn.query('UPDATE users SET full_name = ?, designation = ?, role = ?, email = ?, phone = ? WHERE id = ?',
      [d.fullName, keep(d.designation, u.designation), d.role, email, phone, id]);
    // A new password signs out every session issued before it.
    if (hash) await conn.query('UPDATE users SET password_hash = ?, password_changed_at = ? WHERE id = ?', [hash, Math.floor(Date.now() / 1000), id]);

    if (managerIds) {
      if (managerIds.length) {
        const [found] = await conn.query('SELECT id FROM users WHERE id IN (?)', [managerIds]);
        if (found.length !== managerIds.length) refuse('Manager not found');
        const [loop] = await conn.query(
          `WITH RECURSIVE up (id) AS (SELECT manager_id FROM user_managers WHERE user_id IN (?) UNION SELECT um.manager_id FROM user_managers um JOIN up ON um.user_id = up.id)
           SELECT 1 FROM up WHERE id = ?`, [managerIds, id]);
        if (loop.length) refuse('That would create a reporting loop: the chosen manager already reports to this person');
      }
      await conn.query('DELETE FROM user_managers WHERE user_id = ?', [id]);
      for (const m of managerIds) await conn.query('INSERT INTO user_managers (user_id, manager_id) VALUES (?, ?)', [id, m]);
    }
    await conn.commit();
    // A new address has to be verified again. email_verified_at is assigned first so it still sees the old address.
    if (email !== u.email || phone !== u.phone) {
      await platform.query(
        `INSERT INTO user_directory (org_id, username, email, phone) VALUES (?,?,?,?)
         ON DUPLICATE KEY UPDATE email_verified_at = IF(email <=> VALUES(email), email_verified_at, NULL), email = VALUES(email), phone = VALUES(phone)`,
        [req.org.id, u.username, email, phone]);
    }
    res.json({ ok: true });
  } catch (e) {
    await conn.rollback();
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Those details are already in use' });
    if (e.status) return res.status(e.status).json({ error: e.message });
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

// Admin removes a user for good. Someone with recorded work is only removed, together with that work, when the
// request says purge=true and repeats their username; without that the answer lists what would be lost.
router.delete('/users/:id', requireRole('admin'), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid user' });
  if (id === req.user.id) return res.status(400).json({ error: 'You cannot remove yourself' });
  const purge = req.query.purge === 'true';
  const confirmUsername = req.body?.confirmUsername ?? req.query.confirmUsername;
  const refuse = (message, status = 400, extra = {}) => { throw Object.assign(new Error(message), { status, extra }); };

  let u, bills;
  const conn = await req.db.getConnection();
  try {
    await conn.beginTransaction();
    // Locked first, so two admins removing each other at once cannot leave the company with none.
    const [admins] = await conn.query("SELECT id FROM users WHERE role = 'admin' AND status = 'active' FOR UPDATE");
    [[u]] = await conn.query('SELECT username, full_name FROM users WHERE id = ? FOR UPDATE', [id]);
    if (!u) refuse('User not found', 404);
    if (admins.some((a) => a.id === id) && admins.length === 1) refuse('A company needs at least one active admin');
    const history = await userHistory(conn, id);
    if (purge) {
      if (confirmUsername !== u.username) refuse('Type their username exactly to confirm');
    } else if (history.length) {
      const [[{ reports }]] = await conn.query('SELECT COUNT(*) AS reports FROM user_managers WHERE manager_id = ?', [id]);
      refuse('This person has recorded work. Removing them deletes it permanently.', 409, { code: 'HAS_HISTORY', username: u.username, history, reports: Number(reports) });
    }
    bills = await purgeUser(conn, id);
    await conn.query('INSERT INTO audit_log (user_id, action, entity, entity_id, meta) VALUES (?,?,?,?,?)',
      [req.user.id, purge ? 'user.purge' : 'user.delete', 'user', String(id), JSON.stringify({ username: u.username, history })]);
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    if (e.status) return res.status(e.status).json({ error: e.message, ...e.extra });
    throw e;
  } finally {
    conn.release();
  }
  // The username can be given to someone new, so no sign-in or reset link may survive under it.
  await platform.query('DELETE FROM user_directory WHERE org_id = ? AND username = ?', [req.org.id, u.username]);
  await platform.query('DELETE FROM auth_tokens WHERE org_id = ? AND username = ?', [req.org.id, u.username]);
  for (const file of bills) await deleteTenantFile(req.org.id, file);
  res.json({ ok: true, removed: true });
});

export default router;
