import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { Modal, errMsg, useToast } from '../components/ui';
import { Empty, isoDay, prettyDate } from './fieldKit';

type Plan = { id: number; user_id: number; user_name: string; plan_date: string; doctor_id: number; doctor_name: string; category: string | null; area: string | null; visited: boolean };
type Tour = { id: number; user_id: number; user_name: string; plan_date: string; work_type: string; area: string | null; note: string | null; status: 'Pending' | 'Approved' | 'Rejected' };
type Doc = { id: number; name: string; category: string | null; area: string | null };
const WORK_TYPES = ['Field Work', 'Joint Work', 'Office', 'Meeting', 'Training', 'Other'];
const tomorrow = () => isoDay(new Date(Date.now() + 86400000));

function CallPlan() {
  const { me } = useAuth();
  const isAdmin = me?.user.role === 'admin';
  const toast = useToast();
  const [date, setDate] = useState(tomorrow());
  const [rows, setRows] = useState<Plan[] | null>(null);
  const [adding, setAdding] = useState(false);
  const load = useCallback(() => { api<Plan[]>(`/plans?from=${date}&to=${date}`).then(setRows).catch((e) => toast(errMsg(e), true)); }, [date, toast]);
  useEffect(() => { load(); }, [load]);
  async function remove(p: Plan) {
    try { await api(`/plans/${p.id}`, { method: 'DELETE' }); load(); } catch (e) { toast(errMsg(e), true); }
  }
  async function move(p: Plan) {
    const to = prompt('Move this call to which date? (YYYY-MM-DD)', p.plan_date.slice(0, 10));
    if (!to || to === p.plan_date.slice(0, 10)) return;
    try { await api(`/plans/${p.id}`, { method: 'PATCH', json: { date: to } }); toast('Call moved'); load(); } catch (e) { toast(errMsg(e), true); }
  }
  return (
    <section className="panel">
      <div className="toolbar">
        <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Plan date" />
        <span className="spacer" />
        <button className="btn primary" onClick={() => setAdding(true)}>Plan doctors</button>
      </div>
      {rows && rows.length === 0 ? <Empty title="Nothing planned for this day" text="Pick the doctors you intend to visit. Planned calls show up in RCPA and in the compliance reports." /> : (
        <div className="table-wrap"><table className="grid"><thead><tr><th>Who</th><th>Doctor</th><th>Category</th><th>Area</th><th>Status</th><th /></tr></thead>
          <tbody>{(rows ?? []).map((p) => (
            <tr key={p.id}><td>{p.user_name}</td><td><strong>{p.doctor_name}</strong></td><td>{p.category ?? '–'}</td><td>{p.area ?? '–'}</td>
              <td><span className={`tag ${p.visited ? 'approved' : 'pending'}`}>{p.visited ? 'Visited' : 'Planned'}</span></td>
              <td className="r nowrap">{isAdmin && <button className="btn quiet" onClick={() => move(p)} aria-label={`Move ${p.doctor_name}`}>Move</button>}{(!p.visited || isAdmin) && <button className="btn quiet danger" onClick={() => remove(p)} aria-label={`Remove ${p.doctor_name} from plan`}>Remove</button>}</td></tr>))}</tbody></table></div>)}
      {adding && <AddPlan date={date} onClose={() => setAdding(false)} onDone={() => { setAdding(false); load(); }} />}
    </section>
  );
}

function AddPlan({ date, onClose, onDone }: { date: string; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [docs, setDocs] = useState<Doc[]>([]);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  useEffect(() => { api<Doc[]>('/doctors').then(setDocs).catch((e) => setError(errMsg(e))); }, []);
  const shown = useMemo(() => docs.filter((d) => `${d.name} ${d.area ?? ''}`.toLowerCase().includes(q.toLowerCase())).slice(0, 200), [docs, q]);
  async function save() {
    setBusy(true); setError('');
    try { const r = await api<{ added: number; alreadyPlanned: number }>('/plans', { json: { date, doctorIds: [...picked] } }); toast(`${r.added} added${r.alreadyPlanned ? `, ${r.alreadyPlanned} already planned` : ''}`); onDone(); }
    catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  }
  return (
    <Modal title={`Plan calls for ${prettyDate(date)}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !picked.size} onClick={save}>Add {picked.size || ''} doctor{picked.size === 1 ? '' : 's'}</button></>}>
      <input className="input" placeholder="Search by name or area" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search doctors" />
      <div className="checklist" style={{ maxHeight: 320, overflow: 'auto', marginTop: 8 }}>
        {shown.map((d) => (
          <label key={d.id} style={{ display: 'flex', gap: 8, padding: '6px 0' }}>
            <input type="checkbox" checked={picked.has(d.id)} onChange={(e) => setPicked((s) => { const n = new Set(s); if (e.target.checked) n.add(d.id); else n.delete(d.id); return n; })} />
            <span><strong>{d.name}</strong> <span className="muted">{[d.category, d.area].filter(Boolean).join(' · ')}</span></span>
          </label>))}
        {!shown.length && <p className="muted">No doctors found.</p>}
      </div>
      {error && <p className="error-text" role="alert">{error}</p>}
    </Modal>
  );
}

type MonthRow = { user_id: number; user_name: string; status: 'Draft' | 'Submitted' | 'Approved' | 'Rejected'; submitted_at: string | null; late: boolean; remarks: string | null; change_requested: boolean; change_reason: string | null; days: number };

function Tours() {
  const { me } = useAuth();
  const toast = useToast();
  const manager = me?.user.role !== 'L1';
  const [month, setMonth] = useState(isoDay(new Date()).slice(0, 7));
  const [rows, setRows] = useState<Tour[] | null>(null);
  const [months, setMonths] = useState<MonthRow[]>([]);
  const [open, setOpen] = useState<number | null>(null);
  const load = useCallback(() => {
    api<Tour[]>(`/tours?month=${month}`).then(setRows).catch((e) => toast(errMsg(e), true));
    api<MonthRow[]>(`/tour-months?month=${month}`).then(setMonths).catch(() => {});
  }, [month, toast]);
  useEffect(() => { load(); }, [load]);
  const mine = (rows ?? []).filter((r) => r.user_id === me?.user.id);
  const myMonth = months.find((m) => m.user_id === me?.user.id);
  const status = myMonth?.status ?? 'Draft';
  const frozen = status === 'Submitted' || status === 'Approved'; // locked for editing
  const team = months.filter((m) => m.user_id !== me?.user.id && (m.status !== 'Draft' || m.days > 0));
  const byDate = new Map(mine.map((r) => [r.plan_date.slice(0, 10), r]));
  const [y, m] = month.split('-').map(Number);
  const days = Array.from({ length: new Date(y, m, 0).getDate() }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
  const today = isoDay(new Date());
  const [draft, setDraft] = useState<Record<string, { workType: string; area: string; note: string }>>({});
  const val = (d: string) => draft[d] ?? { workType: byDate.get(d)?.work_type ?? 'Field Work', area: byDate.get(d)?.area ?? '', note: byDate.get(d)?.note ?? '' };
  const run = async (fn: () => Promise<unknown>, ok: string) => { try { await fn(); toast(ok); load(); } catch (e) { toast(errMsg(e), true); } };
  async function save(d: string) {
    const v = val(d);
    try { await api('/tours', { method: 'PUT', json: { date: d, workType: v.workType, area: v.area || undefined, note: v.note || undefined } }); toast('Saved'); setDraft((s) => { const n = { ...s }; delete n[d]; return n; }); load(); }
    catch (e) { toast(errMsg(e), true); }
  }
  const submit = () => run(() => api('/tour-months/submit', { json: { month } }), 'Sent to your manager for approval');
  const requestChange = () => { const reason = prompt('Why must the approved plan change?'); if (reason) run(() => api('/tour-months/request-change', { json: { month, reason } }), 'Change requested'); };
  const decide = (userId: number, st: 'Approved' | 'Rejected') => {
    let remarks: string | undefined;
    if (st === 'Rejected') { remarks = prompt('What should they change?') ?? undefined; if (!remarks) return; }
    run(() => api('/tour-months/decision', { json: { userId, month, status: st, remarks } }), st === 'Approved' ? 'Plan approved and locked' : 'Plan sent back');
  };
  const removeDay = (userId: number, d: string) => { if (confirm(`Remove this day (${prettyDate(d)}) from their tour plan?`)) run(() => api(`/tours/${d}?userId=${userId}`, { method: 'DELETE' }), 'Day removed'); };
  const unlock = (userId: number) => run(() => api('/tour-months/unlock', { json: { userId, month } }), 'Plan unlocked');
  const tag = { Draft: 'off', Submitted: 'pending', Approved: 'approved', Rejected: 'rejected' } as const;
  const canSubmit = month >= today.slice(0, 7);

  return (
    <>
      <section className="panel">
        <div className="toolbar">
          <input className="input" type="month" value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month" />
          <span className={`tag ${tag[status]}`}>{status === 'Draft' ? 'Not submitted' : status === 'Submitted' ? 'Waiting for approval' : status === 'Approved' ? 'Approved · locked' : 'Sent back'}</span>
          {myMonth?.late && status !== 'Draft' && <span className="tag rejected">Submitted late</span>}
          <span className="spacer" />
          {canSubmit && (status === 'Draft' || status === 'Rejected') && <button className="btn primary" disabled={!mine.length} onClick={submit}>Submit month for approval</button>}
          {status === 'Approved' && !myMonth?.change_requested && <button className="btn" onClick={requestChange}>Ask to change</button>}
          {myMonth?.change_requested && <span className="muted">Change requested: {myMonth.change_reason}</span>}
        </div>
        {status === 'Rejected' && <div className="banner warn" role="status">Your manager sent this plan back{myMonth?.remarks ? `: ${myMonth.remarks}` : ''}. Change it and submit again.</div>}
        {frozen && <p className="muted pad" style={{ paddingBottom: 0 }}>{status === 'Approved' ? 'This plan is approved and locked. Ask your manager to unlock it if it must change.' : 'Your manager is reviewing this plan. It cannot be edited until they decide.'}</p>}
        <div className="table-wrap"><table className="grid"><thead><tr><th>Date</th><th>Work type</th><th>Area</th><th>Note</th><th /></tr></thead>
          <tbody>{days.map((d) => {
            const v = val(d), off = d < today || frozen;
            return (
              <tr key={d}><td className="nowrap">{new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}</td>
                <td><select className="input" disabled={off} value={v.workType} onChange={(e) => setDraft((s) => ({ ...s, [d]: { ...v, workType: e.target.value } }))} aria-label={`Work type for ${d}`}>{WORK_TYPES.map((w) => <option key={w}>{w}</option>)}</select></td>
                <td><input className="input" disabled={off} value={v.area} maxLength={120} onChange={(e) => setDraft((s) => ({ ...s, [d]: { ...v, area: e.target.value } }))} aria-label={`Area for ${d}`} /></td>
                <td><input className="input" disabled={off} value={v.note} maxLength={255} onChange={(e) => setDraft((s) => ({ ...s, [d]: { ...v, note: e.target.value } }))} aria-label={`Note for ${d}`} /></td>
                <td className="r">{!off && draft[d] && <button className="btn primary" onClick={() => save(d)}>Save</button>}</td></tr>);
          })}</tbody></table></div>
      </section>
      {manager && (
        <section className="panel">
          <div className="pad"><h2>Team tour plans</h2></div>
          {team.length === 0 ? <Empty title="No team plans this month" text="Plans your team submits will appear here for approval." /> : (
            <div className="table-wrap"><table className="grid"><thead><tr><th>Who</th><th className="r">Days</th><th>Status</th><th /></tr></thead>
              <tbody>{team.map((t) => (
                <Fragment key={t.user_id}>
                  <tr><td><strong>{t.user_name}</strong>{t.late && <span className="tag rejected" style={{ marginLeft: 6 }}>Late</span>}{t.change_requested && <div className="muted">Change requested: {t.change_reason}</div>}</td><td className="num r">{t.days}</td>
                    <td><span className={`tag ${tag[t.status]}`}>{t.status === 'Draft' ? 'Not submitted' : t.status}</span></td>
                    <td className="r nowrap"><button className="btn quiet" onClick={() => setOpen(open === t.user_id ? null : t.user_id)}>{open === t.user_id ? 'Hide days' : 'View days'}</button>
                      {t.status === 'Submitted' && <><button className="btn quiet" onClick={() => decide(t.user_id, 'Approved')}>Approve</button><button className="btn quiet danger" onClick={() => decide(t.user_id, 'Rejected')}>Send back</button></>}
                      {(t.status === 'Approved' || t.status === 'Submitted') && <button className="btn quiet" onClick={() => unlock(t.user_id)}>Unlock</button>}</td></tr>
                  {open === t.user_id && <tr><td colSpan={4}><ul className="plain">{(rows ?? []).filter((r) => r.user_id === t.user_id).map((r) => <li key={r.id}>{prettyDate(r.plan_date.slice(0, 10))}: {r.work_type}{r.area ? `, ${r.area}` : ''}{r.note ? ` (${r.note})` : ''}{me?.user.role === 'admin' && <button className="btn quiet danger" onClick={() => removeDay(r.user_id, r.plan_date.slice(0, 10))}>Remove</button>}</li>)}</ul></td></tr>}
                </Fragment>))}</tbody></table></div>)}
        </section>)}
    </>
  );
}

export function Planning() {
  const [tab, setTab] = useState<'calls' | 'tour'>('calls');
  return (
    <>
      <div className="page-head"><div><h1>Planning</h1><p className="muted">Plan the doctors you will call on, and your tour for the month.</p></div></div>
      <div className="seg" role="tablist" aria-label="Planning" style={{ marginBottom: 12 }}>
        <button role="tab" aria-selected={tab === 'calls'} className={tab === 'calls' ? 'on' : ''} onClick={() => setTab('calls')}>Call plan</button>
        <button role="tab" aria-selected={tab === 'tour'} className={tab === 'tour' ? 'on' : ''} onClick={() => setTab('tour')}>Tour plan</button>
      </div>
      {tab === 'calls' ? <CallPlan /> : <Tours />}
    </>
  );
}
