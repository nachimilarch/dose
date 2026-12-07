import { num, r2 } from './books.js';

/** The pay-grade rules (DA, TA per km, limits, bill threshold) for a role. Admins have none. */
export async function gradeFor(db, role) {
  if (!['L1', 'L2', 'L3'].includes(role)) return null;
  const [[g]] = await db.query('SELECT * FROM expense_grades WHERE role = ?', [role]);
  return g ?? null;
}
const lim = (v) => (v == null ? null : num(v));

/**
 * Would adding `amount` in `category` on `date` break the grade's limits? Rejected claims do not count.
 * Returns an error message, or null when fine.
 */
export async function limitProblem(db, user, date, category, amount, excludeId = 0) {
  const g = await gradeFor(db, user.role);
  if (!g) return null;
  const [rows] = await db.query("SELECT category, SUM(amount) AS a FROM expenses WHERE user_id = ? AND expense_date = ? AND status <> 'Rejected' AND id <> ? GROUP BY category", [user.id, date, excludeId]);
  const total = rows.reduce((s, r) => s + num(r.a), 0);
  const inCat = num(rows.find((r) => r.category.toLowerCase() === category.toLowerCase())?.a);
  const per = [['lodging', lim(g.lodging_limit)], ['food', lim(g.food_limit)]].find(([k]) => category.toLowerCase() === k);
  if (per && per[1] != null && inCat + amount > per[1] + 0.001) return `${category} is limited to ₹${per[1]} a day for your grade${inCat ? ` (you already claimed ₹${r2(inCat)})` : ''}.`;
  const day = lim(g.daily_limit);
  if (day != null && total + amount > day + 0.001) return `Claims are limited to ₹${day} a day in total for your grade${total ? ` (you already claimed ₹${r2(total)})` : ''}.`;
  return null;
}

/** Does this manual claim still need a bill photo before it can be approved? */
export const needsBill = (grade, e) => !!grade && lim(grade.bill_required_above) != null && !e.auto_kind && !e.attachment_path && num(e.amount) > lim(grade.bill_required_above);
