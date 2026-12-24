import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole, clearSubscriptionCache } from '../middleware/auth.js';
import { platform } from '../db/platform.js';
import { config } from '../config.js';
import { razorpay, RazorpayError, verifyCheckoutSignature, verifyWebhookSignature } from '../billing/razorpay.js';
import { billingEnabled, listTiers, listPaidAddons, TIERS, SELF_SERVE_TIERS, PAID_ADDONS, minUsersFor, addonPrices, userPeriodChargePaise, describePlan, razorpayPlanFor, parseAddons } from '../billing/pricing.js';
import { applyPlan, readPending } from '../billing/subscription.js';
import { handleRazorpayEvent } from '../billing/webhook.js';
import { renderInvoiceHtml, renderCreditNoteHtml } from '../billing/invoices.js';

const router = Router();
// Billing screens must keep working when a plan has lapsed, so this router does NOT use the read-only guard.
const admin = [requireAuth, requireRole('admin')];

const planSchema = z.object({
  tier: z.enum(SELF_SERVE_TIERS),
  users: z.number().int().min(1).max(config.MAX_SEATS),
  addons: z.array(z.enum(PAID_ADDONS)).max(PAID_ADDONS.length).default([]),
  cycle: z.enum(['monthly', 'annual']).default('monthly'),
});
const planError = 'Choose Starter or Growth and the number of users. For Enterprise (50+ users, annual), contact us.';
/** Plan size rules: Starter is 1 to 15 users, Growth bills at least 5 (so 5 to 15 users can choose either), every plan at least MIN_BILLED_USERS. */
function sizeProblem({ tier, users }) {
  const t = TIERS[tier];
  if (users < minUsersFor(tier)) return `${t.name} is billed for at least ${minUsersFor(tier)} users.`;
  if (t.maxUsers && users > t.maxUsers) return `${t.name} is for up to ${t.maxUsers} users. Choose Growth for more.`;
  return null;
}
const tooFew = (active, users) => `You have ${active} active users, admins included, and this plan allows ${users}. Add users to the plan, or deactivate some users first.`;
const notConfigured = (res) => res.status(503).json({ error: 'Online payments are not switched on for this installation yet.' });

async function loadSub(orgId) {
  const [[s]] = await platform.query(
    `SELECT status, rz_status, seats, unit_paise, tier, plan_addons, billing_cycle, pending_change, razorpay_subscription_id, cancel_at_period_end,
            UNIX_TIMESTAMP(trial_ends_at) * 1000 AS trial_ms,
            UNIX_TIMESTAMP(current_period_end) * 1000 AS period_ms,
            UNIX_TIMESTAMP(grace_ends_at) * 1000 AS grace_ms
       FROM subscriptions WHERE org_id = ?`,
    [orgId]
  );
  return s;
}
/** Billed users: every active user takes a seat, whatever their role. The company admin is one of them. */
const activeUsers = async (db) => (await db.query("SELECT COUNT(*) AS n FROM users WHERE status = 'active'"))[0][0].n;
const activeAdmins = async (db) => (await db.query("SELECT COUNT(*) AS n FROM users WHERE status = 'active' AND role = 'admin'"))[0][0].n;
const isSubscribed = (s) => s && ['authenticated', 'active'].includes(s.rz_status);

router.get('/billing', ...admin, async (req, res) => {
  const s = await loadSub(req.org.id);
  const [payments] = await platform.query(
    `SELECT id, invoice_number, amount_paise, description, UNIX_TIMESTAMP(paid_at) * 1000 AS paid_ms,
            UNIX_TIMESTAMP(period_start) * 1000 AS start_ms, UNIX_TIMESTAMP(period_end) * 1000 AS end_ms
       FROM payments WHERE org_id = ? ORDER BY paid_at DESC, id DESC LIMIT 24`,
    [req.org.id]
  );
  const [creditNotes] = await platform.query('SELECT id, note_number, amount_paise, UNIX_TIMESTAMP(refunded_at) * 1000 AS at_ms FROM credit_notes WHERE org_id = ? ORDER BY id DESC LIMIT 24', [req.org.id]);
  const users = await activeUsers(req.db);
  const admins = await activeAdmins(req.db);
  const pending = readPending(s);
  res.json({
    enabled: billingEnabled(),
    keyId: billingEnabled() ? config.RAZORPAY_KEY_ID : null,
    tiers: await listTiers(),
    addons: await listPaidAddons(),
    annualDiscountPercent: config.ANNUAL_DISCOUNT_PERCENT,
    minBilledUsers: config.MIN_BILLED_USERS,
    trialDays: config.TRIAL_DAYS,
    launchOffer: Boolean(config.RAZORPAY_LAUNCH_OFFER_ID),
    priceIncludesGst: config.PRICE_INCLUDES_GST,
    gstPercent: config.GST_PERCENT,
    tier: s.tier, planAddons: parseAddons(s.plan_addons), cycle: s.billing_cycle || 'monthly',
    periodChargePaise: s.unit_paise ?? null,   // what each billing period charges in total, GST included, when subscribed
    pendingChange: pending ? { tier: pending.tier, users: pending.users, addons: pending.addons ?? [], amountPaise: pending.amountPaise } : null,
    status: s.status,
    subscribed: isSubscribed(s),
    seats: s.seats,
    activeUsers: users,      // admins included: each one is a billed seat
    activeAdmins: admins,
    trialEndsAt: s.trial_ms ? Number(s.trial_ms) : null,
    currentPeriodEnd: s.period_ms ? Number(s.period_ms) : null,
    graceEndsAt: s.grace_ms ? Number(s.grace_ms) : null,
    cancelAtPeriodEnd: Boolean(s.cancel_at_period_end),
    creditNotes: creditNotes.map((n) => ({ id: n.id, number: n.note_number, amountPaise: n.amount_paise, refundedAt: Number(n.at_ms) })),
    payments: payments.map((p) => ({ id: p.id, invoiceNumber: p.invoice_number, amountPaise: p.amount_paise, description: p.description || null, paidAt: Number(p.paid_ms), periodStart: p.start_ms ? Number(p.start_ms) : null, periodEnd: p.end_ms ? Number(p.end_ms) : null })),
  });
});

/** Validates a plan request against the company. Returns { plan } or { status, error }. */
async function checkPlan(req, body) {
  const parsed = planSchema.safeParse(body);
  if (!parsed.success) return { status: 400, error: planError };
  const d = { ...parsed.data, addons: [...new Set(parsed.data.addons)].sort() };
  const size = sizeProblem(d);
  if (size) return { status: 400, error: size };
  const active = await activeUsers(req.db);
  if (d.users < active) return { status: 400, error: tooFew(active, d.users) };
  const unit = userPeriodChargePaise(d.tier, d.addons, d.cycle, await addonPrices());
  return { plan: { ...d, unitPaise: unit, amountPaise: unit * d.users } };
}

// Step 1 of paying: create the Razorpay subscription and hand the id to the browser's checkout.
router.post('/billing/subscribe', ...admin, async (req, res) => {
  if (!billingEnabled()) return notConfigured(res);
  const c = await checkPlan(req, req.body);
  if (c.error) return res.status(c.status).json({ error: c.error });
  const { tier, users, addons, cycle, unitPaise, amountPaise } = c.plan;

  const s = await loadSub(req.org.id);
  if (s.status === 'setup') return res.status(409).json({ error: 'Finish setting up your company first. Your free trial starts then, and you can subscribe any time.' });
  if (isSubscribed(s) && s.status !== 'expired' && s.status !== 'canceled') return res.status(409).json({ error: 'You already have a subscription. Use "Change plan" instead.' });

  let planId;
  try { planId = await razorpayPlanFor(unitPaise, cycle); } catch (e) { return res.status(e.status === 502 ? 502 : 400).json({ error: e.message }); }
  const payload = {
    plan_id: planId,
    total_count: cycle === 'annual' ? 10 : 120,
    quantity: users,
    customer_notify: true,
    notes: { org_id: String(req.org.id), org_slug: req.org.slug, tier, users: String(users), addons: addons.join(',') || 'none', cycle },
  };
  // Launch offer (a Razorpay offer, e.g. 20% off the first 3 months) applies to monthly plans only.
  if (cycle === 'monthly' && config.RAZORPAY_LAUNCH_OFFER_ID) payload.offer_id = config.RAZORPAY_LAUNCH_OFFER_ID;
  // If a free trial is still running, start billing when it ends instead of charging twice.
  if (s.status === 'trialing' && s.trial_ms && Number(s.trial_ms) - Date.now() > 3600_000) payload.start_at = Math.floor(Number(s.trial_ms) / 1000);

  let sub;
  try { sub = await razorpay.createSubscription(payload); } catch (e) { return res.status(e.status === 502 ? 502 : 400).json({ error: e.message }); }
  // The plan takes effect once the customer authorises payment (checkout verified, or the webhook says so).
  const pending = { tier, users, addons, cycle, amountPaise, planId, first: true };
  await platform.query('UPDATE subscriptions SET razorpay_subscription_id = ?, rz_status = ?, pending_change = ? WHERE org_id = ?', [sub.id, sub.status || 'created', JSON.stringify(pending), req.org.id]);
  res.json({ subscriptionId: sub.id, keyId: config.RAZORPAY_KEY_ID, plan: describePlan(c.plan), amountPaise, startsAt: payload.start_at ? payload.start_at * 1000 : null, name: req.org.name });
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

// Change plan, users or add-ons. More applies now; less applies at the end of the paid cycle.
// Switching between monthly and annual is not done here (Razorpay cannot change a subscription's billing period).
router.post('/billing/plan', ...admin, async (req, res) => {
  if (!billingEnabled()) return notConfigured(res);
  const s = await loadSub(req.org.id);
  if (!isSubscribed(s) || !s.tier) return res.status(409).json({ error: 'Subscribe first, then you can change your plan.' });
  if (s.tier === 'enterprise') return res.status(409).json({ error: 'Enterprise plans are changed by our team. Contact us.' });
  const c = await checkPlan(req, { ...req.body, cycle: s.billing_cycle });
  if (c.error) return res.status(c.status).json({ error: c.error });
  const { tier, users, addons, cycle, unitPaise, amountPaise } = c.plan;
  const current = parseAddons(s.plan_addons);
  if (tier === s.tier && users === s.seats && addons.join(',') === current.join(',') && amountPaise === s.unit_paise) return res.json({ ok: true, effective: 'now' });

  const rank = { starter: 0, growth: 1, enterprise: 2 };
  const losesSomething = rank[tier] < rank[s.tier] || users < s.seats || current.some((a) => !addons.includes(a));
  const when = !losesSomething || s.rz_status === 'authenticated' ? 'now' : 'cycle_end';
  let planId;
  try {
    planId = await razorpayPlanFor(unitPaise, cycle);
    await razorpay.updateSubscription(s.razorpay_subscription_id, { plan_id: planId, quantity: users, schedule_change_at: when });
  } catch (e) {
    const upi = /upi|emandate/i.test(e.message);
    return res.status(409).json({ error: upi ? 'Your payment method (UPI or eMandate) cannot change the plan automatically. Contact support and we will switch you over.' : e.message });
  }
  const next = { tier, users, addons, cycle, amountPaise, planId };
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

async function billTo(req) {
  const [rows] = await req.db.query("SELECT `key`, value FROM settings WHERE `key` IN ('company_name','gst_number','address')");
  const s = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return { name: s.company_name || req.org.name, gst: s.gst_number, address: s.address };
}

router.get('/billing/payments/:id/invoice', ...admin, async (req, res) => {
  const [[p]] = await platform.query('SELECT * FROM payments WHERE id = ? AND org_id = ?', [req.params.id, req.org.id]);
  if (!p) return res.sendStatus(404);
  res.type('html').send(renderInvoiceHtml({ payment: p, org: req.org, billTo: await billTo(req) }));
});

router.get('/billing/credit-notes/:id', ...admin, async (req, res) => {
  const [[note]] = await platform.query('SELECT * FROM credit_notes WHERE id = ? AND org_id = ?', [req.params.id, req.org.id]);
  if (!note) return res.sendStatus(404);
  const [[payment]] = await platform.query('SELECT invoice_number, paid_at, description FROM payments WHERE id = ?', [note.payment_id]);
  res.type('html').send(renderCreditNoteHtml({ note, payment, billTo: await billTo(req) }));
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
