import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole, requireWritableSubscription } from '../middleware/auth.js';
import { bad } from '../lib/access.js';
import { notify } from '../notify/notify.js';

/** In-app inbox, device push tokens, and admin announcements. */
const router = Router();
router.use('/notifications', requireAuth);

router.get('/notifications', async (req, res) => {
  const unreadOnly = req.query.unread === '1' || req.query.unread === 'true';
  const [rows] = await req.db.query(
    `SELECT id, kind, title, body, link, read_at, created_at FROM notifications WHERE user_id = ? ${unreadOnly ? 'AND read_at IS NULL' : ''} ORDER BY id DESC LIMIT 100`, [req.user.id]);
  const [[{ n }]] = await req.db.query('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL', [req.user.id]);
  res.json({ unread: n, items: rows });
});

router.post('/notifications/read', async (req, res) => {
  const b = z.object({ ids: z.array(z.number().int().positive()).max(200).optional() }).safeParse(req.body ?? {});
  if (!b.success) return bad(res, b);
  const ids = b.data.ids;
  await req.db.query(`UPDATE notifications SET read_at = NOW() WHERE user_id = ? AND read_at IS NULL ${ids?.length ? 'AND id IN (?)' : ''}`, ids?.length ? [req.user.id, ids] : [req.user.id]);
  res.json({ ok: true });
});

router.post('/notifications/register-token', async (req, res) => {
  const b = z.object({ token: z.string().trim().min(10).max(255).regex(/^Expo(nent)?PushToken\[.+\]$/, 'Not an Expo push token'), platform: z.enum(['ios', 'android', 'web', 'unknown']).default('unknown') }).safeParse(req.body);
  if (!b.success) return bad(res, b);
  // A device token belongs to whoever signed in last on that device.
  await req.db.query('INSERT INTO push_tokens (user_id, token, platform) VALUES (?,?,?) ON DUPLICATE KEY UPDATE user_id = VALUES(user_id), platform = VALUES(platform)', [req.user.id, b.data.token, b.data.platform]);
  res.json({ ok: true });
});

router.delete('/notifications/register-token', async (req, res) => {
  const b = z.object({ token: z.string().trim().max(255) }).safeParse(req.body);
  if (!b.success) return bad(res, b);
  await req.db.query('DELETE FROM push_tokens WHERE token = ? AND user_id = ?', [b.data.token, req.user.id]);
  res.json({ ok: true });
});

router.post('/notifications/announce', requireRole('admin'), requireWritableSubscription, async (req, res) => {
  const b = z.object({ title: z.string().trim().min(2).max(120), body: z.string().trim().min(2).max(500), role: z.enum(['all', 'L1', 'L2', 'L3']).default('all') }).safeParse(req.body);
  if (!b.success) return bad(res, b);
  const [users] = await req.db.query(`SELECT id FROM users WHERE status = 'active' AND id <> ? ${b.data.role === 'all' ? '' : 'AND role = ?'}`, b.data.role === 'all' ? [req.user.id] : [req.user.id, b.data.role]);
  const sent = await notify(req.db, users.map((u) => u.id), { kind: 'announcement', title: b.data.title, body: b.data.body });
  res.status(201).json({ sent });
});

export default router;
