import { platform } from '../db/platform.js';
import { applyTierAddons, seatsFor } from './pricing.js';
import { clearSubscriptionCache } from '../middleware/auth.js';

/**
 * Puts a team plan into effect for a company: tier, teams, extra reps, billing cycle, the user limit (seats),
 * what each billing period charges, and the add-ons the tier carries (Growth = Payslips).
 */
export async function applyPlan(orgId, { tier, teams, extraReps = 0, cycle = 'monthly', amountPaise }) {
  const [[plan]] = await platform.query('SELECT id FROM plans WHERE code = ?', [tier]);
  await platform.query(
    `UPDATE subscriptions SET tier = ?, teams = ?, extra_reps = ?, billing_cycle = ?, seats = ?, unit_paise = ?, pending_change = NULL${plan ? ', plan_id = ?' : ''} WHERE org_id = ?`,
    [tier, teams, extraReps, cycle, seatsFor(teams, extraReps), amountPaise, ...(plan ? [plan.id] : []), orgId]
  );
  await applyTierAddons(orgId, tier);
  clearSubscriptionCache();
}

export const readPending = (s) => {
  if (!s?.pending_change) return null;
  try { return JSON.parse(s.pending_change); } catch { return null; }
};

/** A change Razorpay has now put into effect (it reports the new plan id): apply what we stored for it. */
export async function applyPendingIfDue(orgId, planId) {
  const [[s]] = await platform.query('SELECT pending_change FROM subscriptions WHERE org_id = ?', [orgId]);
  const p = readPending(s);
  if (!p || !planId || p.planId !== planId) return false;
  await applyPlan(orgId, p);
  return true;
}
