import { config } from '../config.js';
import { platform } from '../db/platform.js';
import { razorpay } from './razorpay.js';

/** GST treatment applied to a list price: list prices are "+ GST" unless PRICE_INCLUDES_GST=true. */
export const charged = (paise) => (config.PRICE_INCLUDES_GST ? paise : Math.round(paise * (1 + config.GST_PERCENT / 100)));

/**
 * Team-wise plans (2026-12-06). A team is one manager plus up to TEAM_REPS reps.
 * Starter = team reporting. Growth = team reporting + payslips (the 'payslips' add-on is switched on with it).
 */
export const TIERS = {
  starter: { code: 'starter', name: 'Starter', maxTeams: 3, addons: [], teamPaise: () => config.TEAM_PRICE_STARTER_PAISE, extraRepPaise: () => config.EXTRA_REP_STARTER_PAISE,
    features: ['Reps’ daily work: calls, reports, e-detailing, attendance, expenses', 'Manager access with a team view and approvals', 'Basic team reports'] },
  growth: { code: 'growth', name: 'Growth', maxTeams: 20, addons: ['payslips', 'insights'], teamPaise: () => config.TEAM_PRICE_GROWTH_PAISE, extraRepPaise: () => config.EXTRA_REP_GROWTH_PAISE,
    features: ['Everything in Starter', 'Payslips', 'Advanced dashboards: coverage, territory, targets against achievement', 'Priority support'] },
};
/** Not sold online: set up by us (platform admin) with custom pricing. Everything included. */
export const ENTERPRISE = { code: 'enterprise', name: 'Enterprise', addons: ['payslips', 'insights'] };
export const TIER_CODES = Object.keys(TIERS);
/** The add-ons a plan carries. Add-ons outside this list (e.g. Billing for older companies) are left alone. */
export const PLAN_ADDONS = ['payslips', 'insights'];

export const listTiers = () => Object.values(TIERS).map((t) => ({
  code: t.code, name: t.name, features: t.features, maxTeams: t.maxTeams,
  teamListPaise: t.teamPaise(), extraRepListPaise: t.extraRepPaise(),
  teamChargePaise: charged(t.teamPaise()), extraRepChargePaise: charged(t.extraRepPaise()),
}));

/** Users a plan allows: a manager and TEAM_REPS reps per team, plus extra reps. */
export const seatsFor = (teams, extraReps = 0) => teams * (config.TEAM_REPS + 1) + extraReps;
/** Monthly list price before GST. */
export const monthlyListPaise = (tier, teams, extraReps = 0) => teams * TIERS[tier].teamPaise() + extraReps * TIERS[tier].extraRepPaise();
/** What one billing period costs the customer, GST applied: a month, or a year at ANNUAL_MONTHS_CHARGED months. */
export const periodChargePaise = (tier, teams, extraReps, cycle) =>
  charged(monthlyListPaise(tier, teams, extraReps) * (cycle === 'annual' ? config.ANNUAL_MONTHS_CHARGED : 1));

export function describePlan({ tier, teams, extraReps = 0, cycle = 'monthly' }) {
  const t = TIERS[tier];
  if (tier === 'enterprise') return `DOSE Enterprise, ${teams || 0} teams`;
  if (!t || !teams) return 'DOSE subscription';
  return `DOSE ${t.name}, ${teams} ${teams === 1 ? 'team' : 'teams'}${extraReps ? ` + ${extraReps} extra ${extraReps === 1 ? 'rep' : 'reps'}` : ''}, ${cycle === 'annual' ? 'yearly' : 'monthly'}`;
}

// ---- which add-ons a company has (cached briefly; every guarded request asks) ----
export async function listAddons() {
  const [rows] = await platform.query('SELECT code, name, description, price_per_user_paise, per FROM addons WHERE is_active = 1 ORDER BY sort_order, code');
  return rows.map((r) => ({ code: r.code, name: r.name, description: r.description, per: r.per }));
}
const cache = new Map();
export async function orgAddonCodes(orgId) {
  const c = cache.get(orgId);
  if (c && Date.now() - c.at < 60_000) return c.codes;
  const [rows] = await platform.query('SELECT oa.addon_code FROM org_addons oa JOIN addons a ON a.code = oa.addon_code WHERE oa.org_id = ? AND a.is_active = 1', [orgId]);
  const codes = rows.map((r) => r.addon_code).sort();
  cache.set(orgId, { at: Date.now(), codes });
  return codes;
}
export const clearAddonCache = () => cache.clear();

/** Switch on exactly the plan add-ons the tier carries (others, like Billing for older companies, are untouched). */
export async function applyTierAddons(orgId, tier, conn = platform) {
  const want = (tier === 'enterprise' ? ENTERPRISE : TIERS[tier])?.addons ?? [];
  for (const code of PLAN_ADDONS) {
    if (want.includes(code)) await conn.query('INSERT IGNORE INTO org_addons (org_id, addon_code) VALUES (?, ?)', [orgId, code]);
    else await conn.query('DELETE FROM org_addons WHERE org_id = ? AND addon_code = ?', [orgId, code]);
  }
  clearAddonCache();
}

/** Razorpay plans are fixed-price: one plan per (amount, period), created the first time it is needed. */
export async function razorpayPlanFor(amountPaise, cycle = 'monthly') {
  const period = cycle === 'annual' ? 'yearly' : 'monthly';
  const [[row]] = await platform.query('SELECT plan_id FROM razorpay_plans WHERE unit_paise = ? AND period = ?', [amountPaise, period]);
  if (row) return row.plan_id;
  const rupees = (amountPaise / 100).toFixed(amountPaise % 100 ? 2 : 0);
  const plan = await razorpay.createPlan({
    period,
    interval: 1,
    item: { name: `DOSE - Rs ${rupees} per ${period === 'yearly' ? 'year' : 'month'}`, amount: amountPaise, currency: 'INR', description: 'DOSE team plan. Subscription quantity is always 1.' },
    notes: { unit_paise: String(amountPaise), period },
  });
  await platform.query('INSERT IGNORE INTO razorpay_plans (unit_paise, period, plan_id) VALUES (?, ?, ?)', [amountPaise, period, plan.id]);
  const [[saved]] = await platform.query('SELECT plan_id FROM razorpay_plans WHERE unit_paise = ? AND period = ?', [amountPaise, period]);
  return saved.plan_id;
}

/** Splits a GST-inclusive amount into taxable value and GST. */
export function splitGst(totalPaise) {
  const base = Math.round(totalPaise / (1 + config.GST_PERCENT / 100));
  return { base, gst: totalPaise - base };
}

export const billingEnabled = () => Boolean(config.RAZORPAY_KEY_ID && config.RAZORPAY_KEY_SECRET && config.RAZORPAY_WEBHOOK_SECRET);

/** Indian financial year label for a date, e.g. 2026-10-23 -> "26-27". */
export function financialYear(date = new Date()) {
  const ist = new Date(date.getTime() + 5.5 * 3600 * 1000);
  const y = ist.getUTCFullYear();
  const start = ist.getUTCMonth() >= 3 ? y : y - 1;
  return `${String(start).slice(2)}-${String(start + 1).slice(2)}`;
}
