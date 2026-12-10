import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole, requireWritableSubscription, teamUserIds } from '../middleware/auth.js';
import { managesUser } from '../lib/access.js';

const router = Router();
router.use(requireAuth, requireWritableSubscription);

const doctorSchema = z.object({
  code: z.string().trim().max(30).optional(),
  name: z.string().trim().min(2).max(120),
  category: z.string().trim().max(40).optional(),
  speciality: z.string().trim().max(80).optional(),
  area: z.string().trim().max(80).optional(),
  hq: z.string().trim().max(80).optional(),
  address: z.string().trim().max(255).optional(),
  phone: z.string().trim().max(20).optional(),
  birthday: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  anniversary: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  exStation: z.boolean().default(false),
  assignTo: z.array(z.number().int().positive()).max(20).default([]),
});

// Admin sees every doctor; everyone else sees doctors assigned to them or (for managers) to their team.
router.get('/doctors', async (req, res) => {
  // ?mine=1: only doctors assigned to the signed-in person (what they can plan and call on themselves).
  // ?userId=N: one team member's list (Cipher2.0 managers browse a rep's doctors to plan joint calls).
  if (req.query.mine || req.query.userId) {
    const who = req.query.userId ? Number(req.query.userId) : req.user.id;
    if (who !== req.user.id && !(await managesUser(req, who))) return res.status(403).json({ error: 'Not allowed to view that person\'s doctors' });
    const [rows] = await req.db.query('SELECT d.* FROM doctors d JOIN doctor_assignments a ON a.doctor_id = d.id WHERE d.is_active = 1 AND a.user_id = ? ORDER BY d.name', [who]);
    return res.json(rows);
  }
  if (req.user.role === 'admin') {
    const [rows] = await req.db.query('SELECT * FROM doctors WHERE is_active = 1 ORDER BY name');
    return res.json(rows);
  }
  const ids = [req.user.id, ...(await teamUserIds(req.db, req.user.id))];
  const [rows] = await req.db.query(
    `SELECT DISTINCT d.* FROM doctors d LEFT JOIN doctor_assignments a ON a.doctor_id = d.id
      WHERE d.is_active = 1 AND (a.user_id IN (?) OR d.added_by IN (?)) ORDER BY d.name`,
    [ids, ids]
  );
  res.json(rows);
});

// Add a doctor. As in Cipher2.0, reps add doctors to their own list; managers add for themselves or their team; admin for anyone.
router.post('/doctors', async (req, res) => {
  const body = doctorSchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: body.error.issues[0].message });
  const d = body.data;
  let assignTo = d.assignTo;
  if (req.user.role === 'L1') assignTo = [req.user.id];
  else if (req.user.role !== 'admin') {
    for (const uid of assignTo) if (uid !== req.user.id && !(await managesUser(req, uid))) return res.status(403).json({ error: 'You can only add doctors for yourself or your team' });
    if (!assignTo.length) assignTo = [req.user.id];
  }
  let r;
  try {
    [r] = await req.db.query(
    'INSERT INTO doctors (code, name, category, speciality, area, hq, ex_station, address, phone, birthday, anniversary, added_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
    [d.code || null, d.name, d.category || null, d.speciality || null, d.area || null, d.hq || null, d.exStation ? 1 : 0, d.address || null, d.phone || null, d.birthday || null, d.anniversary || null, req.user.id]
    );
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'A doctor with this code already exists' });
    throw e;
  }
  for (const uid of assignTo) {
    await req.db.query('INSERT IGNORE INTO doctor_assignments (doctor_id, user_id) SELECT ?, id FROM users WHERE id = ?', [r.insertId, uid]);
  }
  res.status(201).json({ id: r.insertId });
});

/** The doctor is on this person's list, or on a list in their team, or the caller is admin. */
async function canTouchDoctor(req, doctorId) {
  if (req.user.role === 'admin') return true;
  const [rows] = await req.db.query('SELECT user_id FROM doctor_assignments WHERE doctor_id = ?', [doctorId]);
  const ids = rows.map((r) => r.user_id);
  if (ids.includes(req.user.id)) return true;
  const team = await teamUserIds(req.db, req.user.id);
  return ids.some((i) => team.includes(i));
}

// Managers (L2/L3) and admin keep a doctor's phone, birthday, anniversary and address up to date. Reps (L1) cannot edit doctors.
const detailsSchema = z.object({
  phone: z.string().trim().max(20).nullable().optional(),
  address: z.string().trim().max(255).nullable().optional(),
  birthday: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  anniversary: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
}).strict();
router.patch('/doctors/:id/details', requireRole('admin', 'L3', 'L2'), async (req, res) => {
  const p = detailsSchema.safeParse(req.body);
  if (!p.success) return res.status(400).json({ error: p.error.issues[0].message });
  const id = Number(req.params.id);
  if (!(await canTouchDoctor(req, id))) return res.status(403).json({ error: 'That doctor is not on your list' });
  const keys = Object.keys(p.data);
  if (!keys.length) return res.status(400).json({ error: 'Nothing to change' });
  await req.db.query(`UPDATE doctors SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...keys.map((k) => p.data[k] || null), id]);
  res.json({ ok: true });
});

// Take a doctor off someone's list (their own, or a team member's for managers). Their future plans for that doctor go too; history stays.
router.delete('/doctors/:id/assignments/:userId', async (req, res) => {
  const id = Number(req.params.id), who = Number(req.params.userId);
  if (who !== req.user.id && !(await managesUser(req, who))) return res.status(403).json({ error: 'You can only change your own list or your team\'s' });
  const [r] = await req.db.query('DELETE FROM doctor_assignments WHERE doctor_id = ? AND user_id = ?', [id, who]);
  if (!r.affectedRows) return res.status(404).json({ error: 'That doctor is not on this list' });
  await req.db.query('DELETE FROM call_plans WHERE doctor_id = ? AND user_id = ? AND plan_date >= ?', [id, who, new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })]);
  res.json({ ok: true });
});

// Edit a doctor: details, ex-station flag, active flag and who the doctor is assigned to (the list given replaces the old one).
router.put('/doctors/:id', requireRole('admin', 'L3', 'L2'), async (req, res) => {
  const body = doctorSchema.extend({ isActive: z.boolean().default(true), assignTo: z.array(z.number().int().positive()).max(50).optional() }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: body.error.issues[0].message });
  const d = body.data, id = Number(req.params.id);
  if (req.user.role !== 'admin') {
    const ids = [req.user.id, ...(await teamUserIds(req.db, req.user.id))];
    // In your team, or added by you / your team (a doctor nobody is assigned to yet would otherwise be locked).
    const [[ok]] = await req.db.query('SELECT 1 AS ok FROM doctors d WHERE d.id = ? AND (d.added_by IN (?) OR EXISTS (SELECT 1 FROM doctor_assignments a WHERE a.doctor_id = d.id AND a.user_id IN (?))) LIMIT 1', [id, ids, ids]);
    if (!ok) return res.status(403).json({ error: 'That doctor is not in your team' });
  }
  try {
    const [r] = await req.db.query('UPDATE doctors SET code=?, name=?, category=?, speciality=?, area=?, hq=?, ex_station=?, address=?, phone=?, birthday=?, anniversary=?, is_active=? WHERE id=?',
      [d.code || null, d.name, d.category || null, d.speciality || null, d.area || null, d.hq || null, d.exStation ? 1 : 0, d.address || null, d.phone || null, d.birthday || null, d.anniversary || null, d.isActive ? 1 : 0, id]);
    if (!r.affectedRows) return res.status(404).json({ error: 'Doctor not found' });
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'A doctor with this code already exists' });
    throw e;
  }
  if (d.assignTo && req.user.role === 'admin') {
    await req.db.query(d.assignTo.length ? 'DELETE FROM doctor_assignments WHERE doctor_id = ? AND user_id NOT IN (?)' : 'DELETE FROM doctor_assignments WHERE doctor_id = ?', d.assignTo.length ? [id, d.assignTo] : [id]);
    for (const uid of d.assignTo) await req.db.query('INSERT IGNORE INTO doctor_assignments (doctor_id, user_id) SELECT ?, id FROM users WHERE id = ?', [id, uid]);
  }
  res.json({ ok: true });
});

// Admin deletes a doctor from the company. A doctor with call history is switched off (hidden everywhere, history kept) instead of erased.
router.delete('/doctors/:id', requireRole('admin'), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid doctor' });
  const [[d]] = await req.db.query('SELECT id FROM doctors WHERE id = ?', [id]);
  if (!d) return res.status(404).json({ error: 'Doctor not found' });
  try {
    await req.db.query('DELETE FROM doctors WHERE id = ?', [id]);
  } catch (e) {
    if (e.code !== 'ER_ROW_IS_REFERENCED_2' && e.code !== 'ER_ROW_IS_REFERENCED') throw e;
    await req.db.query('UPDATE doctors SET is_active = 0 WHERE id = ?', [id]);
    await req.db.query('DELETE FROM call_plans WHERE doctor_id = ? AND plan_date >= ?', [id, new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })]);
    return res.json({ ok: true, removed: false, deactivated: true });
  }
  res.json({ ok: true, removed: true });
});

export default router;
