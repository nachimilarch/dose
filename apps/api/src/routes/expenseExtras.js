import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { requireAuth, requireRole, requireWritableSubscription } from '../middleware/auth.js';
import { todayIST, dateStr, bad, managesUser } from '../lib/access.js';
import { num, r2 } from '../lib/books.js';
import { gradeFor } from '../lib/expensePolicy.js';
import { saveTenantFile, deleteTenantFile, resolveTenantFile, sniffImage } from '../files/storage.js';
import { travelledKm } from './field.js';

/** Grade rules, automatic DA/TA from the day's attendance and calls, and bill photos on claims. */
const router = Router();
router.use(['/expense-policy', '/expenses/auto', '/expenses/auto-preview', '/expenses/:id/bill'], requireAuth, requireWritableSubscription);
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 6 * 1024 * 1024, files: 1 } });

const money = z.number().min(0).max(1_000_000);
const optMoney = money.nullable();
router.get('/expense-policy', async (req, res) => {
  const [rows] = await req.db.query('SELECT * FROM expense_grades ORDER BY role');
  const own = ['L1', 'L2', 'L3'].includes(req.user.role) ? rows.filter((r) => r.role === req.user.role) : rows;
  const shape = (r) => ({ role: r.role, daHq: num(r.da_hq), daExstation: num(r.da_exstation), taPerKm: num(r.ta_per_km), lodgingLimit: r.lodging_limit == null ? null : num(r.lodging_limit), foodLimit: r.food_limit == null ? null : num(r.food_limit), dailyLimit: r.daily_limit == null ? null : num(r.daily_limit), billRequiredAbove: r.bill_required_above == null ? null : num(r.bill_required_above) });
  res.json((req.user.role === 'admin' ? rows : own).map(shape));
});
router.put('/expense-policy', requireRole('admin'), async (req, res) => {
  const p = z.object({ role: z.enum(['L1', 'L2', 'L3']), daHq: money, daExstation: money, taPerKm: money, lodgingLimit: optMoney, foodLimit: optMoney, dailyLimit: optMoney, billRequiredAbove: optMoney }).safeParse(req.body);
  if (!p.success) return bad(res, p);
  const d = p.data;
  await req.db.query(
    `INSERT INTO expense_grades (role, da_hq, da_exstation, ta_per_km, lodging_limit, food_limit, daily_limit, bill_required_above) VALUES (?,?,?,?,?,?,?,?)
     ON DUPLICATE KEY UPDATE da_hq=VALUES(da_hq), da_exstation=VALUES(da_exstation), ta_per_km=VALUES(ta_per_km), lodging_limit=VALUES(lodging_limit), food_limit=VALUES(food_limit), daily_limit=VALUES(daily_limit), bill_required_above=VALUES(bill_required_above)`,
    [d.role, d.daHq, d.daExstation, d.taPerKm, d.lodgingLimit, d.foodLimit, d.dailyLimit, d.billRequiredAbove]);
  res.json({ ok: true });
});

// ---- automatic DA and TA ----
/** What a day is worth: daily allowance (HQ or ex-station) and travel (GPS km x rate). */
async function dayClaim(db, user, grade, date) {
  const [[att]] = await db.query("SELECT id, status, work_type, clock_out_at, total_distance_km FROM attendance WHERE user_id = ? AND work_date = ? AND status IN ('Present','Half Day')", [user.id, date]);
  const [ex] = await db.query("SELECT COALESCE(NULLIF(d.hq,''), d.area) AS hq FROM dcr_visits v JOIN doctors d ON d.id = v.doctor_id WHERE v.user_id = ? AND v.visit_date = ? AND d.ex_station = 1", [user.id, date]);
  const [[calls]] = await db.query('SELECT COUNT(*) AS n FROM dcr_visits WHERE user_id = ? AND visit_date = ?', [user.id, date]);
  if (!att && !calls.n) return { date, skip: 'No attendance or calls that day' };
  const exStation = ex.length > 0;
  const share = att?.status === 'Half Day' ? 0.5 : 1;
  const da = r2(num(exStation ? grade.da_exstation : grade.da_hq) * share);
  let km = att ? num(att.total_distance_km) : 0;
  if (att && !km && !att.clock_out_at) km = await travelledKm(db, att.id); // today, still clocked in
  const ta = r2(km * num(grade.ta_per_km));
  return { date, da, ta, km: r2(km), exStation, hq: ex[0]?.hq ?? null };
}

async function claimsFor(req, dates) {
  const grade = await gradeFor(req.db, req.user.role);
  if (!grade) return { error: 'Daily and travel allowances are set up for field executives and managers, not for admins.' };
  const out = [];
  for (const date of dates) out.push(await dayClaim(req.db, req.user, grade, date));
  return { rows: out };
}

const span = z.object({ date: dateStr.optional(), from: dateStr.optional(), to: dateStr.optional() }).refine((v) => v.date || (v.from && v.to), 'Give a date, or a from and to date');
function datesOf(v) {
  const from = v.date ?? v.from, to = v.date ?? v.to;
  const out = [];
  for (let t = Date.parse(from); t <= Date.parse(to) && out.length < 32; t += 86400000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

router.get('/expenses/auto-preview', async (req, res) => {
  const p = span.safeParse(req.query);
  if (!p.success) return bad(res, p);
  const dates = datesOf(p.data).filter((d) => d <= todayIST());
  const r = await claimsFor(req, dates);
  if (r.error) return res.status(409).json({ error: r.error });
  res.json(r.rows);
});

router.post('/expenses/auto', async (req, res) => {
  const p = span.safeParse(req.body);
  if (!p.success) return bad(res, p);
  const today = todayIST();
  const dates = datesOf(p.data);
  if (dates.some((d) => d > today)) return res.status(400).json({ error: 'You cannot claim for a future date' });
  if (dates.some((d) => Date.parse(today) - Date.parse(d) > 62 * 86400000)) return res.status(400).json({ error: 'Claims older than two months are not accepted' });
  const r = await claimsFor(req, dates);
  if (r.error) return res.status(409).json({ error: r.error });
  const created = [], skipped = [];
  for (const c of r.rows) {
    if (c.skip) { skipped.push({ date: c.date, reason: c.skip }); continue; }
    for (const [kind, amount, category, desc] of [['DA', c.da, 'Daily allowance', c.exStation ? `Ex-station day${c.hq ? `: ${c.hq}` : ''}` : 'Headquarters day'], ['TA', c.ta, 'Travel (auto)', `${c.km} km by GPS`]]) {
      if (!amount) { skipped.push({ date: c.date, kind, reason: kind === 'DA' ? 'No daily allowance is set for your grade' : c.km ? 'No travel rate is set for your grade' : 'No distance recorded' }); continue; }
      const [[have]] = await req.db.query('SELECT id, status FROM expenses WHERE user_id = ? AND expense_date = ? AND auto_kind = ?', [req.user.id, c.date, kind]);
      if (have && have.status !== 'Pending') { skipped.push({ date: c.date, kind, reason: `Already ${have.status.toLowerCase()}` }); continue; }
      if (have) await req.db.query('UPDATE expenses SET amount = ?, description = ?, km = ? WHERE id = ?', [amount, desc, kind === 'TA' ? c.km : null, have.id]);
      else await req.db.query('INSERT INTO expenses (user_id, expense_date, category, amount, description, auto_kind, km) VALUES (?,?,?,?,?,?,?)', [req.user.id, c.date, category, amount, desc, kind, kind === 'TA' ? c.km : null]);
      created.push({ date: c.date, kind, amount });
    }
  }
  res.status(created.length ? 201 : 200).json({ created, skipped, total: r2(created.reduce((s, x) => s + x.amount, 0)) });
});

// ---- bill photo ----
router.post('/expenses/:id/bill', upload.single('bill'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Attach a photo in the "bill" field' });
  const [[e]] = await req.db.query('SELECT id, user_id, status, attachment_path, auto_kind FROM expenses WHERE id = ?', [Number(req.params.id)]);
  if (!e || e.user_id !== req.user.id) return res.status(404).json({ error: 'Expense not found' });
  if (e.status !== 'Pending') return res.status(409).json({ error: `This claim is already ${e.status.toLowerCase()}` });
  const kind = sniffImage(req.file.buffer);
  if (!kind) return res.status(400).json({ error: 'The bill must be a PNG, JPEG or WebP photo' });
  const rel = await saveTenantFile(req.org.id, 'bills', req.file.buffer, kind.ext);
  await req.db.query('UPDATE expenses SET attachment_path = ?, attachment_mime = ? WHERE id = ?', [rel, kind.mime, e.id]);
  if (e.attachment_path) await deleteTenantFile(req.org.id, e.attachment_path);
  res.status(201).json({ ok: true });
});

router.get('/expenses/:id/bill', async (req, res) => {
  const [[e]] = await req.db.query('SELECT user_id, attachment_path, attachment_mime FROM expenses WHERE id = ?', [Number(req.params.id)]);
  // The same answer for "no such claim", "no bill" and "not yours" so ids cannot be probed.
  const mine = e && (e.user_id === req.user.id || req.user.role === 'admin' || (await managesUser(req, e.user_id)));
  const abs = mine && e.attachment_path ? resolveTenantFile(req.org.id, e.attachment_path) : null;
  if (!abs) return res.sendStatus(404);
  res.set('Content-Type', e.attachment_mime).set('X-Content-Type-Options', 'nosniff').set('Cache-Control', 'private, max-age=300');
  res.sendFile(abs, (err) => err && !res.headersSent && res.sendStatus(404));
});

export default router;
