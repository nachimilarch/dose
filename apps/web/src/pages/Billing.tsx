import { useCallback, useEffect, useState } from 'react';
import { api, tokenStore } from '../api';
import { errMsg, useToast } from '../components/ui';
import { useAuth } from '../auth';

type TierCode = 'starter' | 'growth';
type Tier = { code: TierCode; name: string; features: string[]; teamListPaise: number; extraRepListPaise: number; teamChargePaise: number; extraRepChargePaise: number };
type Cycle = 'monthly' | 'annual';
type Billing = {
  enabled: boolean; keyId: string | null; tiers: Tier[]; teamReps: number; annualMonthsCharged: number; launchOffer: boolean; priceIncludesGst: boolean; gstPercent: number;
  tier: TierCode | null; teams: number | null; extraReps: number; cycle: Cycle; periodChargePaise: number | null;
  pendingChange: { tier: TierCode; teams: number; extraReps: number; amountPaise: number } | null;
  status: 'setup' | 'trialing' | 'active' | 'past_due' | 'canceled' | 'expired'; subscribed: boolean; seats: number; activeUsers: number;
  trialEndsAt: number | null; currentPeriodEnd: number | null; graceEndsAt: number | null; cancelAtPeriodEnd: boolean;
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
  const [teams, setTeams] = useState(1);
  const [extra, setExtra] = useState(0);
  const [cycle, setCycle] = useState<Cycle>('monthly');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await api<Billing>('/billing'); setB(r);
      if (r.tier) { setTier(r.tier); setTeams(r.teams || 1); setExtra(r.extraReps || 0); setCycle(r.cycle); }
      else { // suggest enough teams for today's active users
        const per = r.teamReps + 1; setTeams((t) => Math.max(t, Math.ceil(r.activeUsers / per)));
      }
    } catch (e) { toast(errMsg(e), true); }
  }, [toast]);
  useEffect(() => { load(); }, [load]);
  if (!b) return null;

  const t = b.tiers.find((x) => x.code === tier) || b.tiers[0];
  const seats = teams * (b.teamReps + 1) + extra;
  const months = cycle === 'annual' ? b.annualMonthsCharged : 1;
  const listMonthly = teams * t.teamListPaise + extra * t.extraRepListPaise;
  const gstOn = (p: number) => (b.priceIncludesGst ? p : Math.round(p * (1 + b.gstPercent / 100)));
  const periodTotal = gstOn(listMonthly * months);
  const valid = Number.isInteger(teams) && teams >= 1 && Number.isInteger(extra) && extra >= 0 && seats >= b.activeUsers;
  const unchanged = b.subscribed && b.tier === tier && b.teams === teams && b.extraReps === extra;
  const gstWord = b.priceIncludesGst ? 'GST included' : `+ ${b.gstPercent}% GST`;
  const run = async (fn: () => Promise<void>) => { setBusy(true); try { await fn(); } catch (e) { toast(errMsg(e), true); } finally { setBusy(false); } };
  const planName = `${t.name}, ${teams} team${teams === 1 ? '' : 's'}${extra ? ` + ${extra} extra rep${extra === 1 ? '' : 's'}` : ''}, ${cycle === 'annual' ? 'yearly' : 'monthly'}`;

  const subscribe = () => run(async () => {
    const r = await api<{ subscriptionId: string; keyId: string; name: string }>('/billing/subscribe', { json: { tier, teams, extraReps: extra, cycle } });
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
    if (!confirm(`Change to ${planName} for ${inr(periodTotal)} per ${cycle === 'annual' ? 'year' : 'month'} (${gstWord})? A bigger plan applies straight away; a smaller one from your next billing date.`)) return;
    run(async () => {
      const r = await api<{ effective: string; plan: string }>('/billing/plan', { json: { tier, teams, extraReps: extra } });
      toast(r.effective === 'next billing date' ? `${r.plan} from your next billing date` : `Now on ${r.plan}`);
      await Promise.all([load(), reload()]);
    });
  };

  const cancel = () => {
    if (!confirm('Cancel your subscription? You keep access until the end of the period you have paid for, and your data stays safe.')) return;
    run(async () => { const r = await api<{ message: string }>('/billing/cancel', { json: {} }); toast(r.message); await load(); });
  };

  async function openInvoice(id: number) {
    const w = window.open('', '_blank');
    try {
      const res = await fetch(`/api/billing/payments/${id}/invoice`, { headers: { Authorization: `Bearer ${tokenStore.get()}` } });
      if (!res.ok) throw new Error('Could not open the invoice');
      const url = URL.createObjectURL(new Blob([await res.text()], { type: 'text/html' }));
      if (w) w.location.href = url;
    } catch (e) { w?.close(); toast(errMsg(e), true); }
  }

  let statusLine = '';
  if (b.status === 'setup') statusLine = 'Finish setting up your company to start the 30-day free trial. You can subscribe any time after that.';
  else if (b.status === 'trialing') statusLine = b.subscribed ? `Subscribed. Billing starts when your free trial ends on ${date(b.trialEndsAt)}.` : `Free trial: ${daysLeft(b.trialEndsAt)} day${daysLeft(b.trialEndsAt) === 1 ? '' : 's'} left (ends ${date(b.trialEndsAt)}).`;
  else if (b.status === 'active') statusLine = b.cancelAtPeriodEnd ? `Cancelled. You have access until ${date(b.currentPeriodEnd)}.` : `Active. Next renewal ${date(b.currentPeriodEnd)}.`;
  else if (b.status === 'past_due') statusLine = `Your last payment failed. Update your payment method; access continues until ${date(b.graceEndsAt)}.`;
  else if (b.status === 'canceled') statusLine = `Cancelled. Access until ${date(b.currentPeriodEnd)}.`;
  else statusLine = 'Your subscription has ended. Your data is safe and read-only. Subscribe to continue.';
  const bad = b.status === 'past_due' || b.status === 'expired';

  return (
    <>
      <div className="page-head"><div><h1>Billing</h1><p className="muted">Priced per team: one manager and up to {b.teamReps} reps. {b.priceIncludesGst ? 'GST included.' : `Plus ${b.gstPercent}% GST.`}</p></div></div>
      {!b.enabled && <div className="banner warn">Online payments are not switched on for this installation yet.</div>}
      <div className={`banner${bad ? ' warn' : ''}`} role="status">{statusLine}</div>
      {b.pendingChange && <div className="banner" role="status">From your next billing date: {b.tiers.find((x) => x.code === b.pendingChange!.tier)?.name}, {b.pendingChange.teams} team{b.pendingChange.teams === 1 ? '' : 's'}{b.pendingChange.extraReps ? ` + ${b.pendingChange.extraReps} extra reps` : ''}, {inr(b.pendingChange.amountPaise)} per period.</div>}

      <section className="panel pad plan-box" aria-label="Choose a plan">
        <h2 style={{ marginBottom: 4 }}>{b.subscribed ? 'Your plan' : 'Choose a plan'}</h2>
        <p className="muted" style={{ marginBottom: 14, fontSize: 13 }}>Per team per month, {gstWord}. Annual billing charges {b.annualMonthsCharged} months for 12.</p>
        <div className="tier-pick" role="radiogroup" aria-label="Plan">
          {b.tiers.map((x) => (
            <button type="button" key={x.code} role="radio" aria-checked={tier === x.code} className={`tier-opt${tier === x.code ? ' on' : ''}`} onClick={() => setTier(x.code)}>
              <span className="tier-name">{x.name}{x.code === 'growth' && <span className="tag approved">Payslips included</span>}</span>
              <span className="num tier-price">{inr(x.teamListPaise)}<small className="muted"> per team / month</small></span>
              <span className="muted tier-feat">{x.features.join(' · ')}</span>
              <span className="muted tier-extra">Extra reps beyond {b.teamReps} per team: {inr(x.extraRepListPaise)} each</span>
            </button>
          ))}
        </div>

        <div className="plan-config">
          <label className="field" style={{ margin: 0 }}>
            <span className="lbl">Teams</span>
            <input className="input num" style={{ width: 110 }} type="number" min={1} max={60} value={teams} onChange={(e) => setTeams(Math.floor(Number(e.target.value)))} />
          </label>
          <label className="field" style={{ margin: 0 }}>
            <span className="lbl">Extra reps</span>
            <input className="input num" style={{ width: 110 }} type="number" min={0} max={500} value={extra} onChange={(e) => setExtra(Math.floor(Number(e.target.value)))} />
          </label>
          <div className="field" style={{ margin: 0 }}>
            <span className="lbl">Billing</span>
            <div className="seg" role="radiogroup" aria-label="Billing period">
              {(['monthly', 'annual'] as const).map((c) => (
                <button type="button" key={c} role="radio" aria-checked={cycle === c} className={cycle === c ? 'on' : ''} disabled={b.subscribed && c !== b.cycle} onClick={() => setCycle(c)}>{c === 'monthly' ? 'Monthly' : 'Annual (2 months free)'}</button>
              ))}
            </div>
          </div>
          <div className="plan-sum">
            <div className="num" style={{ font: '650 26px var(--font-head)' }}>{valid ? inr(periodTotal) : '–'}<span className="muted" style={{ font: '400 14px var(--font-body)' }}> per {cycle === 'annual' ? 'year' : 'month'}, {b.priceIncludesGst ? 'GST included' : 'with GST'}</span></div>
            <div className="muted" style={{ fontSize: 13 }}>{teams} × {inr(t.teamListPaise)}{extra ? ` + ${extra} × ${inr(t.extraRepListPaise)}` : ''}{cycle === 'annual' ? ` × ${b.annualMonthsCharged} months` : ''}{b.priceIncludesGst ? '' : ` + GST`}. Up to {seats} users; you have {b.activeUsers} active.</div>
          </div>
        </div>
        {!valid && <p className="error-text" style={{ marginTop: 12 }}>This allows {seats} users and you have {b.activeUsers} active. Add a team or extra reps.</p>}
        {b.launchOffer && !b.subscribed && cycle === 'monthly' && <p className="muted" style={{ marginTop: 12, fontSize: 13 }}>Launch offer: 20% off your first 3 months is applied at checkout.</p>}
        <div style={{ display: 'flex', gap: 8, marginTop: 16, flexWrap: 'wrap' }}>
          {b.subscribed
            ? <><button className="btn primary" disabled={busy || !valid || unchanged || !b.enabled} onClick={changePlan}>Change plan</button>
                {!b.cancelAtPeriodEnd && <button className="btn danger" disabled={busy} onClick={cancel}>Cancel subscription</button>}</>
            : <button className="btn primary" disabled={busy || !valid || !b.enabled || b.status === 'setup'} onClick={subscribe}>{busy ? 'Opening payment…' : 'Subscribe'}</button>}
        </div>
        {b.subscribed && <p className="muted" style={{ marginTop: 12, fontSize: 13 }}>A bigger plan applies straight away. A smaller plan applies from your next billing date. To switch between monthly and annual billing, contact us.</p>}
      </section>

      <section className="panel" style={{ marginTop: 18 }}>
        <div className="pad" style={{ paddingBottom: 8 }}><h2>Payments and invoices</h2></div>
        {b.payments.length === 0 ? <div className="empty"><p className="muted">No payments yet. Invoices appear here after each charge.</p></div> : (
          <div className="table-wrap"><table className="grid">
            <thead><tr><th>Invoice</th><th>Date</th><th>Period</th><th>Plan</th><th className="r">Amount</th><th /></tr></thead>
            <tbody>{b.payments.map((p) => (
              <tr key={p.id}><td className="num">{p.invoiceNumber}</td><td>{date(p.paidAt)}</td><td>{date(p.periodStart)} to {date(p.periodEnd)}</td><td>{p.description ?? 'DOSE subscription'}</td><td className="r num">{inr(p.amountPaise)}</td>
                <td className="r"><button className="btn quiet" onClick={() => openInvoice(p.id)}>View invoice</button></td></tr>))}</tbody>
          </table></div>
        )}
      </section>
    </>
  );
}
