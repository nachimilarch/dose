import { useEffect, useState } from 'react';
import { api } from '../api';
import { errMsg, Field, useToast } from '../components/ui';
import { Empty, isoDay, usePeople } from './fieldKit';

type Preview = { user: { full_name: string; role: string; status: string }; wouldMove: Record<string, number>; note: string };
type Hist = { id: number; from_name: string; to_name: string; by_name: string | null; reason: string | null; effective_month: string; moved: Record<string, number>; marked_resigned: number; created_at: string };

export function Reassign() {
  const toast = useToast();
  const people = usePeople(true);
  const [from, setFrom] = useState(''); const [to, setTo] = useState('');
  const [month, setMonth] = useState(isoDay(new Date()).slice(0, 7));
  const [reason, setReason] = useState(''); const [markResigned, setMarkResigned] = useState(true);
  const [pv, setPv] = useState<Preview | null>(null);
  const [hist, setHist] = useState<Hist[] | null>(null);
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const loadHist = () => { api<Hist[]>('/reassign/history').then(setHist).catch((e) => toast(errMsg(e), true)); };
  useEffect(loadHist, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    setPv(null);
    if (from) api<Preview>(`/reassign/preview?fromUserId=${from}&effectiveMonth=${month}`).then(setPv).catch((e) => setError(errMsg(e)));
  }, [from, month]);
  async function go() {
    if (!window.confirm(`Move everything from ${pv?.user.full_name} to the chosen person? This cannot be undone.`)) return;
    setBusy(true); setError('');
    try { await api('/reassign', { json: { fromUserId: Number(from), toUserId: Number(to), reason: reason || undefined, effectiveMonth: month, markResigned } }); toast('Handover complete'); setFrom(''); setTo(''); setReason(''); loadHist(); }
    catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  }
  const eligible = people.filter((p) => p.status === 'active');
  return (
    <>
      <div className="page-head"><div><h1>Handover</h1><p className="muted">When someone leaves or changes role, move their doctors, chemists, targets and team to another person in one step.</p></div></div>
      <section className="panel pad">
        <div className="row">
          <Field label="Leaving / changing"><select className="input" value={from} onChange={(e) => setFrom(e.target.value)}><option value="">Choose a person</option>{people.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select></Field>
          <Field label="Hand over to"><select className="input" value={to} onChange={(e) => setTo(e.target.value)}><option value="">Choose a person</option>{eligible.filter((p) => String(p.id) !== from).map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select></Field>
          <Field label="Targets move from"><input className="input" type="month" value={month} onChange={(e) => setMonth(e.target.value)} /></Field>
        </div>
        <Field label="Reason"><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={255} /></Field>
        <label><input type="checkbox" checked={markResigned} onChange={(e) => setMarkResigned(e.target.checked)} /> Mark {pv?.user.full_name ?? 'the person'} as resigned and stop them signing in</label>
        {pv && (
          <div className="stats" style={{ marginTop: 12 }}>
            {Object.entries(pv.wouldMove).map(([k, v]) => <div className="stat" key={k}><strong className="num">{v}</strong><span className="muted">{k.replace(/([A-Z])/g, ' $1').toLowerCase()}</span></div>)}
          </div>)}
        {pv && <p className="muted">{pv.note}</p>}
        {error && <p className="error-text" role="alert">{error}</p>}
        <button className="btn primary" disabled={!from || !to || busy} onClick={go}>Hand over</button>
      </section>
      <section className="panel"><div className="pad"><h2>History</h2></div>
        {hist && !hist.length ? <Empty title="No handovers yet" text="Completed handovers are recorded here." /> : (
          <div className="table-wrap"><table className="grid"><thead><tr><th>When</th><th>From</th><th>To</th><th>By</th><th>Reason</th><th>Moved</th></tr></thead>
            <tbody>{(hist ?? []).map((h) => <tr key={h.id}><td className="nowrap">{h.created_at.slice(0, 10)}</td><td>{h.from_name}</td><td>{h.to_name}</td><td>{h.by_name ?? '–'}</td><td>{h.reason ?? '–'}</td><td>{Object.entries(h.moved).map(([k, v]) => `${v} ${k}`).join(', ')}</td></tr>)}</tbody></table></div>)}
      </section>
    </>
  );
}
