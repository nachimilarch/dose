import { useCallback, useEffect, useState } from 'react';
import { api, tokenStore } from '../api';
import { errMsg, useToast } from '../components/ui';
import { useAuth } from '../auth';
import { Link } from 'react-router-dom';

type TierCode = 'starter' | 'growth' | 'enterprise';
type AddonCode = 'billing' | 'payslips';
type Tier = { code: TierCode; name: string; features: string[]; planned: string[]; includes: string[]; selfServe: boolean; cycles: Cycle[]; annualDiscount: boolean; minUsers: number; maxUsers: number | null; userListPaise: number; userChargePaise: number; annualUserListPaise: number };
type PaidAddon = { code: AddonCode; name: string; description: string; userListPaise: number; userChargePaise: number };
type Cycle = 'monthly' | 'annual';
type Billing = {
  enabled: boolean; keyId: string | null; tiers: Tier[]; addons: PaidAddon[]; annualDiscountPercent: number; minBilledUsers: number; trialDays: number;
  launchOffer: boolean; priceIncludesGst: boolean; gstPercent: number;
  tier: TierCode | null; planAddons: AddonCode[]; cycle: Cycle; periodChargePaise: number | null;
  pendingChange: { tier: TierCode; users: number; addons: AddonCode[]; amountPaise: number } | null;
  status: 'setup' | 'trialing' | 'active' | 'past_due' | 'canceled' | 'expired'; subscribed: boolean; seats: number; activeUsers: number; activeAdmins: number;
  trialEndsAt: number | null; currentPeriodEnd: number | null; graceEndsAt: number | null; cancelAtPeriodEnd: boolean;
  creditNotes?: { id: number; number: string; amountPaise: number; refundedAt: number }[];
  payments: { id: number; invoiceNumber: string; amountPaise: number; description: string | null; paidAt: number; periodStart: number | null; periodEnd: number | null }[];
};

declare global { interface Window { Razorpay?: new (o: Record<string, unknown>) => { open: () => void; on: (e: string, cb: (r: any) => void) => void } } }

const inr = (paise: number) => '₹' + (paise / 100).toLocaleString('en-IN', { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 });
const date = (ms: number | null) => (ms ? new Date(ms).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '–');
const daysLeft = (ms: number | null) => (ms ? Math.max(0, Math.ceil((ms - Date.now()) / 86400000)) : 0);

function loadCheckout(): Promise<void> {
  if (window.Razorpay) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://checkout.razorpay.com/v1/checkout.js';
    const fail = () => reject(new Error('Could not load the payment window. Check your connection and try again.'));
    const timer = setTimeout(fail, 15000);
    s.onload = () => { clearTimeout(timer); resolve(); };
    s.onerror = () => { clearTimeout(timer); fail(); };
    document.body.appendChild(s);
  });
}

export function BillingPage() {
  const toast = useToast();
  const { reload } = useAuth();
  const [b, setB] = useState<Billing | null>(null);
  const [tier, setTier] = useState<TierCode>('growth');
  const [users, setUsers] = useState(5);
  const [addons, setAddons] = useState<AddonCode[]>([]);
  const [cycle, setCycle] = useState<Cycle>('monthly');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await api<Billing>('/billing'); setB(r);
      if (r.tier) { setTier(r.tier); setUsers(r.seats); setAddons(r.planAddons); setCycle(r.cycle); }
      else { // suggest a plan that fits today's active users
        setTier('growth'); setUsers(Math.max(r.activeUsers, r.tiers.find((x) => x.code === 'growth')?.minUsers ?? r.minBilledUsers));
      }
    } catch (e) { toast(errMsg(e), true); }
  }, [toast]);
  useEffect(() => { load(); }, [load]);
  if (!b) return null;

  const t = b.tiers.find((x) => x.code === tier) || b.tiers[0];
  const extras = b.addons.filter((a) => addons.includes(a.code) && !t.includes.includes(a.code));
  const gstOn = (p: number) => (b.priceIncludesGst ? p : Math.round(p * (1 + b.gstPercent / 100)));
  const monthlyUser = t.userListPaise + extras.reduce((sum, a) => sum + a.userListPaise, 0);
  const periodUser = cycle !== 'annual' ? monthlyUser : t.annualDiscount ? Math.round((monthlyUser * 12 * (100 - b.annualDiscountPercent)) / 100 / 100) * 100 : monthlyUser * 12;
  const periodTotal = gstOn(periodUser) * users;
  const sizeError = !Number.isInteger(users) ? 'Enter a whole number of users.'
    : users < t.minUsers ? `${t.name} is billed for at least ${t.minUsers} users.`
    : t.maxUsers && users > t.maxUsers ? `${t.name} is for up to ${t.maxUsers} users. Choose Growth for more.`
    : users < b.activeUsers ? `You have ${b.activeUsers} active users, admins included. Choose at least ${b.activeUsers}, or deactivate some users first.` : null;
  const enterprise = b.tier === 'enterprise';
  const unchanged = b.subscribed && b.tier === tier && b.seats === users && [...b.planAddons].sort().join() === [...addons].sort().join();
  const gstWord = b.priceIncludesGst ? 'GST included' : `+ ${b.gstPercent}% GST`;
  const run = async (fn: () => Promise<void>) => { setBusy(true); try { await fn(); } catch (e) { toast(errMsg(e), true); } finally { setBusy(false); } };
  const planName = `${t.name}, ${users} users${extras.length ? ` + ${extras.map((a) => a.name).join(' + ')}` : ''}, ${cycle === 'annual' ? 'yearly' : 'monthly'}`;
  const toggleAddon = (code: AddonCode) => setAddons((a) => (a.includes(code) ? a.filter((x) => x !== code) : [...a, code]));
  const pickTier = (x: Tier) => { if (!x.selfServe) return; setTier(x.code); setUsers((u) => Math.min(Math.max(u, x.minUsers, b.activeUsers), x.maxUsers ?? Infinity)); };

  const subscribe = () => run(async () => {
    const r = await api<{ subscriptionId: string; keyId: string; name: string }>('/billing/subscribe', { json: { tier, users, addons, cycle } });
    await loadCheckout();
    const rzp = new window.Razorpay!({
      key: r.keyId, subscription_id: r.subscriptionId, name: 'DOSE', description: planName,
      theme: { color: getComputedStyle(document.documentElement).getPropertyValue('--brand').trim() || '#5B52A3' },
      handler: async (resp: { razorpay_payment_id: string; razorpay_subscription_id: string; razorpay_signature: string }) => {
        try { await api('/billing/verify', { json: resp }); toast('Payment received. Activating your subscription…'); } catch (e) { toast(errMsg(e), true); }
        setTimeout(load, 2500); load(); reload();
      },
      modal: { ondismiss: () => load() },
    });
    rzp.on('payment.failed', (f: any) => toast(f?.error?.description || 'The payment did not go through. You have not been charged.', true));
    rzp.open();
  });

  const changePlan = () => {
    if (!confirm(`Change to ${planName} for ${inr(periodTotal)} per ${cycle === 'annual' ? 'year' : 'month'} (${gstWord})? More users, a bigger plan or a new add-on apply straight away; anything smaller from your next billing date.`)) return;
    run(async () => {
      const r = await api<{ effective: string; plan: string }>('/billing/plan', { json: { tier, users, addons } });
      toast(r.effective === 'next billing date' ? `${r.plan} from your next billing date` : `Now on ${r.plan}`);
      await Promise.all([load(), reload()]);
    });
  };

  const cancel = () => {
    if (!confirm('Cancel your subscription? You keep access until the end of the period you have paid for, and your data stays safe.')) return;
    run(async () => { const r = await api<{ message: string }>('/billing/cancel', { json: {} }); toast(r.message); await load(); });
  };

  async function openDoc(path: string) {
    const w = window.open('', '_blank');
    try {
      const res = await fetch(`/api/billing/${path}`, { headers: { Authorization: `Bearer ${tokenStore.get()}` } });
      if (!res.ok) throw new Error('Could not open the document');
      const url = URL.createObjectURL(new Blob([await res.text()], { type: 'text/html' }));
      if (w) w.location.href = url;
    } catch (e) { w?.close(); toast(errMsg(e), true); }
  }

  let statusLine = '';
  if (b.status === 'setup') statusLine = `Finish setting up your company to start the ${b.trialDays}-day free trial. You can subscribe any time after that.`;
  else if (b.status === 'trialing') statusLine = b.subscribed ? `Subscribed. Billing starts when your free trial ends on ${date(b.trialEndsAt)}.` : `Free trial: ${daysLeft(b.trialEndsAt)} day${daysLeft(b.trialEndsAt) === 1 ? '' : 's'} left (ends ${date(b.trialEndsAt)}).`;
  else if (b.status === 'active') statusLine = b.cancelAtPeriodEnd ? `Cancelled. You have access until ${date(b.currentPeriodEnd)}.` : `Active. Next renewal ${date(b.currentPeriodEnd)}.`;
  else if (b.status === 'past_due') statusLine = `Your last payment failed. Update your payment method; access continues until ${date(b.graceEndsAt)}.`;
  else if (b.status === 'canceled') statusLine = `Cancelled. Access until ${date(b.currentPeriodEnd)}.`;
  else statusLine = 'Your subscription has ended. Your data is safe and read-only. Subscribe to continue.';
  const bad = b.status === 'past_due' || b.status === 'expired';

  const pending = b.pendingChange;
  return (
    <>
      <div className="page-head"><div><h1>Billing</h1><p className="muted">Priced per user per month, {b.priceIncludesGst ? 'GST included' : `plus ${b.gstPercent}% GST`}.{b.minBilledUsers > 1 ? ` At least ${b.minBilledUsers} users are billed.` : ''}</p></div></div>
      {!b.enabled && <div className="banner warn">Online payments are not switched on for this installation yet.</div>}
      <div className={`banner${bad ? ' warn' : ''}`} role="status">{statusLine}</div>
      {pending && <div className="banner" role="status">From your next billing date: {b.tiers.find((x) => x.code === pending.tier)?.name}, {pending.users} users{pending.addons.length ? ` + ${pending.addons.map((c) => b.addons.find((a) => a.code === c)?.name ?? c).join(' + ')}` : ''}, {inr(pending.amountPaise)} per period.</div>}

      <section className="panel pad plan-box" aria-label="Choose a plan">
        <h2 style={{ marginBottom: 4 }}>{b.subscribed ? 'Your plan' : 'Choose a plan'}</h2>
        <p className="muted" style={{ marginBottom: 14, fontSize: 13 }}>Per user per month, {gstWord}. Annual billing is {b.annualDiscountPercent}% off.</p>
        <div className="tier-pick" role="radiogroup" aria-label="Plan">
          {b.tiers.map((x) => (
            <button type="button" key={x.code} role="radio" aria-checked={tier === x.code} aria-disabled={!x.selfServe} className={`tier-opt${tier === x.code ? ' on' : ''}`} onClick={() => pickTier(x)}>
              <span className="tier-name">{x.name}{x.code === 'growth' && <span className="tag approved">Most popular</span>}</span>
              <span className="num tier-price">{inr(x.userListPaise)}<small className="muted"> per user / month</small></span>
              <span className="muted tier-extra">{x.maxUsers ? `${x.minUsers} to ${x.maxUsers} users` : `${x.minUsers}+ users`}{x.cycles.length === 1 && x.cycles[0] === 'annual' ? ', annual contract' : ''}</span>
              <span className="muted tier-feat">{x.features.join(' · ')}</span>
              {x.planned.length > 0 && <span className="muted tier-extra">Coming soon: {x.planned.join(', ')}</span>}
              {!x.selfServe && !enterprise && <span className="tier-extra">Set up by our team: contact us.</span>}
            </button>
          ))}
        </div>
        {!enterprise && <p className="muted" style={{ marginTop: 10, fontSize: 13 }}>50 or more users? <Link to="/contact">Contact us</Link> about Enterprise: {inr(b.tiers.find((x) => x.code === 'enterprise')?.userListPaise ?? 0)} per user per month on an annual contract, with Billing, Payslips and priority support included.</p>}

        {enterprise ? <p className="muted" style={{ marginTop: 14 }}>You are on Enterprise ({b.seats} users, Billing and Payslips included). Our team makes changes to Enterprise plans: contact us.</p> : <>
        <div className="plan-config">
          <label className="field" style={{ margin: 0 }}>
            <span className="lbl">Users</span>
            <input className="input num" style={{ width: 110 }} type="number" min={t.minUsers} max={t.maxUsers ?? 500} value={users} onChange={(e) => setUsers(Math.floor(Number(e.target.value)))} />
          </label>
          <div className="field" style={{ margin: 0 }}>
            <span className="lbl">Billing</span>
            <div className="seg" role="radiogroup" aria-label="Billing period">
              {(['monthly', 'annual'] as const).map((c) => (
                <button type="button" key={c} role="radio" aria-checked={cycle === c} className={cycle === c ? 'on' : ''} disabled={b.subscribed && c !== b.cycle} onClick={() => setCycle(c)}>{c === 'monthly' ? 'Monthly' : `Annual (save ${b.annualDiscountPercent}%)`}</button>
              ))}
            </div>
          </div>
          <div className="field" style={{ margin: 0 }}>
            <span className="lbl">Add-ons, per user per month</span>
            {b.addons.map((a) => (
              <label key={a.code} className="check" style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 14 }} title={a.description}>
                <input type="checkbox" checked={addons.includes(a.code)} onChange={() => toggleAddon(a.code)} /> {a.name} · {inr(a.userListPaise)}
              </label>
            ))}
          </div>
          <div className="plan-sum">
            <div className="num" style={{ font: '650 26px var(--font-head)' }}>{sizeError ? '–' : inr(periodTotal)}<span className="muted" style={{ font: '400 14px var(--font-body)' }}> per {cycle === 'annual' ? 'year' : 'month'}, {b.priceIncludesGst ? 'GST included' : 'with GST'}</span></div>
            <div className="muted" style={{ fontSize: 13 }}>{users} users × {inr(periodUser)}{cycle === 'annual' ? ' per year' : ''} ({inr(t.userListPaise)}{extras.map((a) => ` + ${inr(a.userListPaise)} ${a.name}`).join('')}{cycle === 'annual' ? ` × 12, less ${b.annualDiscountPercent}%` : ''}){b.priceIncludesGst ? '' : ' + GST'}. You have {b.activeUsers} active, including {b.activeAdmins} admin{b.activeAdmins === 1 ? '' : 's'}: every active user is a seat.</div>
          </div>
        </div>
        {sizeError && <p className="error-text" style={{ marginTop: 12 }}>{sizeError}</p>}
        {b.launchOffer && !b.subscribed && cycle === 'monthly' && <p className="muted" style={{ marginTop: 12, fontSize: 13 }}>Launch offer: a discount on your first months is applied at checkout.</p>}
        <div style={{ display: 'flex', gap: 8, marginTop: 16, flexWrap: 'wrap' }}>
          {b.subscribed
            ? <><button className="btn primary" disabled={busy || !!sizeError || unchanged || !b.enabled} onClick={changePlan}>Change plan</button>
                {!b.cancelAtPeriodEnd && <button className="btn danger" disabled={busy} onClick={cancel}>Cancel subscription</button>}</>
            : <button className="btn primary" disabled={busy || !!sizeError || !b.enabled || b.status === 'setup' || !t.selfServe} onClick={subscribe}>{busy ? 'Opening payment…' : 'Subscribe'}</button>}
        </div>
        {b.subscribed && <p className="muted" style={{ marginTop: 12, fontSize: 13 }}>More users, a bigger plan or a new add-on apply straight away. Fewer users, a smaller plan or removing an add-on apply from your next billing date. To switch between monthly and annual billing, contact us.</p>}
        </>}
      </section>

      <section className="panel" style={{ marginTop: 18 }}>
        <div className="pad" style={{ paddingBottom: 8 }}><h2>Payments and invoices</h2></div>
        {b.payments.length === 0 ? <div className="empty"><p className="muted">No payments yet. Invoices appear here after each charge.</p></div> : (
          <div className="table-wrap"><table className="grid">
            <thead><tr><th>Invoice</th><th>Date</th><th>Period</th><th>Plan</th><th className="r">Amount</th><th /></tr></thead>
            <tbody>{b.payments.map((p) => (
              <tr key={p.id}><td className="num">{p.invoiceNumber}</td><td>{date(p.paidAt)}</td><td>{date(p.periodStart)} to {date(p.periodEnd)}</td><td>{p.description ?? 'DOSE subscription'}</td><td className="r num">{inr(p.amountPaise)}</td>
                <td className="r"><button className="btn quiet" onClick={() => openDoc(`payments/${p.id}/invoice`)}>View invoice</button></td></tr>))}</tbody>
          </table></div>
        )}
        {!!b.creditNotes?.length && <>
          <div className="pad" style={{ paddingBottom: 8 }}><h3>Refunds</h3></div>
          <div className="table-wrap"><table className="grid"><thead><tr><th>Credit note</th><th>Date</th><th className="r">Amount</th><th /></tr></thead>
            <tbody>{b.creditNotes.map((c) => <tr key={c.id}><td className="num">{c.number}</td><td>{date(c.refundedAt)}</td><td className="r num">{inr(c.amountPaise)}</td><td className="r"><button className="btn quiet" onClick={() => openDoc(`credit-notes/${c.id}`)}>View credit note</button></td></tr>)}</tbody></table></div>
        </>}
      </section>
    </>
  );
}
