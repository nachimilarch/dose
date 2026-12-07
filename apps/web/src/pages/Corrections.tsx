import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { Field, Modal, errMsg, useToast } from '../components/ui';
import { Empty, isoDay, prettyDate } from './fieldKit';

type Q = { id: number; user_id: number; full_name: string; work_date: string; work_type: string; reason: string; status: 'Pending' | 'Approved' | 'Rejected' };
type Bal = { year: number; entitled: number; used: number; pending: number; remaining: number; byType: { type: string; days: number }[] };
const WORK_TYPES = ['Field Work', 'Joint Work', 'Office', 'Meeting', 'Training', 'Other'];

function NewRequest({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ workDate: isoDay(new Date(Date.now() - 86400000)), workType: 'Field Work', reason: '' });
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try { await api('/attendance-queries', { json: f }); toast('Request sent to your manager'); onDone(); } catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  }
  return (
    <Modal title="Correct a missed day" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" form="fix-form" disabled={busy}>Send request</button></>}>
      <form id="fix-form" onSubmit={submit}>
        <p className="muted">Forgot to clock in? Ask your manager to mark the day as worked.</p>
        <div className="row"><Field label="Date"><input className="input" type="date" value={f.workDate} max={isoDay(new Date())} onChange={(e) => setF({ ...f, workDate: e.target.value })} required /></Field>
          <Field label="Work type"><select className="input" value={f.workType} onChange={(e) => setF({ ...f, workType: e.target.value })}>{WORK_TYPES.map((w) => <option key={w}>{w}</option>)}</select></Field></div>
        <Field label="What happened?"><input className="input" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} minLength={3} maxLength={255} required /></Field>
        {error && <p className="error-text" role="alert">{error}</p>}
      </form>
    </Modal>
  );
}

export function Corrections() {
  const { me } = useAuth();
  const toast = useToast();
  const manager = me?.user.role !== 'L1';
  const [rows, setRows] = useState<Q[] | null>(null); const [bal, setBal] = useState<Bal | null>(null); const [adding, setAdding] = useState(false);
  const load = useCallback(() => {
    api<Q[]>('/attendance-queries').then(setRows).catch((e) => toast(errMsg(e), true));
    api<Bal>('/hr/leave-balance').then(setBal).catch(() => {});
  }, [toast]);
  useEffect(() => { load(); }, [load]);
  async function decide(id: number, status: 'Approved' | 'Rejected') {
    try { await api(`/attendance-queries/${id}/decision`, { method: 'PATCH', json: { status } }); toast(status); load(); } catch (e) { toast(errMsg(e), true); }
  }
  return (
    <>
      <div className="page-head"><div><h1>Corrections &amp; leave balance</h1><p className="muted">Fix a missed attendance day, and see how much leave you have left.</p></div><button className="btn primary" onClick={() => setAdding(true)}>Correct a day</button></div>
      {bal && (
        <div className="stats">
          <div className="stat"><strong className="num">{bal.remaining}</strong><span className="muted">leave days left in {bal.year}</span></div>
          <div className="stat"><strong className="num">{bal.used}</strong><span className="muted">used of {bal.entitled}</span></div>
          <div className="stat"><strong className="num">{bal.pending}</strong><span className="muted">waiting for approval</span></div>
        </div>)}
      <section className="panel">
        {rows && !rows.length ? <Empty title="No requests" text="Requests you or your team raise appear here." /> : (
          <div className="table-wrap"><table className="grid"><thead><tr><th>Date</th><th>Who</th><th>Work type</th><th>Reason</th><th>Status</th><th /></tr></thead>
            <tbody>{(rows ?? []).map((q) => <tr key={q.id}><td className="nowrap">{prettyDate(q.work_date.slice(0, 10))}</td><td>{q.full_name}</td><td>{q.work_type}</td><td>{q.reason}</td><td><span className={`tag ${q.status.toLowerCase()}`}>{q.status}</span></td>
              <td className="r nowrap">{manager && q.status === 'Pending' && q.user_id !== me?.user.id && <><button className="btn quiet" onClick={() => decide(q.id, 'Approved')}>Approve</button><button className="btn quiet danger" onClick={() => decide(q.id, 'Rejected')}>Reject</button></>}</td></tr>)}</tbody></table></div>)}
      </section>
      {adding && <NewRequest onClose={() => setAdding(false)} onDone={() => { setAdding(false); load(); }} />}
    </>
  );
}
