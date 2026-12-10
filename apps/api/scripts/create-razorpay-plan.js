// Prints the Razorpay plan mapping for the per-user plans (2026-12-10). Read-only: it creates nothing in Razorpay.
// The server creates each Razorpay plan the first time a company needs it (src/billing/pricing.js razorpayPlanFor()):
// one plan per per-user amount and period, and the subscription quantity is the number of billed users.
//   node scripts/create-razorpay-plan.js
import { platform } from '../src/db/platform.js';
import { TIERS, SELF_SERVE_TIERS, PAID_ADDONS, addonPrices, userPeriodChargePaise, minUsersFor } from '../src/billing/pricing.js';

const rs = (p) => `Rs ${(p / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const combos = [[], ...PAID_ADDONS.map((a) => [a]), PAID_ADDONS];
try {
  const prices = await addonPrices();
  const [known] = await platform.query('SELECT unit_paise, period, plan_id FROM razorpay_plans');
  const idFor = (amount, cycle) => known.find((k) => k.unit_paise === amount && k.period === (cycle === 'annual' ? 'yearly' : 'monthly'))?.plan_id ?? '(created on first use)';
  for (const tier of [...SELF_SERVE_TIERS, 'enterprise']) {
    console.log(`\n${TIERS[tier].name} (billed for at least ${minUsersFor(tier)} users${TIERS[tier].maxUsers ? `, up to ${TIERS[tier].maxUsers}` : ''})`);
    for (const addons of tier === 'enterprise' ? [[]] : combos) {
      for (const cycle of TIERS[tier].cycles) {
        const amount = userPeriodChargePaise(tier, addons, cycle, prices);
        console.log(`  ${(addons.join(' + ') || 'no add-ons').padEnd(20)} ${cycle.padEnd(8)} ${rs(amount).padStart(12)} per user, GST incl.  ${idFor(amount, cycle)}`);
      }
    }
  }
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await platform.end();
}
