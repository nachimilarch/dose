import { platform } from '../db/platform.js';
import { config } from '../config.js';
import { clearSubscriptionCache } from '../middleware/auth.js';
import { nextInvoiceNumber } from './invoices.js';
import { splitGst, describePlan, parseAddons } from './pricing.js';
import { applyPendingIfDue } from './subscription.js';

const fromUnix = (s) => (s ? new Date(s * 1000) : null);

async function findSubscription(entity) {
  const [[row]] = await platform.query('SELECT org_id FROM subscriptions WHERE razorpay_subscription_id = ?', [entity.id]);
  return row ? row.org_id : null;
}

async function setState(orgId, entity, fields, rzStatus = entity.status) {
  const sets = ['rz_status = ?'];
  const vals = [rzStatus];
  // Seats (the user limit) come from our plan record, applied when a plan change takes effect, not straight from Razorpay.
  if (entity.current_end) { sets.push('current_period_end = ?'); vals.push(fromUnix(entity.current_end)); }
  if (entity.plan_id) {
    // A plan switch scheduled for the cycle end shows up here: keep the per-period charge in step.
    const [[plan]] = await platform.query('SELECT unit_paise FROM razorpay_plans WHERE plan_id = ?', [entity.plan_id]);
    // Razorpay plans are per user; the quantity is the number of billed users (1 on the older team plans).
    if (plan) { sets.push('unit_paise = ?'); vals.push(plan.unit_paise * (Number(entity.quantity) || 1)); }
  }
  for (const [k, v] of Object.entries(fields)) { sets.push(`${k} = ?`); vals.push(v); }
  await platform.query(`UPDATE subscriptions SET ${sets.join(', ')} WHERE org_id = ?`, [...vals, orgId]);
  // A new subscription, or a smaller plan scheduled for the cycle end, takes effect when Razorpay reports its plan.
  await applyPendingIfDue(orgId, entity.plan_id, entity.quantity);
}

async function recordPayment(orgId, sub, pay) {
  const conn = await platform.getConnection();
  try {
    await conn.beginTransaction();
    const [[dup]] = await conn.query('SELECT id FROM payments WHERE razorpay_payment_id = ?', [pay.id]);
    if (!dup) {
      const paidAt = fromUnix(pay.created_at) || new Date();
      const { base, gst } = splitGst(pay.amount);
      const [[cur]] = await conn.query('SELECT tier, seats, plan_addons, billing_cycle FROM subscriptions WHERE org_id = ?', [orgId]);
      const description = describePlan({ tier: cur?.tier, users: cur?.seats, addons: parseAddons(cur?.plan_addons), cycle: cur?.billing_cycle });
      await conn.query(
        `INSERT INTO payments (org_id, razorpay_payment_id, razorpay_subscription_id, razorpay_invoice_id, invoice_number,
           amount_paise, base_paise, gst_paise, gst_percent, currency, seats, flat_paise, description, period_start, period_end, paid_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [orgId, pay.id, sub.id, pay.invoice_id || null, await nextInvoiceNumber(conn, paidAt), pay.amount, base, gst,
         config.GST_PERCENT, pay.currency || 'INR', cur?.seats || Number(sub.quantity) || 1, 0, description, fromUnix(sub.current_start), fromUnix(sub.current_end), paidAt]
      );
    }
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}

/** Applies one verified Razorpay event. Returns a short label for logs/tests. */
export async function handleRazorpayEvent(evt) {
  const sub = evt.payload?.subscription?.entity;
  if (!sub) return 'ignored (no subscription)';
  const orgId = await findSubscription(sub);
  if (!orgId) return 'ignored (unknown subscription)';

  switch (evt.event) {
    case 'subscription.authenticated':
      await setState(orgId, sub, {}, 'authenticated');
      break;
    case 'subscription.activated':
      await setState(orgId, sub, { status: 'active', grace_ends_at: null, cancel_at_period_end: 0 }, 'active');
      break;
    case 'subscription.charged': {
      await setState(orgId, sub, { status: 'active', grace_ends_at: null }, 'active');
      const pay = evt.payload?.payment?.entity;
      if (pay) await recordPayment(orgId, sub, pay);
      break;
    }
    case 'subscription.pending': // card charge failed; Razorpay keeps retrying
      await setState(orgId, sub, { status: 'past_due', grace_ends_at: new Date(Date.now() + config.GRACE_DAYS * 86400_000) });
      break;
    case 'subscription.halted': // retries exhausted
    case 'subscription.completed':
      await setState(orgId, sub, { status: 'expired' });
      break;
    case 'subscription.paused':
      await setState(orgId, sub, { status: 'past_due', grace_ends_at: new Date() });
      break;
    case 'subscription.resumed':
      await setState(orgId, sub, { status: 'active', grace_ends_at: null }, 'active');
      break;
    case 'subscription.cancelled': {
      // Cancelled before the first charge while the free trial still runs: keep the trial going.
      const [[t]] = await platform.query(
        `SELECT s.trial_ends_at > NOW() AS in_trial, (SELECT COUNT(*) FROM payments p WHERE p.org_id = s.org_id) AS paid
           FROM subscriptions s WHERE s.org_id = ?`,
        [orgId]
      );
      const trialRunning = t && Number(t.in_trial) === 1 && Number(t.paid) === 0;
      await setState(orgId, sub, { status: trialRunning ? 'trialing' : 'canceled', cancel_at_period_end: 0 });
      break;
    }
    case 'subscription.updated':
      await setState(orgId, sub, {});
      break;
    default:
      return `ignored (${evt.event})`;
  }
  clearSubscriptionCache();
  return evt.event;
}
