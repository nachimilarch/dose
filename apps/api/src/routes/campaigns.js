import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole, requireWritableSubscription } from '../middleware/auth.js';
import { dateStr, bad, visibleIds, managesUser, todayIST } from '../lib/access.js';
import { requireAddon } from '../middleware/addons.js';

/** Campaigns: a set of doctors every field rep must cover (a launch, a drive); coverage is ticked off per rep and doctor. */
const router = Router();
router.use(requireAuth, requireWritableSubscription);
router.use('/campaigns', requireAddon('insights')); // Growth feature

const campSchema = z.object({
  name: z.string().trim().min(2).max(150), description: z.string().trim().max(500).optional(),
  startDate: dateStr, endDate: dateStr, categories: z.array(z.string().trim().min(1).max(40)).max(10).default([]),
  status: z.enum(['draft', 'active', 'closed']).default('active'),
}).refine((v) => v.endDate >= v.startDate, { message: 'End date must be on or after the start date', path: ['endDate'] });

/** Adds a coverage row for every active field rep's assigned doctors (filtered by category). Safe to repeat: picks up new doctors. */
async function seed(db, campaign) {
  const cats = campaign.target_categories ? campaign.target_categories.split(',') : null;
  const [r] = await db.query(
    `INSERT IGNORE INTO campaign_coverage (campaign_id, user_id, doctor_id)
     SELECT ?, da.user_id, da.doctor_id FROM doctor_assignments da JOIN users u ON u.id = da.user_id AND u.status = 'active' AND u.role = 'L1'
       JOIN doctors d ON d.id = da.doctor_id AND d.is_active = 1 ${cats ? 'WHERE d.category IN (?)' : ''}`,
    cats ? [campaign.id, cats] : [campaign.id]);
  return r.affectedRows;
}

router.get('/campaigns', async (req, res) => {
  const vis = await visibleIds(req);
  const [rows] = await req.db.query(
    `SELECT c.id, c.name, c.description, c.start_date, c.end_date, c.target_categories, c.status,
            COUNT(cc.doctor_id) AS total, COALESCE(SUM(cc.done), 0) AS done
       FROM campaigns c LEFT JOIN campaign_coverage cc ON cc.campaign_id = c.id ${vis ? 'AND cc.user_id IN (?)' : ''}
      ${req.user.role === 'admin' ? '' : "WHERE c.status <> 'draft'"} GROUP BY c.id ORDER BY c.start_date DESC, c.id DESC`, vis ? [req.user.role === 'L1' ? [req.user.id] : vis] : []);
  const mine = req.user.role === 'admin' ? rows : rows.filter((r) => Number(r.total) > 0);
  res.json(mine.map((r) => ({ ...r, total: Number(r.total), done: Number(r.done), categories: r.target_categories ? r.target_categories.split(',') : [] })));
});

router.post('/campaigns', requireRole('admin'), async (req, res) => {
  const p = campSchema.safeParse(req.body);
  if (!p.success) return bad(res, p);
  const d = p.data;
  const [r] = await req.db.query('INSERT INTO campaigns (name, description, start_date, end_date, target_categories, status, created_by) VALUES (?,?,?,?,?,?,?)',
    [d.name, d.description || null, d.startDate, d.endDate, d.categories.join(',') || null, d.status, req.user.id]);
  const seeded = await seed(req.db, { id: r.insertId, target_categories: d.categories.join(',') || null });
  res.status(201).json({ id: r.insertId, doctorsAdded: seeded });
});

router.put('/campaigns/:id', requireRole('admin'), async (req, res) => {
  const p = campSchema.safeParse(req.body);
  if (!p.success) return bad(res, p);
  const d = p.data;
  const [r] = await req.db.query('UPDATE campaigns SET name=?, description=?, start_date=?, end_date=?, target_categories=?, status=? WHERE id=?',
    [d.name, d.description || null, d.startDate, d.endDate, d.categories.join(',') || null, d.status, Number(req.params.id)]);
  if (!r.affectedRows) return res.status(404).json({ error: 'Campaign not found' });
  res.json({ ok: true });
});

router.delete('/campaigns/:id', requireRole('admin'), async (req, res) => {
  await req.db.query('DELETE FROM campaigns WHERE id = ?', [Number(req.params.id)]);
  res.json({ ok: true });
});

router.post('/campaigns/:id/seed', requireRole('admin'), async (req, res) => {
  const [[c]] = await req.db.query('SELECT id, target_categories FROM campaigns WHERE id = ?', [Number(req.params.id)]);
  if (!c) return res.status(404).json({ error: 'Campaign not found' });
  res.json({ doctorsAdded: await seed(req.db, c) });
});

// Coverage by person (summary + doctor list), limited to what the caller may see.
router.get('/campaigns/:id/coverage', async (req, res) => {
  const [[c]] = await req.db.query('SELECT id, name FROM campaigns WHERE id = ?', [Number(req.params.id)]);
  if (!c) return res.status(404).json({ error: 'Campaign not found' });
  const vis = req.user.role === 'L1' ? [req.user.id] : await visibleIds(req);
  const [rows] = await req.db.query(
    `SELECT cc.user_id, u.full_name AS user_name, d.id AS doctor_id, d.name AS doctor_name, d.category, d.area, cc.done, cc.done_date, cc.notes
       FROM campaign_coverage cc JOIN users u ON u.id = cc.user_id JOIN doctors d ON d.id = cc.doctor_id
      WHERE cc.campaign_id = ? ${vis ? 'AND cc.user_id IN (?)' : ''} ORDER BY u.full_name, d.name`, vis ? [c.id, vis] : [c.id]);
  const byUser = new Map();
  for (const r of rows) {
    if (!byUser.has(r.user_id)) byUser.set(r.user_id, { userId: r.user_id, userName: r.user_name, total: 0, done: 0, doctors: [] });
    const u = byUser.get(r.user_id);
    u.total++; u.done += r.done; u.doctors.push({ doctorId: r.doctor_id, name: r.doctor_name, category: r.category, area: r.area, done: !!r.done, doneDate: r.done_date, notes: r.notes });
  }
  res.json({ campaign: c, people: [...byUser.values()] });
});

router.post('/campaigns/:id/mark', async (req, res) => {
  const p = z.object({ userId: z.number().int().positive().optional(), doctorId: z.number().int().positive(), done: z.boolean(), notes: z.string().trim().max(255).optional() }).safeParse(req.body);
  if (!p.success) return bad(res, p);
  const owner = p.data.userId ?? req.user.id;
  if (owner !== req.user.id && !(await managesUser(req, owner))) return res.status(403).json({ error: 'You can only mark your own or your team\'s doctors' });
  const [r] = await req.db.query(
    'UPDATE campaign_coverage SET done = ?, done_date = ?, notes = ?, recorded_by = ? WHERE campaign_id = ? AND user_id = ? AND doctor_id = ?',
    [p.data.done ? 1 : 0, p.data.done ? todayIST() : null, p.data.notes || null, req.user.id, Number(req.params.id), owner, p.data.doctorId]);
  if (!r.affectedRows) return res.status(404).json({ error: 'That doctor is not part of this campaign for that person' });
  res.json({ ok: true });
});

export default router;
