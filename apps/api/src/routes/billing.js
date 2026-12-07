import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole, clearSubscriptionCache } from '../middleware/auth.js';
import { platform } from '../db/platform.js';
import { config } from '../config.js';
import { razorpay, RazorpayError, verifyCheckoutSignature, verifyWebhookSignature } from '../billing/razorpay.js';
import { billingEnabled, listTiers, TIERS, TIER_CODES, seatsFor, periodChargePaise, describePlan, razorpayPlanFor } from '../billing/pricing.js';
import { applyPlan, readPending } from '../billing/subscription.js';
import { handleRazorpayEvent } from '../billing/webhook.js';
import { renderInvoiceHtml } from '../billing/invoices.js';

const router = Router();
// Billing screens must keep working when a plan has lapsed, so this router does NOT use the read-only guard.
const admin = [requireAuth, requireRole('admin')];

const planSchema = z.object({
  tier: z.enum(TIER_CODES),
  teams: z.number().int().min(1).max(config.MAX_TEAMS),
  extraReps: z.number().int().min(0).max(config.MAX_SEATS).default(0),
  cycle: z.enum(['monthly', 'annual']).default('monthly'),
});
const planError = 'Choose Starter (1 to 3 teams) or Growth (up to 20 teams). For more than 20 teams, contact us for Enterprise.';
const overCap = (d) => (d.teams > TIERS[d.tier].maxTeams
  ? (d.tier === 'starter' ? 'Starter is for up to 3 teams. Choose Growth for more.' : 'Growth is for up to 20 teams. For more, contact us for Enterprise.') : null);
const tooFew = (users, seats) => `You have ${users} active users and this plan allows ${seats}. Add a team or extra reps, or deactivate some users first.`;
const notConfigured = (res) => res.status(503).json({ error: 'Online payments are not switched on for this installation yet.' });

async function loadSub(orgId) {
  const [[s]] = await platform.query(
    `SELECT status, rz_status, seats, unit_paise, tier, teams, extra_reps, billing_cycle, pending_change, razorpay_subscription_id, cancel_at_period_end,
            UNIX_TIMESTAMP(trial_ends_at) * 1000 AS trial_ms,
            UNIX_TIMESTAMP(current_period_end) * 1000 AS period_ms,
            UNIX_TIMESTAMP(grace_ends_at) * 1000 AS grace_ms
       FROM subscriptions WHERE org_id = ?`,
    [orgId]
  );
  return s;
}
const activeUsers = async (db) => (await db.query("SELECT COUNT(*) AS n FROM users WHERE status = 'active'"))[0][0].n;
const isSubscribed = (s) => s && ['authenticated', 'active'].includes(s.rz_status);

router.get('/billing', ...admin, async (req, res) => {
  const s = await loadSub(req.org.id);
  const [payments] = await platform.query(
    `SELECT id, invoice_number, amount_paise, description, UNIX_TIMESTAMP(paid_at) * 1000 AS paid_ms,
            UNIX_TIMESTAMP(period_start) * 1000 AS start_ms, UNIX_TIMESTAMP(period_end) * 1000 AS end_ms
       FROM payments WHERE org_id = ? ORDER BY paid_at DESC, id DESC LIMIT 24`,
    [req.org.id]
  );
  const users = await activeUsers(req.db);
  const pending = readPending(s);
  res.json({
    enabled: billingEnabled(),
    keyId: billingEnabled() ? config.RAZORPAY_KEY_ID : null,
    tiers: listTiers(),
    teamReps: config.TEAM_REPS,
    annualMonthsCharged: config.ANNUAL_MONTHS_CHARGED,
    launchOffer: Boolean(config.RAZORPAY_LAUNCH_OFFER_ID),
    priceIncludesGst: config.PRICE_INCLUDES_GST,
    gstPercent: config.GST_PERCENT,
    tier: s.tier, teams: s.teams, extraReps: s.extra_reps ?? 0, cycle: s.billing_cycle || 'monthly',
    periodChargePaise: s.unit_paise ?? null,   // what each billing period charges, GST included, when subscribed
    pendingChange: pending ? { tier: pending.tier, teams: pending.teams, extraReps: pending.extraReps, amountPaise: pending.amountPaise } : null,
    status: s.status,
    subscribed: isSubscribed(s),
    seats: s.seats,
    activeUsers: users,
    trialEndsAt: s.trial_ms ? Number(s.trial_ms) : null,
    currentPeriodEnd: s.period_ms ? Number(s.period_ms) : null,
    graceEndsAt: s.grace_ms ? Number(s.grace_ms) : null,
    cancelAtPeriodEnd: Boolean(s.cancel_at_period_end),
    payments: payments.map((p) => ({ id: p.id, invoiceNumber: p.invoice_number, amountPaise: p.amount_paise, description: p.description || null, paidAt: Number(p.paid_ms), periodStart: p.start_ms ? Number(p.start_ms) : null, periodEnd: p.end_ms ? Number(p.end_ms) : null })),
  });
});

// Step 1 of paying: create the Razorpay subscription and hand the id to the browser's checkout.
router.post('/billing/subscribe', ...admin, async (req, res) => {
  if (!billingEnabled()) return notConfigured(res);
  const body = planSchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: planError });
  const { tier, teams, extraReps, cycle } = body.data;
  if (overCap(body.data)) return res.status(400).json({ error: overCap(body.data) });
  const users = await activeUsers(req.db);
  if (seatsFor(teams, extraReps) < users) return res.status(400).json({ error: tooFew(users, seatsFor(teams, extraReps)) });

  const s = await loadSub(req.org.id);
  if (s.status === 'setup') return res.status(409).json({ error: 'Finish setting up your company first. Your free trial starts then, and you can subscribe any time.' });
  if (isSubscribed(s) && s.status !== 'expired' && s.status !== 'canceled') return res.status(409).json({ error: 'You already have a subscription. Use "Change plan" instead.' });

  const amountPaise = periodChargePaise(tier, teams, extraReps, cycle);
  let planId;
  try { planId = await razorpayPlanFor(amountPaise, cycle); } catch (e) { return res.status(e.status === 502 ? 502 : 400).json({ error: e.message }); }
  const payload = {
    plan_id: planId,
    total_count: cycle === 'annual' ? 10 : 120,
    quantity: 1,
    customer_notify: true,
    notes: { org_id: String(req.org.id), org_slug: req.org.slug, tier, teams: String(teams), extra_reps: String(extraReps), cycle },
  };
  // Launch offer (a Razorpay offer, e.g. 20% off the first 3 months) applies to monthly plans only.
  if (cycle === 'monthly' && config.RAZORPAY_LAUNCH_OFFER_ID) payload.offer_id = config.RAZORPAY_LAUNCH_OFFER_ID;
  // If a free trial is still running, start billing when it ends instead of charging twice.
  if (s.status === 'trialing' && s.trial_ms && Number(s.trial_ms) - Date.now() > 3600_000) payload.start_at = Math.floor(Number(s.trial_ms) / 1000);

  let sub;
  try { sub = await razorpay.createSubscription(payload); } catch (e) { return res.status(e.status === 502 ? 502 : 400).json({ error: e.message }); }
  // The plan takes effect once the customer authorises payment (checkout verified, or the webhook says so).
  const pending = { tier, teams, extraReps, cycle, amountPaise, planId, first: true };
  await platform.query('UPDATE subscriptions SET razorpay_subscription_id = ?, rz_status = ?, pending_change = ? WHERE org_id = ?', [sub.id, sub.status || 'created', JSON.stringify(pending), req.org.id]);
  res.json({ subscriptionId: sub.id, keyId: config.RAZORPAY_KEY_ID, plan: describePlan(body.data), amountPaise, startsAt: payload.start_at ? payload.start_at * 1000 : null, name: req.org.name });
});

// Step 2: browser tells us checkout finished. The signed webhook is the source of truth; this just gives instant feedback.
router.post('/billing/verify', ...admin, async (req, res) => {
  const b = z.object({ razorpay_payment_id: z.string(), razorpay_subscription_id: z.string(), razorpay_signature: z.string() }).safeParse(req.body);
  if (!b.success) return res.status(400).json({ error: 'Missing payment details' });
  const s = await loadSub(req.org.id);
  if (!s || s.razorpay_subscription_id !== b.data.razorpay_subscription_id) return res.status(400).json({ error: 'This payment does not belong to your subscription' });
  if (!verifyCheckoutSignature(b.data.razorpay_payment_id, b.data.razorpay_subscription_id, b.data.razorpay_signature)) return res.status(400).json({ error: 'Payment could not be verified' });
  await platform.query("UPDATE subscriptions SET rz_status = 'authenticated' WHERE org_id = ? AND rz_status = 'created'", [req.org.id]);
  const p = readPending(s);
  if (p?.first) await applyPlan(req.org.id, p); // a new subscription's plan applies once payment is authorised
  clearSubscriptionCache();
  res.json({ ok: true, message: 'Payment received. Your subscription will show as active in a moment.' });
});

// Change plan, teams or extra reps. More applies now; less applies at the end of the paid cycle.
// Switching between monthly and annual is not done here (Razorpay cannot change a subscription's billing period).
router.post('/billing/plan', ...admin, async (req, res) => {
  if (!billingEnabled()) return notConfigured(res);
  const s = await loadSub(req.org.id);
  if (!isSubscribed(s) || !s.tier) return res.status(409).json({ error: 'Subscribe first, then you can change your plan.' });
  if (s.tier === 'enterprise') return res.status(409).json({ error: 'Enterprise plans are changed by our team. Contact us.' });
  const body = planSchema.safeParse({ ...req.body, cycle: s.billing_cycle });
  if (!body.success) return res.status(400).json({ error: planError });
  const { tier, teams, extraReps, cycle } = body.data;
  if (overCap(body.data)) return res.status(400).json({ error: overCap(body.data) });
  const users = await activeUsers(req.db);
  if (seatsFor(teams, extraReps) < users) return res.status(400).json({ error: tooFew(users, seatsFor(teams, extraReps)) });
  if (tier === s.tier && teams === s.teams && extraReps === (s.extra_reps ?? 0)) return res.json({ ok: true, effective: 'now' });

  const amountPaise = periodChargePaise(tier, teams, extraReps, cycle);
  const more = amountPaise > (s.unit_paise ?? 0) || seatsFor(teams, extraReps) > s.seats || (tier === 'growth' && s.tier !== 'growth');
  const when = more || s.rz_status === 'authenticated' ? 'now' : 'cycle_end';
  let planId;
  try {
    planId = await razorpayPlanFor(amountPaise, cycle);
    await razorpay.updateSubscription(s.razorpay_subscription_id, { plan_id: planId, quantity: 1, schedule_change_at: when });
  } catch (e) {
    const upi = /upi|emandate/i.test(e.message);
    return res.status(409).json({ error: upi ? 'Your payment method (UPI or eMandate) cannot change the plan automatically. Contact support and we will switch you over.' : e.message });
  }
  const next = { tier, teams, extraReps, cycle, amountPaise, planId };
  if (when === 'now') await applyPlan(req.org.id, next);
  else await platform.query('UPDATE subscriptions SET pending_change = ? WHERE org_id = ?', [JSON.stringify(next), req.org.id]);
  await platform.query('INSERT INTO platform_audit (org_id, action, detail) VALUES (?, ?, ?)', [req.org.id, 'plan.change', `${describePlan(next)} (${when}) by ${req.user.username}`]);
  clearSubscriptionCache();
  res.json({ ok: true, effective: when === 'now' ? 'now' : 'next billing date', plan: describePlan(next), amountPaise });
});

router.post('/billing/cancel', ...admin, async (req, res) => {
  if (!billingEnabled()) return notConfigured(res);
  const s = await loadSub(req.org.id);
  if (!isSubscribed(s)) return res.status(409).json({ error: 'There is no active subscription to cancel.' });
  const atCycleEnd = s.rz_status === 'active';
  try { await razorpay.cancelSubscription(s.razorpay_subscription_id, atCycleEnd); } catch (e) { return res.status(409).json({ error: e.message }); }
  await platform.query('UPDATE subscriptions SET cancel_at_period_end = ?, rz_status = ? WHERE org_id = ?', [atCycleEnd ? 1 : 0, atCycleEnd ? 'active' : 'cancelled', req.org.id]);
  clearSubscriptionCache();
  res.json({ ok: true, message: atCycleEnd ? 'Your subscription will end at the close of the current billing period. Your data stays safe.' : 'Subscription cancelled before the first charge.' });
});

router.get('/billing/payments/:id/invoice', ...admin, async (req, res) => {
  const [[p]] = await platform.query('SELECT * FROM payments WHERE id = ? AND org_id = ?', [req.params.id, req.org.id]);
  if (!p) return res.sendStatus(404);
  const [rows] = await req.db.query("SELECT `key`, value FROM settings WHERE `key` IN ('company_name','gst_number','address')");
  const s = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  res.type('html').send(renderInvoiceHtml({ payment: p, org: req.org, billTo: { name: s.company_name || req.org.name, gst: s.gst_number, address: s.address } }));
});

export default router;

/** Razorpay → us. Mounted with a raw-body parser because the signature is over the exact bytes sent. */
export async function razorpayWebhook(req, res) {
  const raw = req.body; // Buffer
  if (!Buffer.isBuffer(raw) || !verifyWebhookSignature(raw, req.get('x-razorpay-signature'))) return res.status(400).json({ error: 'Invalid signature' });
  let evt;
  try { evt = JSON.parse(raw.toString('utf8')); } catch { return res.status(400).json({ error: 'Invalid JSON' }); }
  const eventId = req.get('x-razorpay-event-id');
  if (eventId) {
    const [r] = await platform.query('INSERT IGNORE INTO webhook_events (event_id, event) VALUES (?, ?)', [eventId, String(evt.event).slice(0, 60)]);
    if (!r.affectedRows) return res.json({ ok: true, duplicate: true }); // already processed
  }
  try {
    const result = await handleRazorpayEvent(evt);
    res.json({ ok: true, result });
  } catch (e) {
    // Let Razorpay retry: forget the event id so the retry is processed.
    if (eventId) await platform.query('DELETE FROM webhook_events WHERE event_id = ?', [eventId]).catch(() => {});
    console.error('webhook failed', evt.event, e);
    res.status(500).json({ error: 'Failed' });
  }
}
