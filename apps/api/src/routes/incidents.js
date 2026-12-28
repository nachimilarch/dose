import { Router } from 'express';
import { z } from 'zod';
import { platform } from '../db/platform.js';

/** Security incident register, inside the operator console (mounted behind its sign-in). Each duty counts from when the incident was noticed. */
const router = Router();

// "Told" duties. CERT-In: 6 hours (2022 directions). Data Protection Board: full details in 72 hours (DPDP Rules 2025, rule 7).
// Customers: the law says "without delay"; 24 hours is DOSE's own target.
export const DUTIES = { certin: { hours: 6, label: 'CERT-In' }, customers: { hours: 24, label: 'Affected customers' }, board: { hours: 72, label: 'Data Protection Board' } };

const time = z.string().refine((v) => !Number.isNaN(Date.parse(v)), 'Give a date and time').transform((v) => new Date(v));
const duty = z.enum(['pending', 'done', 'not_needed']);
const text = (max) => z.string().trim().max(max).nullable();
const fields = {
  title: z.string().trim().min(3, 'Give it a short title').max(200),
  severity: z.enum(['low', 'medium', 'high', 'critical']),
  noticedAt: time.refine((d) => d.getTime() <= Date.now() + 60_000, 'It cannot be noticed in the future'),
  whatHappened: z.string().trim().min(3, 'Say what happened').max(10000),
  affected: text(1000).optional(),
};
const createSchema = z.object(fields);
const updateSchema = z.object({ ...fields, certin: duty, customers: duty, board: duty, reference: text(200), rootCause: text(10000), actions: text(10000), contained: z.boolean(), closed: z.boolean() }).partial();
const COLUMN = { title: 'title', severity: 'severity', noticedAt: 'noticed_at', whatHappened: 'what_happened', affected: 'affected', reference: 'reference', rootCause: 'root_cause', actions: 'actions' };

const unix = (c) => `UNIX_TIMESTAMP(${c}) * 1000 AS ${c}`;
const SELECT = `SELECT id, title, severity, what_happened, affected, certin, customers, board, reference, root_cause, actions, created_by,
  ${['noticed_at', 'certin_at', 'customers_at', 'board_at', 'contained_at', 'closed_at', 'updated_at'].map(unix).join(', ')} FROM incidents`;
const ms = (v) => (v == null ? null : Number(v));
const shape = (r) => ({
  id: r.id, title: r.title, severity: r.severity, whatHappened: r.what_happened, affected: r.affected, reference: r.reference, rootCause: r.root_cause, actions: r.actions,
  createdBy: r.created_by, noticedAt: ms(r.noticed_at), containedAt: ms(r.contained_at), closedAt: ms(r.closed_at), updatedAt: ms(r.updated_at),
  duties: Object.entries(DUTIES).map(([key, d]) => ({ key, label: d.label, hours: d.hours, state: r[key], at: ms(r[`${key}_at`]), dueAt: ms(r.noticed_at) + d.hours * 3600_000 })),
});
const load = async (id) => { const [[r]] = await platform.query(`${SELECT} WHERE id = ?`, [id]); return r ? shape(r) : null; };
const log = (req, id, detail) => platform.query('INSERT INTO platform_audit (admin_id, admin_email, action, detail, ip) VALUES (?,?,?,?,?)', [req.admin.id, req.admin.email, 'incident', `#${id} ${detail}`.slice(0, 500), req.ip]);

/** Open incidents, for the health alert. */
export async function openIncidents() {
  const [rows] = await platform.query(`${SELECT} WHERE closed_at IS NULL`);
  return rows.map(shape);
}

router.get('/', async (req, res) => {
  const [rows] = await platform.query(`${SELECT} ORDER BY closed_at IS NOT NULL, noticed_at DESC LIMIT 200`);
  res.json(rows.map(shape));
});

router.post('/', async (req, res) => {
  const p = createSchema.safeParse(req.body);
  if (!p.success) return res.status(400).json({ error: p.error.issues[0].message });
  const d = p.data;
  const [r] = await platform.query('INSERT INTO incidents (title, severity, noticed_at, what_happened, affected, created_by) VALUES (?,?,FROM_UNIXTIME(?),?,?,?)',
    [d.title, d.severity, Math.floor(d.noticedAt.getTime() / 1000), d.whatHappened, d.affected || null, req.admin.email]);
  await log(req, r.insertId, `opened: ${d.title} (${d.severity})`);
  res.status(201).json(await load(r.insertId));
});

router.put('/:id', async (req, res) => {
  const p = updateSchema.safeParse(req.body);
  if (!p.success) return res.status(400).json({ error: p.error.issues[0].message });
  const id = Number(req.params.id);
  const before = await load(id);
  if (!before) return res.status(404).json({ error: 'Incident not found' });
  const d = p.data;
  const state = Object.fromEntries(before.duties.map((x) => [x.key, d[x.key] ?? x.state]));
  if (d.closed && !before.closedAt) {
    const open = before.duties.find((x) => state[x.key] === 'pending');
    if (open) return res.status(409).json({ error: `Decide on "${open.label}" first: told, or not needed.` });
    if (!(d.rootCause ?? before.rootCause) || !(d.actions ?? before.actions)) return res.status(409).json({ error: 'Write the cause and what was changed before closing it.' });
  }
  const sets = [], args = [], changed = [];
  for (const [k, col] of Object.entries(COLUMN)) {
    if (d[k] === undefined) continue;
    if (k === 'noticedAt') { sets.push('noticed_at = FROM_UNIXTIME(?)'); args.push(Math.floor(d.noticedAt.getTime() / 1000)); } else { sets.push(`${col} = ?`); args.push(d[k] || null); }
    changed.push(col.replace('_', ' '));
  }
  for (const x of before.duties) {
    if (state[x.key] === x.state) continue;
    sets.push(`${x.key} = ?`, `${x.key}_at = ${state[x.key] === 'done' ? 'NOW()' : 'NULL'}`); args.push(state[x.key]);
    changed.push(`${x.label}: ${state[x.key].replace('_', ' ')}`);
  }
  for (const [k, col, was] of [['contained', 'contained_at', before.containedAt], ['closed', 'closed_at', before.closedAt]]) {
    if (d[k] === undefined || d[k] === Boolean(was)) continue;
    sets.push(`${col} = ${d[k] ? 'NOW()' : 'NULL'}`); changed.push(d[k] ? k : `not ${k}`);
  }
  if (sets.length) {
    await platform.query(`UPDATE incidents SET ${sets.join(', ')} WHERE id = ?`, [...args, id]);
    await log(req, id, changed.join('; '));
  }
  res.json(await load(id));
});

export default router;
