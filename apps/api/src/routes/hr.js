import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole, requireWritableSubscription } from '../middleware/auth.js';
import { todayIST, dateStr, monthStr, bad, visibleIds, managesUser, sendCsv } from '../lib/access.js';
import { num, r2 } from '../lib/books.js';
import { renderPayslip } from '../lib/payslipHtml.js';
import { notify } from '../notify/notify.js';
import { seal, unsealProfile, sealSnapshot, unsealSnapshot } from '../lib/sealed.js';
import { requireAddon } from '../middleware/addons.js';

/** HR: salary profiles, ex-station allowance, payslips, compliance grades, leave balance, attendance corrections. */
const router = Router();
router.use(['/hr', '/my', '/payslips', '/attendance-queries'], requireAuth, requireWritableSubscription);
// Paid add-on (see middleware/addons.js).
router.use(['/hr/employees', '/hr/exstation-rates', '/hr/exstation-detail', '/hr/adjustments', '/hr/payslips', '/my/payslips', '/payslips'], requireAddon('payslips'));
const admin = requireRole('admin');
const manager = requireRole('admin', 'L3', 'L2');

const money = z.coerce.number().min(0).max(100_000_000);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

async function setting(db, key, dflt) {
  const [[r]] = await db.query('SELECT value FROM settings WHERE `key` = ?', [key]);
  return r && r.value !== null && r.value !== '' ? r.value : dflt;
}

// ---------- salary profiles ----------
const profileSchema = z.object({
  empCode: z.string().trim().max(30).optional().nullable(), doj: dateStr.optional().nullable().or(z.literal('').transform(() => null)),
  hq: z.string().trim().max(80).optional().nullable(), bankName: z.string().trim().max(80).optional().nullable(),
  accountNo: z.string().trim().max(30).optional().nullable(),
  pan: z.string().trim().toUpperCase().regex(/^[A-Z]{5}\d{4}[A-Z]$/, 'PAN looks like ABCDE1234F').optional().nullable().or(z.literal('').transform(() => null)),
  basic: money.default(0), hra: money.default(0), specialAllowance: money.default(0), conveyance: money.default(0), daPerDay: money.default(0),
  pfApplicable: z.boolean().default(false), esiApplicable: z.boolean().default(false), tdsMonthly: money.default(0),
  uan: z.string().trim().max(20).optional().nullable(), esiNo: z.string().trim().max(20).optional().nullable(),
});

router.get('/hr/employees', admin, async (req, res) => {
  const [rows] = await req.db.query(
    `SELECT u.id, u.full_name, u.designation, u.role, u.status, p.emp_code, p.doj, p.hq, p.bank_name, p.account_no, p.pan, p.basic, p.hra, p.special_allowance, p.conveyance, p.da_per_day, p.pf_applicable, p.esi_applicable, p.tds_monthly, p.uan, p.esi_no
       FROM users u LEFT JOIN employee_profiles p ON p.user_id = u.id WHERE u.role <> 'admin' ORDER BY u.full_name`);
  res.json(rows.map(unsealProfile));
});

router.put('/hr/employees/:userId', admin, async (req, res) => {
  const b = profileSchema.safeParse(req.body);
  if (!b.success) return bad(res, b);
  const p = b.data, uid = Number(req.params.userId);
  const [[u]] = await req.db.query('SELECT id FROM users WHERE id = ?', [uid]);
  if (!u) return res.status(404).json({ error: 'User not found' });
  // ON DUPLICATE KEY fires on any unique key, so a clashing code would silently overwrite someone else's row. Check first.
  if (p.empCode) {
    const [[clash]] = await req.db.query('SELECT user_id FROM employee_profiles WHERE emp_code = ? AND user_id <> ?', [p.empCode, uid]);
    if (clash) return res.status(409).json({ error: 'That employee code is already used' });
  }
  try {
    await req.db.query(
      `INSERT INTO employee_profiles (user_id, emp_code, doj, hq, bank_name, account_no, pan, basic, hra, special_allowance, conveyance, da_per_day, pf_applicable, esi_applicable, tds_monthly, uan, esi_no) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE emp_code=VALUES(emp_code), doj=VALUES(doj), hq=VALUES(hq), bank_name=VALUES(bank_name), account_no=VALUES(account_no), pan=VALUES(pan),
         basic=VALUES(basic), hra=VALUES(hra), special_allowance=VALUES(special_allowance), conveyance=VALUES(conveyance), da_per_day=VALUES(da_per_day),
         pf_applicable=VALUES(pf_applicable), esi_applicable=VALUES(esi_applicable), tds_monthly=VALUES(tds_monthly), uan=VALUES(uan), esi_no=VALUES(esi_no)`,
      [uid, p.empCode || null, p.doj || null, p.hq || null, p.bankName || null, seal(p.accountNo), seal(p.pan), p.basic, p.hra, p.specialAllowance, p.conveyance, p.daPerDay, p.pfApplicable ? 1 : 0, p.esiApplicable ? 1 : 0, p.tdsMonthly, seal(p.uan), seal(p.esiNo)]);
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'That employee code is already used' });
    throw e;
  }
  res.json({ ok: true });
});

// ---------- ex-station rates ----------
router.get('/hr/exstation-rates', admin, async (req, res) => {
  const [rows] = await req.db.query('SELECT r.*, u.full_name AS person FROM exstation_rates r LEFT JOIN users u ON u.id = r.scope_user_id ORDER BY r.area, r.scope_user_id');
  res.json(rows);
});
router.put('/hr/exstation-rates', admin, async (req, res) => {
  const b = z.object({ area: z.string().trim().min(1).max(80), distanceKm: money, costPerKm: money, userId: z.number().int().nonnegative().default(0) }).safeParse(req.body);
  if (!b.success) return bad(res, b);
  const d = b.data;
  await req.db.query('INSERT INTO exstation_rates (scope_user_id, area, distance_km, cost_per_km) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE distance_km=VALUES(distance_km), cost_per_km=VALUES(cost_per_km)', [d.userId, d.area, d.distanceKm, d.costPerKm]);
  res.json({ ok: true });
});
router.delete('/hr/exstation-rates/:id', admin, async (req, res) => {
  await req.db.query('DELETE FROM exstation_rates WHERE id = ?', [Number(req.params.id)]);
  res.json({ ok: true });
});

/** Days a person worked in ex-station towns: one allowance per date + HQ, distance x rate x 2 (there and back). */
async function exStationDetail(db, userId, month) {
  const [days] = await db.query(
    `SELECT v.visit_date AS date, COALESCE(NULLIF(d.hq, ''), d.area) AS hq, COUNT(*) AS visits
       FROM dcr_visits v JOIN doctors d ON d.id = v.doctor_id
      WHERE v.user_id = ? AND d.ex_station = 1 AND DATE_FORMAT(v.visit_date, '%Y-%m') = ? GROUP BY v.visit_date, COALESCE(NULLIF(d.hq, ''), d.area) ORDER BY v.visit_date`, [userId, month]);
  const [rates] = await db.query('SELECT scope_user_id, area, distance_km, cost_per_km FROM exstation_rates WHERE scope_user_id IN (0, ?)', [userId]);
  const rateFor = (hq) => rates.find((r) => r.scope_user_id === userId && r.area === hq) || rates.find((r) => r.scope_user_id === 0 && r.area === hq);
  return days.map((x) => {
    const r = rateFor(x.hq);
    const date = typeof x.date === 'string' ? x.date : x.date.toLocaleDateString('en-CA');
    return { date, hq: x.hq, visits: x.visits, distanceKm: r ? num(r.distance_km) : 0, costPerKm: r ? num(r.cost_per_km) : 0, amount: r ? r2(num(r.distance_km) * num(r.cost_per_km) * 2) : 0, rateMissing: !r };
  });
}
router.get('/hr/exstation-detail', admin, async (req, res) => {
  const q = z.object({ userId: z.coerce.number().int().positive(), month: monthStr }).safeParse(req.query);
  if (!q.success) return bad(res, q);
  const rows = await exStationDetail(req.db, q.data.userId, q.data.month);
  res.json({ rows, total: r2(rows.reduce((s, r) => s + r.amount, 0)) });
});

// ---------- adjustments (arrears / deductions) ----------
router.get('/hr/adjustments', admin, async (req, res) => {
  const q = z.object({ month: monthStr }).safeParse(req.query);
  if (!q.success) return bad(res, q);
  const [rows] = await req.db.query('SELECT a.id, a.user_id, u.full_name, a.kind, a.label, a.amount, a.reference FROM payslip_adjustments a JOIN users u ON u.id = a.user_id WHERE DATE_FORMAT(a.month, "%Y-%m") = ? ORDER BY u.full_name', [q.data.month]);
  res.json(rows);
});
router.post('/hr/adjustments', admin, async (req, res) => {
  const b = z.object({ userId: z.number().int().positive(), month: monthStr, kind: z.enum(['arrear', 'deduction']), label: z.string().trim().min(1).max(60), amount: money.refine((v) => v > 0, 'Amount must be above zero'), reference: z.string().trim().max(100).optional() }).safeParse(req.body);
  if (!b.success) return bad(res, b);
  const d = b.data;
  const [[u]] = await req.db.query('SELECT id FROM users WHERE id = ?', [d.userId]);
  if (!u) return res.status(404).json({ error: 'User not found' });
  const [r] = await req.db.query('INSERT INTO payslip_adjustments (user_id, month, kind, label, amount, reference, created_by) VALUES (?,?,?,?,?,?,?)', [d.userId, `${d.month}-01`, d.kind, d.label, d.amount, d.reference || null, req.user.id]);
  res.status(201).json({ id: r.insertId });
});
router.delete('/hr/adjustments/:id', admin, async (req, res) => {
  await req.db.query('DELETE FROM payslip_adjustments WHERE id = ?', [Number(req.params.id)]);
  res.json({ ok: true });
});

// ---------- payslip maths ----------
async function workingDaysIn(db, month) {
  const [y, m] = month.split('-').map(Number);
  const dim = new Date(y, m, 0).getDate();
  const [hol] = await db.query('SELECT holiday_date FROM holidays WHERE DATE_FORMAT(holiday_date, "%Y-%m") = ?', [month]);
  const holidays = new Set(hol.map((h) => (typeof h.holiday_date === 'string' ? h.holiday_date : h.holiday_date.toLocaleDateString('en-CA'))));
  let sundays = 0, working = 0;
  for (let d = 1; d <= dim; d++) {
    const iso = `${month}-${String(d).padStart(2, '0')}`;
    const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    if (dow === 0) sundays++;
    else if (!holidays.has(iso)) working++;
  }
  return { dim, sundays, holidays: holidays.size, working };
}

export async function computePayslip(db, userId, month, lopMode = 'lop') {
  const [[row]] = await db.query(
    `SELECT u.id, u.full_name, u.designation, p.* FROM users u LEFT JOIN employee_profiles p ON p.user_id = u.id WHERE u.id = ?`, [userId]);
  const u = row && unsealProfile(row);
  if (!u) return { error: 'User not found', status: 404 };
  if (!u.basic && !u.hra && !u.special_allowance && !u.conveyance && !u.da_per_day) return { error: `${u.full_name} has no salary structure yet. Set it under HR first.`, status: 409 };
  const wd = await workingDaysIn(db, month);
  const [att] = await db.query(
    `SELECT SUM(CASE WHEN status='Present' THEN 1 WHEN status='Half Day' THEN 0.5 ELSE 0 END) AS reported,
            SUM(work_type = 'Field Work' AND status IN ('Present','Half Day')) AS field_days
       FROM attendance WHERE user_id = ? AND DATE_FORMAT(work_date, '%Y-%m') = ?`, [userId, month]);
  const [[lv]] = await db.query("SELECT COALESCE(SUM(days),0) AS d FROM leaves WHERE user_id = ? AND status = 'Approved' AND DATE_FORMAT(from_date, '%Y-%m') = ?", [userId, month]);
  const daysReported = num(att[0].reported), leaveDays = num(lv.d);
  const absentDays = Math.max(0, r2(wd.working - daysReported - leaveDays));
  const basic = num(u.basic);
  const lop = lopMode === 'lop' ? r2((basic / wd.dim) * absentDays) : 0;
  const dailyAllowance = r2(num(u.da_per_day) * daysReported);
  const ex = await exStationDetail(db, userId, month);
  const exStation = r2(ex.reduce((s, r) => s + r.amount, 0));
  const [adj] = await db.query('SELECT kind, label, amount, reference FROM payslip_adjustments WHERE user_id = ? AND DATE_FORMAT(month, "%Y-%m") = ?', [userId, month]);
  const arrears = adj.filter((a) => a.kind === 'arrear').map((a) => ({ label: a.label, amount: num(a.amount), reference: a.reference }));
  const otherDeductions = adj.filter((a) => a.kind === 'deduction').map((a) => ({ label: a.label, amount: num(a.amount), reference: a.reference }));
  const [[exp]] = await db.query("SELECT COALESCE(SUM(amount),0) AS a FROM expenses WHERE user_id = ? AND status = 'Approved' AND DATE_FORMAT(expense_date, '%Y-%m') = ?", [userId, month]);
  const pt = r2(num(await setting(db, 'professional_tax', 0)));
  const fixed = r2(basic + num(u.hra) + num(u.special_allowance) + num(u.conveyance));
  const arrearTotal = r2(arrears.reduce((s, a) => s + a.amount, 0));
  const earningsTotal = r2(fixed + dailyAllowance + exStation + arrearTotal);
  // Statutory deductions, only for people HR has switched them on for. PF: 12% of basic, wages capped at Rs 15,000.
  // ESI: 0.75% (employer 3.25%) of gross, only while gross is Rs 21,000 or less. TDS is the monthly amount HR entered, not a calculation.
  const pfWage = Math.min(basic, 15000);
  const pf = u.pf_applicable ? r2(Math.round(pfWage * 0.12)) : 0;
  const esiOn = !!u.esi_applicable && earningsTotal <= 21000;
  const esi = esiOn ? Math.ceil(earningsTotal * 0.0075) : 0;
  const tds = r2(num(u.tds_monthly));
  const employer = { pf: u.pf_applicable ? pf : 0, esi: esiOn ? Math.ceil(earningsTotal * 0.0325) : 0 };
  const dedTotal = r2(lop + pt + pf + esi + tds + otherDeductions.reduce((s, a) => s + a.amount, 0));
  const reimbursements = r2(num(exp.a));
  const [y, m] = month.split('-').map(Number);
  return {
    month, monthLabel: `${MONTHS[m - 1]} ${y}`, lopMode,
    employee: { id: u.id, name: u.full_name, designation: u.designation, empCode: u.emp_code, doj: u.doj ? String(u.doj instanceof Date ? u.doj.toLocaleDateString('en-CA') : u.doj).slice(0, 10) : null, hq: u.hq, pan: u.pan, uan: u.uan, esiNo: u.esi_no, bankName: u.bank_name, accountNo: u.account_no },
    attendance: { calendarDays: wd.dim, sundays: wd.sundays, holidays: wd.holidays, workingDays: wd.working, daysReported, fieldDays: num(att[0].field_days), approvedLeaveDays: leaveDays, absentDays },
    earnings: { basic, hra: num(u.hra), specialAllowance: num(u.special_allowance), conveyance: num(u.conveyance), dailyAllowance, exStation },
    exStationDetail: ex, arrears, otherDeductions,
    deductions: { lop, professionalTax: pt, pf, esi, tds },
    employerContributions: employer,
    reimbursements,
    totals: { earnings: earningsTotal, deductions: dedTotal },
    netPay: r2(earningsTotal - dedTotal + reimbursements),
  };
}

const slipQuery = z.object({ userId: z.coerce.number().int().positive(), month: monthStr, lopMode: z.enum(['lop', 'none']).default('lop') });

router.get('/hr/payslips/preview', admin, async (req, res) => {
  const q = slipQuery.safeParse(req.query);
  if (!q.success) return bad(res, q);
  const p = await computePayslip(req.db, q.data.userId, q.data.month, q.data.lopMode);
  if (p.error) return res.status(p.status).json({ error: p.error });
  res.json(p);
});

router.post('/hr/payslips', admin, async (req, res) => {
  const q = slipQuery.safeParse(req.body);
  if (!q.success) return bad(res, q);
  if (q.data.month > todayIST().slice(0, 7)) return res.status(409).json({ error: 'You cannot issue a payslip for a future month' });
  const p = await computePayslip(req.db, q.data.userId, q.data.month, q.data.lopMode);
  if (p.error) return res.status(p.status).json({ error: p.error });
  await req.db.query(
    `INSERT INTO payslips (user_id, month, net_pay, snapshot, issued_by, issued_at) VALUES (?,?,?,?,?,NOW())
     ON DUPLICATE KEY UPDATE net_pay=VALUES(net_pay), snapshot=VALUES(snapshot), issued_by=VALUES(issued_by), issued_at=NOW()`,
    [q.data.userId, `${q.data.month}-01`, p.netPay, sealSnapshot(JSON.stringify(p)), req.user.id]);
  await notify(req.db, q.data.userId, { kind: 'payslip', title: `Payslip for ${p.monthLabel} is ready`, body: 'You can view and print it from My payslips.', link: '/payslips' });
  res.status(201).json({ ok: true, netPay: p.netPay });
});

router.get('/hr/payslips', admin, async (req, res) => {
  const q = z.object({ month: monthStr }).safeParse(req.query);
  if (!q.success) return bad(res, q);
  const [rows] = await req.db.query('SELECT s.id, s.user_id, u.full_name, s.net_pay, s.issued_at FROM payslips s JOIN users u ON u.id = s.user_id WHERE DATE_FORMAT(s.month, "%Y-%m") = ? ORDER BY u.full_name', [q.data.month]);
  if (req.query.format === 'csv') return sendCsv(res, `payslips-${q.data.month}.csv`, [{ key: 'full_name', label: 'Employee' }, { key: 'net_pay', label: 'Net pay (INR)' }, { key: 'issued_at', label: 'Issued' }], rows);
  res.json(rows);
});

router.get('/my/payslips', async (req, res) => {
  const [rows] = await req.db.query('SELECT id, DATE_FORMAT(month, "%Y-%m") AS month, net_pay, issued_at FROM payslips WHERE user_id = ? ORDER BY month DESC LIMIT 60', [req.user.id]);
  res.json(rows);
});

router.get('/payslips/:id/html', async (req, res) => {
  const [[s]] = await req.db.query('SELECT user_id, snapshot FROM payslips WHERE id = ?', [Number(req.params.id)]);
  // Same answer for "missing" and "not yours" so ids can't be probed.
  if (!s || (req.user.role !== 'admin' && s.user_id !== req.user.id)) return res.status(404).json({ error: 'Payslip not found' });
  const [rows] = await req.db.query("SELECT `key`, value FROM settings WHERE `key` IN ('company_name','address')");
  const company = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'");
  res.send(renderPayslip(JSON.parse(unsealSnapshot(s.snapshot)), company));
});

// ---------- compliance ----------
export const gradeOf = (pct) => (pct >= 100 ? 'A+' : pct >= 90 ? 'A' : pct >= 75 ? 'B' : pct >= 60 ? 'C' : 'D');

router.get('/hr/compliance', requireAddon('insights'), manager, async (req, res) => {
  const q = z.object({ month: monthStr.default(todayIST().slice(0, 7)) }).safeParse(req.query);
  if (!q.success) return bad(res, q);
  const vis = await visibleIds(req);
  const wd = await workingDaysIn(req.db, q.data.month);
  const [users] = await req.db.query(`SELECT id, full_name, designation FROM users WHERE status = 'active' AND role <> 'admin' ${vis ? 'AND id IN (?)' : ''} ORDER BY full_name`, vis ? [vis] : []);
  const [att] = await req.db.query(
    `SELECT user_id, SUM(CASE WHEN status='Present' THEN 1 WHEN status='Half Day' THEN 0.5 ELSE 0 END) AS reported,
            SUM(clock_in_at IS NOT NULL AND TIME(clock_in_at) > '10:00:00') AS late
       FROM attendance WHERE DATE_FORMAT(work_date, '%Y-%m') = ? GROUP BY user_id`, [q.data.month]);
  const [calls] = await req.db.query('SELECT user_id, COUNT(*) AS n FROM dcr_visits WHERE DATE_FORMAT(visit_date, "%Y-%m") = ? GROUP BY user_id', [q.data.month]);
  const a = new Map(att.map((r) => [r.user_id, r])), c = new Map(calls.map((r) => [r.user_id, r.n]));
  const rows = users.map((u) => {
    const reported = num(a.get(u.id)?.reported);
    const pct = wd.working ? Math.round((reported / wd.working) * 1000) / 10 : 0;
    return { userId: u.id, name: u.full_name, designation: u.designation, workingDays: wd.working, daysReported: reported, lateDays: num(a.get(u.id)?.late), calls: c.get(u.id) || 0, compliancePct: pct, grade: gradeOf(pct) };
  });
  if (req.query.format === 'csv') return sendCsv(res, `compliance-${q.data.month}.csv`, [['name', 'Name'], ['designation', 'Designation'], ['workingDays', 'Working days'], ['daysReported', 'Days reported'], ['lateDays', 'Late days'], ['calls', 'Calls'], ['compliancePct', 'Compliance %'], ['grade', 'Grade']].map(([key, label]) => ({ key, label })), rows);
  res.json(rows);
});

// ---------- leave balance ----------
router.get('/hr/leave-balance', async (req, res) => {
  const q = z.object({ userId: z.coerce.number().int().positive().optional(), year: z.coerce.number().int().min(2020).max(2100).default(Number(todayIST().slice(0, 4))) }).safeParse(req.query);
  if (!q.success) return bad(res, q);
  const uid = q.data.userId || req.user.id;
  if (uid !== req.user.id) {
    const vis = await visibleIds(req);
    if (req.user.role === 'L1' || (vis && !vis.includes(uid))) return res.status(403).json({ error: 'Not allowed to view that user' });
  }
  const entitled = Number(await setting(req.db, 'leave_entitlement', 18));
  const [rows] = await req.db.query("SELECT leave_type, status, COALESCE(SUM(days),0) AS days FROM leaves WHERE user_id = ? AND YEAR(from_date) = ? GROUP BY leave_type, status", [uid, q.data.year]);
  const used = rows.filter((r) => r.status === 'Approved').reduce((s, r) => s + num(r.days), 0);
  const pending = rows.filter((r) => r.status === 'Pending').reduce((s, r) => s + num(r.days), 0);
  res.json({ userId: uid, year: q.data.year, entitled, used, pending, remaining: r2(entitled - used), byType: rows.filter((r) => r.status === 'Approved').map((r) => ({ type: r.leave_type, days: num(r.days) })) });
});

// ---------- attendance corrections ----------
router.post('/attendance-queries', async (req, res) => {
  const b = z.object({ workDate: dateStr, workType: z.string().trim().max(40).default('Field Work'), reason: z.string().trim().min(3, 'Please give a reason').max(255) }).safeParse(req.body);
  if (!b.success) return bad(res, b);
  const d = b.data;
  if (d.workDate > todayIST()) return res.status(400).json({ error: 'You cannot correct a future date' });
  const [[have]] = await req.db.query('SELECT id FROM attendance WHERE user_id = ? AND work_date = ?', [req.user.id, d.workDate]);
  if (have) return res.status(409).json({ error: 'You already have attendance on that day' });
  try {
    const [r] = await req.db.query('INSERT INTO attendance_queries (user_id, work_date, work_type, reason) VALUES (?,?,?,?)', [req.user.id, d.workDate, d.workType, d.reason]);
    res.status(201).json({ id: r.insertId });
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'You already raised a request for that day' });
    throw e;
  }
});

router.get('/attendance-queries', async (req, res) => {
  const vis = req.user.role === 'L1' ? [req.user.id] : await visibleIds(req);
  const [rows] = await req.db.query(
    `SELECT q.id, q.user_id, u.full_name, q.work_date, q.work_type, q.reason, q.status, q.created_at FROM attendance_queries q JOIN users u ON u.id = q.user_id
      WHERE ${vis ? 'q.user_id IN (?)' : '1=1'} ORDER BY q.status = 'Pending' DESC, q.work_date DESC LIMIT 300`, vis ? [vis] : []);
  res.json(rows);
});

router.patch('/attendance-queries/:id/decision', manager, async (req, res) => {
  const b = z.object({ status: z.enum(['Approved', 'Rejected']) }).safeParse(req.body);
  if (!b.success) return bad(res, b);
  const [[q]] = await req.db.query('SELECT * FROM attendance_queries WHERE id = ?', [Number(req.params.id)]);
  if (!q) return res.status(404).json({ error: 'Request not found' });
  if (!(await managesUser(req, q.user_id))) return res.status(403).json({ error: 'You cannot decide this request' });
  if (q.status !== 'Pending') return res.status(409).json({ error: `Already ${q.status.toLowerCase()}` });
  await req.db.query('UPDATE attendance_queries SET status = ?, decided_by = ?, decided_at = NOW() WHERE id = ?', [b.data.status, req.user.id, q.id]);
  await notify(req.db, q.user_id, { kind: 'decision', title: `Attendance request ${b.data.status.toLowerCase()}`, body: `Your correction for ${String(q.work_date instanceof Date ? q.work_date.toLocaleDateString('en-CA') : q.work_date).slice(0, 10)} was ${b.data.status.toLowerCase()}.`, link: '/attendance' });
  if (b.data.status === 'Approved') {
    await req.db.query("INSERT IGNORE INTO attendance (user_id, work_date, work_type, status) VALUES (?,?,?, 'Present')", [q.user_id, q.work_date, q.work_type]);
  }
  res.json({ ok: true });
});

export default router;
