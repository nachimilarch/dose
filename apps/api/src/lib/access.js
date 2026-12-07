import { z } from 'zod';
import { teamUserIds } from '../middleware/auth.js';

/** Shared helpers for field routes: who may see whom, date handling, validation. All dates are Asia/Kolkata (India-only product). */
export const TZ = 'Asia/Kolkata';
export const todayIST = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ });
export const monthIST = () => todayIST().slice(0, 7);

export const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => !Number.isNaN(Date.parse(s)), 'Invalid date');
export const monthStr = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Month must be YYYY-MM');
export const bad = (res, parsed) => res.status(400).json({ error: parsed.error.issues[0].message });

/** null = unrestricted (admin); otherwise this person plus everyone below them. */
export async function visibleIds(req) {
  if (req.user.role === 'admin') return null;
  return [req.user.id, ...(await teamUserIds(req.db, req.user.id))];
}
/** Admin, or a manager of `userId` (never for themselves). */
export async function managesUser(req, userId) {
  if (userId === req.user.id) return false;
  if (req.user.role === 'admin') return true;
  return (await teamUserIds(req.db, req.user.id)).includes(userId);
}
/** Honours ?userId= against what the caller may see. Without it: reps see themselves, managers their scope, admin everyone. */
export async function scope(req) {
  const vis = await visibleIds(req);
  const asked = req.query.userId ? Number(req.query.userId) : null;
  if (asked) {
    if (vis && !vis.includes(asked)) return { error: 'Not allowed to view that user' };
    return { ids: [asked] };
  }
  if (req.user.role === 'L1') return { ids: [req.user.id] };
  return { ids: vis };
}
export const inClause = (ids, col) => (ids ? { sql: ` AND ${col} IN (?)`, args: [ids] } : { sql: '', args: [] });
export const range = (q, col) => {
  let sql = '';
  const args = [];
  if (q.from && dateStr.safeParse(q.from).success) { sql += ` AND ${col} >= ?`; args.push(q.from); }
  if (q.to && dateStr.safeParse(q.to).success) { sql += ` AND ${col} <= ?`; args.push(q.to); }
  return { sql, args };
};

/** Minimal RFC-4180 CSV writer; guards against spreadsheet formula injection. */
export function toCsv(columns, rows) {
  const cell = (v) => {
    if (v == null) return '';
    let s = v instanceof Date ? v.toISOString() : String(v);
    if (/^[=+\-@\t\r]/.test(s) && Number.isNaN(Number(s))) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '﻿' + [columns.map((c) => cell(c.label)).join(','), ...rows.map((r) => columns.map((c) => cell(r[c.key])).join(','))].join('\r\n') + '\r\n';
}
export function sendCsv(res, name, columns, rows) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.send(toCsv(columns, rows));
}

/**
 * Doctors a person may plan and report on themselves (Cipher2.0): their own list; a manager also their
 * team's doctors (joint working, reported under the manager's own name); admin any active doctor.
 * Returns the subset of `doctorIds` allowed, and for each, the team member whose doctor it is (or null if their own).
 */
export async function callableDoctors(req, userId, doctorIds) {
  if (!doctorIds.length) return new Map();
  const [[u]] = await req.db.query('SELECT role FROM users WHERE id = ?', [userId]);
  if (u?.role === 'admin') {
    const [rows] = await req.db.query('SELECT id FROM doctors WHERE is_active = 1 AND id IN (?)', [doctorIds]);
    return new Map(rows.map((r) => [r.id, null]));
  }
  const team = u && u.role !== 'L1' ? await teamUserIds(req.db, userId) : [];
  const [rows] = await req.db.query(
    'SELECT a.doctor_id, a.user_id FROM doctor_assignments a JOIN doctors d ON d.id = a.doctor_id WHERE d.is_active = 1 AND a.doctor_id IN (?) AND a.user_id IN (?)',
    [doctorIds, [userId, ...team]]);
  const out = new Map();
  for (const r of rows) {
    if (r.user_id === userId) out.set(r.doctor_id, null);
    else if (!out.has(r.doctor_id)) out.set(r.doctor_id, r.user_id);
  }
  return out;
}
