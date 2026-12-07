import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { Field, Modal, errMsg, useToast } from '../components/ui';
import { Empty, inr, isoDay, prettyDate } from './fieldKit';
import type { Party } from './Parties';

type Collection = { id: number; pay_date: string; amount: number; mode: string; reference: string | null; status: 'Pending' | 'Approved' | 'Rejected'; invoice_no: string; party: string; recorded_by: string | null };
type Open = { id: number; invoice_no: string; invoice_date: string; balance: number };
type Cust = { partyId: number; name: string; phone: string | null; outstanding: number; current: number; d1_30: number; d31_60: number; d61_90: number; d90_plus: number; invoices: number; oldestDue: string | null; creditNotes: number };
type Outstanding = { asOf: string; totals: Record<'outstanding' | 'current' | 'd1_30' | 'd31_60' | 'd61_90' | 'd90_plus', number>; customers: Cust[] };
type Ledger = { party: { name: string }; entries: { date: string; ref: string; kind: string; debit: number; credit: number; balance: number }[]; balance: number };
const MODES = ['Cash', 'Cheque', 'UPI', 'Bank Transfer', 'Other'];

function Record({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [parties, setParties] = useState<Party[]>([]); const [open, setOpen] = useState<Open[]>([]);
  const [partyId, setPartyId] = useState(''); const [invoiceId, setInvoiceId] = useState('');
  const [f, setF] = useState({ amount: '', mode: 'Cash', reference: '', date: isoDay(new Date()) });
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => { api<Party[]>('/parties?type=customer').then(setParties); }, []);
  useEffect(() => { setOpen([]); setInvoiceId(''); if (partyId) api<Open[]>(`/collections/open-invoices?partyId=${partyId}`).then(setOpen).catch((e) => setError(errMsg(e))); }, [partyId]);
  const bal = open.find((o) => String(o.id) === invoiceId)?.balance;
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try { const r = await api<{ status: string }>('/collections', { json: { invoiceId: Number(invoiceId), amount: Number(f.amount), mode: f.mode, reference: f.reference || undefined, date: f.date } }); toast(r.status === 'Approved' ? 'Payment recorded' : 'Payment sent for approval'); onDone(); }
    catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  }
  return (
    <Modal title="Record a payment" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" form="col-form" disabled={busy || !invoiceId}>Save payment</button></>}>
      <form id="col-form" onSubmit={submit}>
        <Field label="Customer"><select className="input" value={partyId} onChange={(e) => setPartyId(e.target.value)} required><option value="">Choose a customer</option>{parties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
        <Field label="Invoice" hint={partyId && !open.length ? 'This customer has nothing outstanding.' : bal != null ? `Open balance ${inr(bal)}` : undefined}>
          <select className="input" value={invoiceId} onChange={(e) => { setInvoiceId(e.target.value); const o = open.find((x) => String(x.id) === e.target.value); if (o) setF((s) => ({ ...s, amount: String(o.balance) })); }} required disabled={!open.length}><option value="">Choose an invoice</option>{open.map((o) => <option key={o.id} value={o.id}>{o.invoice_no} · {inr(o.balance)} open</option>)}</select></Field>
        <div className="row"><Field label="Amount (₹)"><input className="input" type="number" min="0.01" step="0.01" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} required /></Field>
          <Field label="Mode"><select className="input" value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })}>{MODES.map((m) => <option key={m}>{m}</option>)}</select></Field></div>
        <div className="row"><Field label="Reference" hint="Cheque or UPI number"><input className="input" value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} maxLength={60} /></Field>
          <Field label="Date"><input className="input" type="date" value={f.date} max={isoDay(new Date())} onChange={(e) => setF({ ...f, date: e.target.value })} required /></Field></div>
        {error && <p className="error-text" role="alert">{error}</p>}
      </form>
    </Modal>
  );
}

function LedgerView({ id, onClose }: { id: number; onClose: () => void }) {
  const [l, setL] = useState<Ledger | null>(null); const [error, setError] = useState('');
  useEffect(() => { api<Ledger>(`/parties/${id}/ledger`).then(setL).catch((e) => setError(errMsg(e))); }, [id]);
  return (
    <Modal title={l ? `Statement: ${l.party.name}` : 'Statement'} onClose={onClose} footer={<button className="btn" onClick={onClose}>Close</button>}>
      {error && <p className="error-text" role="alert">{error}</p>}
      {l && <div className="table-wrap"><table className="grid"><thead><tr><th>Date</th><th>Ref</th><th>Entry</th><th className="r">Debit</th><th className="r">Credit</th><th className="r">Balance</th></tr></thead>
        <tbody>{l.entries.map((e, i) => <tr key={i}><td className="nowrap">{String(e.date).slice(0, 10)}</td><td>{e.ref}</td><td>{e.kind}</td><td className="num r">{e.debit ? inr(e.debit) : ''}</td><td className="num r">{e.credit ? inr(e.credit) : ''}</td><td className="num r">{inr(e.balance)}</td></tr>)}
          <tr><td colSpan={5}><strong>Closing balance</strong></td><td className="num r"><strong>{inr(l.balance)}</strong></td></tr></tbody></table></div>}
    </Modal>
  );
}

export function Collections() {
  const { me } = useAuth();
  const toast = useToast();
  const admin = me?.user.role === 'admin', manager = me?.user.role !== 'L1';
  const [tab, setTab] = useState<'payments' | 'outstanding'>(manager ? 'outstanding' : 'payments');
  const [status, setStatus] = useState<'' | 'Pending' | 'Approved' | 'Rejected'>('');
  const [rows, setRows] = useState<Collection[] | null>(null); const [out, setOut] = useState<Outstanding | null>(null);
  const [adding, setAdding] = useState(false); const [ledger, setLedger] = useState<number | null>(null);
  const load = useCallback(() => {
    if (tab === 'payments') api<Collection[]>(`/collections${status ? `?status=${status}` : ''}`).then(setRows).catch((e) => toast(errMsg(e), true));
    else api<Outstanding>('/outstanding').then(setOut).catch((e) => toast(errMsg(e), true));
  }, [tab, status, toast]);
  useEffect(() => { load(); }, [load]);
  async function decide(id: number, s: 'Approved' | 'Rejected') {
    try { await api(`/collections/${id}/decision`, { json: { status: s } }); toast(s); load(); } catch (e) { toast(errMsg(e), true); }
  }
  return (
    <>
      <div className="page-head"><div><h1>Payments</h1><p className="muted">Money collected from customers, and what is still due.</p></div><button className="btn primary" onClick={() => setAdding(true)}>Record payment</button></div>
      <section className="panel">
        <div className="toolbar">
          <div className="seg" role="tablist" aria-label="Payments"><button role="tab" aria-selected={tab === 'outstanding'} className={tab === 'outstanding' ? 'on' : ''} onClick={() => setTab('outstanding')}>Outstanding</button><button role="tab" aria-selected={tab === 'payments'} className={tab === 'payments' ? 'on' : ''} onClick={() => setTab('payments')}>Payments</button></div>
          {tab === 'payments' && <select className="input" value={status} onChange={(e) => setStatus(e.target.value as typeof status)} aria-label="Status"><option value="">All statuses</option><option>Pending</option><option>Approved</option><option>Rejected</option></select>}
        </div>
        {tab === 'payments' ? (rows && !rows.length ? <Empty title="No payments" text="Payments you record will be listed here." /> : (
          <div className="table-wrap"><table className="grid"><thead><tr><th>Date</th><th>Customer</th><th>Invoice</th><th>Mode</th><th>Recorded by</th><th className="r">Amount</th><th>Status</th><th /></tr></thead>
            <tbody>{(rows ?? []).map((c) => <tr key={c.id}><td className="nowrap">{prettyDate(c.pay_date.slice(0, 10))}</td><td>{c.party}</td><td>{c.invoice_no}</td><td>{c.mode}{c.reference ? ` · ${c.reference}` : ''}</td><td>{c.recorded_by ?? '–'}</td><td className="num r">{inr(c.amount)}</td><td><span className={`tag ${c.status.toLowerCase()}`}>{c.status}</span></td>
              <td className="r nowrap">{admin && c.status === 'Pending' && <><button className="btn quiet" onClick={() => decide(c.id, 'Approved')}>Approve</button><button className="btn quiet danger" onClick={() => decide(c.id, 'Rejected')}>Reject</button></>}</td></tr>)}</tbody></table></div>))
          : out && (
            <>
              <div className="stats pad">{([['outstanding', 'Total due'], ['current', 'Not yet due'], ['d1_30', '1–30 days late'], ['d31_60', '31–60'], ['d61_90', '61–90'], ['d90_plus', 'Over 90']] as const).map(([k, l]) => <div className={`stat${k === 'd90_plus' && out.totals[k] > 0 ? ' warn' : ''}`} key={k}><strong className="num">{inr(out.totals[k])}</strong><span className="muted">{l}</span></div>)}</div>
              {!out.customers.length ? <Empty title="Nothing outstanding" text="Every invoice has been paid." /> : (
                <div className="table-wrap"><table className="grid"><thead><tr><th>Customer</th><th className="r">Due</th><th className="r">Not yet due</th><th className="r">1–30</th><th className="r">31–60</th><th className="r">61–90</th><th className="r">90+</th><th /></tr></thead>
                  <tbody>{out.customers.map((c) => <tr key={c.partyId}><td><strong>{c.name}</strong><br /><span className="muted">{c.invoices} invoice{c.invoices === 1 ? '' : 's'}{c.oldestDue ? ` · oldest due ${prettyDate(c.oldestDue)}` : ''}{c.phone ? ` · ${c.phone}` : ''}</span></td>
                    <td className="num r"><strong>{inr(c.outstanding)}</strong></td><td className="num r">{inr(c.current)}</td><td className="num r">{inr(c.d1_30)}</td><td className="num r">{inr(c.d31_60)}</td><td className="num r">{inr(c.d61_90)}</td><td className="num r">{inr(c.d90_plus)}</td>
                    <td className="r">{manager && <button className="btn quiet" onClick={() => setLedger(c.partyId)}>Statement</button>}</td></tr>)}</tbody></table></div>)}
            </>)}
      </section>
      {adding && <Record onClose={() => setAdding(false)} onDone={() => { setAdding(false); load(); }} />}
      {ledger && <LedgerView id={ledger} onClose={() => setLedger(null)} />}
    </>
  );
}
