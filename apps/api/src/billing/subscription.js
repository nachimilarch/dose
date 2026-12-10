import { platform } from '../db/platform.js';
import { applyTierAddons, PAID_ADDONS } from './pricing.js';
import { clearSubscriptionCache } from '../middleware/auth.js';

/**
 * Puts a per-user plan into effect for a company: plan, billed users (the user limit), paid add-ons, billing cycle,
 * what each billing period charges in total (GST included), and the features the plan carries.
 */
export async function applyPlan(orgId, { tier, users, addons = [], cycle = 'monthly', amountPaise }) {
  const [[plan]] = await platform.query('SELECT id FROM plans WHERE code = ?', [tier]);
  const paid = addons.filter((a) => PAID_ADDONS.includes(a)).sort();
  await platform.query(
    `UPDATE subscriptions SET tier = ?, plan_addons = ?, teams = NULL, extra_reps = 0, billing_cycle = ?, seats = ?, unit_paise = ?, pending_change = NULL${plan ? ', plan_id = ?' : ''} WHERE org_id = ?`,
    [tier, paid.join(',') || null, cycle, users, amountPaise ?? null, ...(plan ? [plan.id] : []), orgId]
  );
  await applyTierAddons(orgId, tier, paid);
  clearSubscriptionCache();
}

export const readPending = (s) => {
  if (!s?.pending_change) return null;
  try { return JSON.parse(s.pending_change); } catch { return null; }
};

/** A change Razorpay has now put into effect (it reports the new plan id and quantity): apply what we stored for it. */
export async function applyPendingIfDue(orgId, planId, quantity) {
  const [[s]] = await platform.query('SELECT pending_change FROM subscriptions WHERE org_id = ?', [orgId]);
  const p = readPending(s);
  if (!p || !planId || p.planId !== planId) return false;
  if (quantity && p.users && Number(quantity) !== p.users) return false;
  await applyPlan(orgId, p);
  return true;
}
