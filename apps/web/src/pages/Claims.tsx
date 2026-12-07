import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, tokenStore } from '../api';
import { useAuth } from '../auth';
import { Field, Modal, errMsg, useToast } from '../components/ui';
import { Empty, daysAgo, inr, isoDay, prettyDate } from './fieldKit';

type Status = 'Pending' | 'Approved' | 'Rejected';
type Expense = { id: number; user_id: number; user_name: string; expense_date: string; category: string; amount: string; description: string | null; status: Status; has_bill?: boolean; needs_bill?: boolean; auto_kind?: 'DA' | 'TA' | null; km?: string | null };
type Grade = { role: 'L1' | 'L2' | 'L3'; daHq: number; daExstation: number; taPerKm: number; lodgingLimit: number | null; foodLimit: number | null; dailyLimit: number | null; billRequiredAbove: number | null };
type Preview = { date: string; skip?: string; da?: number; ta?: number; km?: number; exStation?: boolean; hq?: string | null };
type Leave = { id: number; user_id: number; user_name: string; from_date: string; to_date: string; leave_type: string; reason: string | null; days: string; status: Status };
const CATEGORIES = ['Travel', 'Food', 'Lodging', 'Fuel', 'Phone', 'Stationery', 'Other'];
const LEAVE_TYPES = ['Casual', 'Sick', 'Earned', 'Unpaid', 'Other'];

function NewExpense({ onDone, onClose }: { onDone: () => void; onClose: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ date: isoDay(new Date()), category: 'Travel', amount: '', description: '' });
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try { await api('/expenses', { json: { date: f.date, category: f.category, amount: Number(f.amount), description: f.description || undefined } }); toast('Expense submitted'); onDone(); }
    catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  }
  return (
    <Modal title="New expense" onClose={onClose} footer={<><button className="btn" type="button" onClick={onClose}>Cancel</button><button className="btn primary" form="exp-form" disabled={busy}>Submit</button></>}>
      <form id="exp-form" onSubmit={submit}>
        <div className="row">
          <Field label="Date"><input className="input" type="date" value={f.date} max={isoDay(new Date())} onChange={set('date')} required /></Field>
          <Field label="Category"><select className="input" value={f.category} onChange={set('category')}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></Field>
        </div>
        <Field label="Amount (₹)"><input className="input" type="number" min="1" step="0.01" value={f.amount} onChange={set('amount')} required inputMode="decimal" /></Field>
        <Field label="Note"><input className="input" value={f.description} onChange={set('description')} maxLength={255} /></Field>
        {error && <p className="error-text" role="alert">{error}</p>}
      </form>
    </Modal>
  );
}

function NewLeave({ onDone, onClose }: { onDone: () => void; onClose: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ fromDate: isoDay(new Date()), toDate: isoDay(new Date()), leaveType: 'Casual', reason: '' });
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try { const r = await api<{ days: number }>('/leaves', { json: { ...f, reason: f.reason || undefined } }); toast(`Leave requested for ${r.days} day${r.days === 1 ? '' : 's'}`); onDone(); }
    catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  }
  return (
    <Modal title="Request leave" onClose={onClose} footer={<><button className="btn" type="button" onClick={onClose}>Cancel</button><button className="btn primary" form="leave-form" disabled={busy}>Request leave</button></>}>
      <form id="leave-form" onSubmit={submit}>
        <div className="row">
          <Field label="From"><input className="input" type="date" value={f.fromDate} onChange={set('fromDate')} required /></Field>
          <Field label="To"><input className="input" type="date" value={f.toDate} min={f.fromDate} onChange={set('toDate')} required /></Field>
        </div>
        <Field label="Type"><select className="input" value={f.leaveType} onChange={set('leaveType')}>{LEAVE_TYPES.map((c) => <option key={c}>{c}</option>)}</select></Field>
        <Field label="Reason"><input className="input" value={f.reason} onChange={set('reason')} maxLength={255} /></Field>
        {error && <p className="error-text" role="alert">{error}</p>}
      </form>
    </Modal>
  );
}


/** Daily allowance and travel worked out from your attendance, calls and GPS distance. */
function AutoClaim({ onDone, onClose }: { onDone: () => void; onClose: () => void }) {
  const toast = useToast();
  const [from, setFrom] = useState(daysAgo(6)); const [to, setTo] = useState(daysAgo(0));
  const [rows, setRows] = useState<Preview[] | null>(null);
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => { setRows(null); setError(''); api<Preview[]>(`/expenses/auto-preview?from=${from}&to=${to}`).then(setRows).catch((e) => setError(errMsg(e))); }, [from, to]);
  const total = (rows ?? []).reduce((s, r) => s + (r.da ?? 0) + (r.ta ?? 0), 0);
  async function claim() {
    setBusy(true);
    try { const r = await api<{ total: number; created: unknown[] }>('/expenses/auto', { json: { from, to } }); toast(r.created.length ? `Added ${inr(r.total)} to your claims` : 'Nothing new to claim'); onDone(); }
    catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  }
  return (
    <Modal title="Claim daily & travel allowance" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !total} onClick={claim}>Add {inr(total)} to my claims</button></>}>
      <p className="muted">Worked out from the days you reported: a daily allowance (headquarters or ex-station) and travel at your grade's rate per km of GPS distance.</p>
      <div className="row"><Field label="From"><input className="input" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></Field><Field label="To"><input className="input" type="date" value={to} min={from} max={daysAgo(0)} onChange={(e) => setTo(e.target.value)} /></Field></div>
      {error && <p className="error-text" role="alert">{error}</p>}
      {rows && <div className="table-wrap"><table className="grid"><thead><tr><th>Day</th><th>Daily allowance</th><th>Travel</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.date}><td>{prettyDate(r.date)}</td>{r.skip ? <td colSpan={2} className="muted">{r.skip}</td> : <><td className="num">{inr(r.da ?? 0)} <small className="muted">{r.exStation ? `ex-station${r.hq ? `: ${r.hq}` : ''}` : 'HQ'}</small></td><td className="num">{inr(r.ta ?? 0)} <small className="muted">{r.km} km</small></td></>}</tr>)}</tbody></table></div>}
    </Modal>
  );
}

/** Admin: DA, TA rate, limits and bill threshold for each grade. */
function GradeRules() {
  const toast = useToast();
  const [rows, setRows] = useState<Grade[] | null>(null);
  const load = useCallback(() => { api<Grade[]>('/expense-policy').then(setRows).catch((e) => toast(errMsg(e), true)); }, [toast]);
  useEffect(() => { load(); }, [load]);
  const set = (role: string, k: keyof Grade, v: string) => setRows((rs) => (rs ?? []).map((r) => (r.role === role ? { ...r, [k]: v === '' ? null : Number(v) } : r)));
  async function save(g: Grade) { try { await api('/expense-policy', { method: 'PUT', json: { ...g, daHq: g.daHq ?? 0, daExstation: g.daExstation ?? 0, taPerKm: g.taPerKm ?? 0 } }); toast(`${LABEL[g.role]} rules saved`); } catch (e) { toast(errMsg(e), true); } }
  const LABEL = { L1: 'Field executive', L2: 'Area manager', L3: 'Regional manager' };
  const num = (g: Grade, k: keyof Grade, label: string, hint?: string) => <label className="inline-field"><span className="muted" title={hint}>{label}</span><input className="input" type="number" min={0} step="any" inputMode="decimal" value={g[k] ?? ''} placeholder={hint ? 'none' : '0'} onChange={(e) => set(g.role, k, e.target.value)} /></label>;
  return (
    <section className="panel pad">
      <h2>Allowance &amp; limit rules by grade</h2>
      <p className="muted">Used for automatic daily and travel allowance, and to stop claims above the limits. Leave a limit empty for none.</p>
      {(rows ?? []).map((g) => (
        <div key={g.role} className="grade-row"><strong>{LABEL[g.role]}</strong>
          {num(g, 'daHq', 'DA, HQ day (₹)')}{num(g, 'daExstation', 'DA, ex-station (₹)')}{num(g, 'taPerKm', 'Travel per km (₹)')}
          {num(g, 'lodgingLimit', 'Lodging limit/day', 'none')}{num(g, 'foodLimit', 'Food limit/day', 'none')}{num(g, 'dailyLimit', 'Total limit/day', 'none')}{num(g, 'billRequiredAbove', 'Bill needed above (₹)', 'none')}
          <button className="btn" onClick={() => save(g)}>Save</button></div>))}
    </section>
  );
}

async function viewBill(id: number) {
  const r = await fetch(`/api/expenses/${id}/bill`, { headers: { Authorization: `Bearer ${tokenStore.get()}` } });
  if (!r.ok) return;
  window.open(URL.createObjectURL(await r.blob()), '_blank', 'noopener');
}

export function Claims() {
  const { me } = useAuth();
  const toast = useToast();
  const manager = me?.user.role !== 'L1';
  const [tab, setTab] = useState<'expenses' | 'leaves'>('expenses');
  const [status, setStatus] = useState<'' | Status>(manager ? 'Pending' : '');
  const [rows, setRows] = useState<(Expense | Leave)[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [auto, setAuto] = useState(false);
  const load = useCallback(() => {
    setRows(null);
    api<(Expense | Leave)[]>(`/${tab}${status ? `?status=${status}` : ''}`).then(setRows).catch((e) => toast(errMsg(e), true));
  }, [tab, status, toast]);
  useEffect(() => { load(); }, [load]);

  async function decide(id: number, s: 'Approved' | 'Rejected') {
    try { await api(`/${tab}/${id}/decision`, { method: 'PATCH', json: { status: s } }); toast(s === 'Approved' ? 'Approved' : 'Rejected'); load(); }
    catch (e) { toast(errMsg(e), true); }
  }
  async function attachBill(id: number, file: File) {
    const form = new FormData(); form.append('bill', file);
    try { await api(`/expenses/${id}/bill`, { form }); toast('Bill attached'); load(); } catch (e) { toast(errMsg(e), true); }
  }
  const canDecide = (r: { user_id: number; status: Status }) => manager && r.status === 'Pending' && r.user_id !== me?.user.id;
  const label = tab === 'expenses' ? 'expense' : 'leave request';

  return (
    <>
      <div className="page-head"><div><h1>Expenses &amp; leave</h1><p className="muted">{manager ? 'Claims from you and your team. Approve or reject what is waiting.' : 'Submit claims and track their status.'}</p></div>
        <div className="head-actions">{tab === 'expenses' && me?.user.role !== 'admin' && <button className="btn" onClick={() => setAuto(true)}>Claim DA &amp; travel</button>}
          <button className="btn primary" onClick={() => setAdding(true)}>{tab === 'expenses' ? 'New expense' : 'Request leave'}</button></div></div>
      <section className="panel">
        <div className="toolbar">
          <div className="seg" role="tablist" aria-label="Claim type">
            <button role="tab" aria-selected={tab === 'expenses'} className={tab === 'expenses' ? 'on' : ''} onClick={() => setTab('expenses')}>Expenses</button>
            <button role="tab" aria-selected={tab === 'leaves'} className={tab === 'leaves' ? 'on' : ''} onClick={() => setTab('leaves')}>Leave</button>
          </div>
          <select className="input" value={status} onChange={(e) => setStatus(e.target.value as '' | Status)} aria-label="Status"><option value="">All statuses</option><option>Pending</option><option>Approved</option><option>Rejected</option></select>
        </div>
        {rows && rows.length === 0 ? <Empty title={`No ${label}s here`} text={status === 'Pending' ? 'Nothing is waiting for a decision.' : 'Nothing matches this filter.'} /> : (
          <div className="table-wrap"><table className="grid">
            {tab === 'expenses'
              ? <thead><tr><th>Date</th><th>Who</th><th>Category</th><th>Note</th><th className="r">Amount</th><th>Status</th><th /></tr></thead>
              : <thead><tr><th>Dates</th><th>Who</th><th>Type</th><th>Reason</th><th className="r">Days</th><th>Status</th><th /></tr></thead>}
            <tbody>{(rows ?? []).map((r) => {
              const actions = canDecide(r) && <><button className="btn quiet" onClick={() => decide(r.id, 'Approved')}>Approve</button><button className="btn quiet danger" onClick={() => decide(r.id, 'Rejected')}>Reject</button></>;
              const tag = <span className={`tag ${r.status.toLowerCase()}`}>{r.status}</span>;
              if (tab === 'expenses') { const e = r as Expense; return <tr key={e.id}><td>{prettyDate(e.expense_date)}</td><td>{e.user_name}</td><td>{e.category}</td><td>{e.description ?? '–'}{e.auto_kind && <span className="tag off" style={{ marginLeft: 6 }}>Auto</span>}{e.has_bill && <button className="linklike" style={{ marginLeft: 8 }} onClick={() => viewBill(e.id)}>View bill</button>}{e.needs_bill && <span className="tag rejected" style={{ marginLeft: 6 }}>Bill needed</span>}{e.needs_bill && e.user_id === me?.user.id && e.status === 'Pending' && <label className="linklike" style={{ marginLeft: 8, cursor: 'pointer' }}>Attach bill<input type="file" accept="image/png,image/jpeg,image/webp" capture="environment" hidden onChange={(ev) => { const f = ev.target.files?.[0]; if (f) attachBill(e.id, f); ev.target.value = ''; }} /></label>}</td><td className="num r">{inr(e.amount)}</td><td>{tag}</td><td className="r nowrap">{actions}</td></tr>; }
              const l = r as Leave;
              return <tr key={l.id}><td className="nowrap">{prettyDate(l.from_date)}{l.to_date !== l.from_date && ` – ${prettyDate(l.to_date)}`}</td><td>{l.user_name}</td><td>{l.leave_type}</td><td>{l.reason ?? '–'}</td><td className="num r">{Number(l.days)}</td><td>{tag}</td><td className="r nowrap">{actions}</td></tr>;
            })}</tbody></table></div>)}
      </section>
      {tab === 'expenses' && me?.user.role === 'admin' && <GradeRules />}
      {auto && <AutoClaim onClose={() => setAuto(false)} onDone={() => { setAuto(false); load(); }} />}
      {adding && (tab === 'expenses'
        ? <NewExpense onClose={() => setAdding(false)} onDone={() => { setAdding(false); load(); }} />
        : <NewLeave onClose={() => setAdding(false)} onDone={() => { setAdding(false); load(); }} />)}
    </>
  );
}
