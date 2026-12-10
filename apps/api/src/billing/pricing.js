import { config } from '../config.js';
import { platform } from '../db/platform.js';
import { razorpay } from './razorpay.js';

/** GST treatment applied to a list price: list prices are "+ GST" unless PRICE_INCLUDES_GST=true. */
export const charged = (paise) => (config.PRICE_INCLUDES_GST ? paise : Math.round(paise * (1 + config.GST_PERCENT / 100)));

/**
 * Per-user plans (2026-12-10). Every plan is priced per billed user per month (+ GST), with a minimum number of billed users.
 * `includes` are the feature switches (org_addons codes) the plan carries: 'insights' is every Growth-only feature,
 * 'billing' and 'payslips' are the two add-ons. On Starter and Growth the add-ons are bought per user; Enterprise includes them.
 */
export const TIERS = {
  starter: {
    code: 'starter', name: 'Starter', minUsers: 5, maxUsers: 15, includes: [], selfServe: true, cycles: ['monthly', 'annual'], annualDiscount: true,
    userPaise: () => config.PRICE_STARTER_PAISE,
    features: ['Doctor calls with e-detailing and geofenced call reports', 'Attendance with GPS', 'Tour and day planning', 'Expenses and leave with manager approval'],
    planned: [],
  },
  growth: {
    code: 'growth', name: 'Growth', minUsers: 10, maxUsers: null, includes: ['insights'], selfServe: true, cycles: ['monthly', 'annual'], annualDiscount: true,
    userPaise: () => config.PRICE_GROWTH_PAISE,
    features: ['Everything in Starter', 'RCPA', 'Campaigns', 'Targets and secondary sales', 'Reports and live map', 'Compliance grades', 'Excel and CSV imports', 'AI assistant'],
    planned: [],
  },
  enterprise: {
    code: 'enterprise', name: 'Enterprise', minUsers: 50, maxUsers: null, includes: ['insights', 'billing', 'payslips'], selfServe: false, cycles: ['annual'], annualDiscount: false, // annual contract at the list price
    userPaise: () => config.PRICE_ENTERPRISE_PAISE,
    features: ['Everything in Growth', 'Billing included (GST invoices, stock, collections)', 'Payslips included', 'Priority support', 'Annual contract'],
    planned: ['Two-factor sign-in for admins'],
  },
};
export const TIER_CODES = Object.keys(TIERS);
export const SELF_SERVE_TIERS = TIER_CODES.filter((c) => TIERS[c].selfServe);
/** Add-ons a company can buy per user on Starter and Growth. */
export const PAID_ADDONS = ['billing', 'payslips'];
/** Every feature switch a plan manages. Changing plan sets exactly these from the plan and its add-ons. */
export const PLAN_ADDONS = ['insights', 'billing', 'payslips'];
/** What the free trial (and setup) switches on: everything, so a company can try it all. */
export const TRIAL_ADDONS = PLAN_ADDONS;

/** Fewest users a plan bills for. */
export const minUsersFor = (tier) => Math.max(config.MIN_BILLED_USERS, TIERS[tier]?.minUsers ?? 0);
/** Paid add-ons that actually cost extra on this plan (Enterprise includes them). */
export const chargeableAddons = (tier, addons = []) => PAID_ADDONS.filter((a) => addons.includes(a) && !TIERS[tier]?.includes.includes(a));

// Add-on prices live in the `addons` table (the platform console edits them). Cached briefly.
let priceCache = null;
export async function addonPrices() {
  if (priceCache && Date.now() - priceCache.at < 60_000) return priceCache.prices;
  const [rows] = await platform.query('SELECT code, price_per_user_paise FROM addons');
  const prices = Object.fromEntries(rows.map((r) => [r.code, Number(r.price_per_user_paise)]));
  priceCache = { at: Date.now(), prices };
  return prices;
}
export const clearPriceCache = () => { priceCache = null; };

/** One user's monthly list price before GST: the plan plus each chargeable add-on. */
export const userMonthlyListPaise = (tier, addons, prices) =>
  TIERS[tier].userPaise() + chargeableAddons(tier, addons).reduce((sum, a) => sum + (prices[a] ?? 0), 0);
/**
 * One user's list price for a billing period before GST. Annual = 12 months less ANNUAL_DISCOUNT_PERCENT, rounded to the rupee,
 * on plans that offer a monthly choice; Enterprise is annual-only at its list price.
 */
export const userPeriodListPaise = (tier, addons, cycle, prices) => {
  const m = userMonthlyListPaise(tier, addons, prices);
  if (cycle !== 'annual') return m;
  return TIERS[tier].annualDiscount ? Math.round((m * 12 * (100 - config.ANNUAL_DISCOUNT_PERCENT)) / 100 / 100) * 100 : m * 12;
};
/** What one user costs per billing period, GST applied. This is the Razorpay plan amount; the quantity is the user count. */
export const userPeriodChargePaise = (tier, addons, cycle, prices) => charged(userPeriodListPaise(tier, addons, cycle, prices));
/** The whole bill for one period, GST applied. */
export const periodChargePaise = (tier, users, addons, cycle, prices) => userPeriodChargePaise(tier, addons, cycle, prices) * users;

export async function listTiers() {
  const prices = await addonPrices();
  return TIER_CODES.map((c) => {
    const t = TIERS[c];
    return {
      code: t.code, name: t.name, features: t.features, planned: t.planned, includes: t.includes, selfServe: t.selfServe, cycles: t.cycles, annualDiscount: t.annualDiscount,
      minUsers: minUsersFor(c), maxUsers: t.maxUsers,
      userListPaise: t.userPaise(), userChargePaise: charged(t.userPaise()),
      annualUserListPaise: userPeriodListPaise(c, [], 'annual', prices),
    };
  });
}
export async function listPaidAddons() {
  const prices = await addonPrices();
  const [rows] = await platform.query('SELECT code, name, description FROM addons WHERE code IN (?) AND is_active = 1 ORDER BY sort_order', [PAID_ADDONS]);
  return rows.map((r) => ({ code: r.code, name: r.name, description: r.description, userListPaise: prices[r.code] ?? 0, userChargePaise: charged(prices[r.code] ?? 0) }));
}

const addonNames = { billing: 'Billing', payslips: 'Payslips' };
export function describePlan({ tier, users, addons = [], cycle = 'monthly' }) {
  const t = TIERS[tier];
  if (!t || !users) return 'DOSE subscription';
  const extras = chargeableAddons(tier, addons).map((a) => addonNames[a]);
  return `DOSE ${t.name}, ${users} ${users === 1 ? 'user' : 'users'}${extras.length ? ` + ${extras.join(' + ')}` : ''}, ${cycle === 'annual' ? 'yearly' : 'monthly'}`;
}
export const parseAddons = (csv) => (csv ? String(csv).split(',').filter((a) => PAID_ADDONS.includes(a)).sort() : []);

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

/** Switch on exactly what the plan carries plus the add-ons bought with it. */
export async function applyTierAddons(orgId, tier, addons = [], conn = platform) {
  const want = new Set([...(TIERS[tier]?.includes ?? []), ...addons.filter((a) => PAID_ADDONS.includes(a))]);
  for (const code of PLAN_ADDONS) {
    if (want.has(code)) await conn.query('INSERT IGNORE INTO org_addons (org_id, addon_code) VALUES (?, ?)', [orgId, code]);
    else await conn.query('DELETE FROM org_addons WHERE org_id = ? AND addon_code = ?', [orgId, code]);
  }
  clearAddonCache();
}

/**
 * Razorpay plans are fixed-price: one plan per (per-user amount, period), created the first time it is needed.
 * The subscription's quantity is the number of billed users, so adding users only changes the quantity.
 */
export async function razorpayPlanFor(amountPaise, cycle = 'monthly') {
  const period = cycle === 'annual' ? 'yearly' : 'monthly';
  const [[row]] = await platform.query('SELECT plan_id FROM razorpay_plans WHERE unit_paise = ? AND period = ?', [amountPaise, period]);
  if (row) return row.plan_id;
  const rupees = (amountPaise / 100).toFixed(amountPaise % 100 ? 2 : 0);
  const plan = await razorpay.createPlan({
    period,
    interval: 1,
    item: { name: `DOSE - Rs ${rupees} per user per ${period === 'yearly' ? 'year' : 'month'}`, amount: amountPaise, currency: 'INR', description: 'DOSE per-user plan. Subscription quantity is the number of billed users.' },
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
