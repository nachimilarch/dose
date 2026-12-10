import { useEffect, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { errMsg, Field, useToast } from '../components/ui';
import { Empty, isoDay, usePeople } from './fieldKit';

type Group = { key: string; label: string; count: number }[];
type Preview = { user: { full_name: string; role: string; status: string }; wouldMove: Record<string, number>; history: Group; personal: Group; note: string };
type Hist = { id: number; from_name: string; to_name: string; by_name: string | null; reason: string | null; effective_month: string; moved: Record<string, number>; keptWithLeaver: Record<string, number>;
  marked_resigned: number; history_moved: number; personal_moved: number; successor_created: number; created_at: string };

const NEW = 'new';
const ROLE_NAME: Record<string, string> = { admin: 'Administrator', L3: 'Regional manager', L2: 'Area manager', L1: 'Field executive' };
const BELOW: Record<string, string[]> = { admin: ['L1', 'L2', 'L3', 'admin'], L3: ['L1', 'L2'], L2: ['L1'] };
const words = (k: string) => k.replace(/([A-Z])/g, ' $1').toLowerCase();
const list = (m: Record<string, number>) => Object.entries(m).filter(([, v]) => v).map(([k, v]) => `${v} ${words(k)}`).join(', ') || 'nothing';

export function Reassign() {
  const toast = useToast();
  const { me } = useAuth();
  const myRole = me?.user.role ?? 'L1';
  const people = usePeople(true);
  const [from, setFrom] = useState(''); const [to, setTo] = useState('');
  const [nu, setNu] = useState({ fullName: '', username: '', password: '', role: 'L1', email: '', phone: '' });
  const [month, setMonth] = useState(isoDay(new Date()).slice(0, 7));
  const [reason, setReason] = useState(''); const [markResigned, setMarkResigned] = useState(true);
  const [moveHistory, setMoveHistory] = useState(false); const [movePersonal, setMovePersonal] = useState(false);
  const [pv, setPv] = useState<Preview | null>(null);
  const [hist, setHist] = useState<Hist[] | null>(null);
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const loadHist = () => { api<Hist[]>('/reassign/history').then(setHist).catch((e) => toast(errMsg(e), true)); };
  useEffect(loadHist, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    setPv(null); setError('');
    if (from) api<Preview>(`/reassign/preview?fromUserId=${from}&effectiveMonth=${month}`).then(setPv).catch((e) => setError(errMsg(e)));
  }, [from, month]);
  const creating = to === NEW;
  const toName = creating ? (nu.fullName || 'the new person') : people.find((p) => String(p.id) === to)?.full_name;

  async function go() {
    const what = moveHistory ? `everything ${pv?.user.full_name} owns${movePersonal ? ', including attendance, leave and expenses,' : ''}` : `${pv?.user.full_name}'s doctors, chemists, targets and team`;
    if (!window.confirm(`Move ${what} to ${toName}? Each moved record is listed in the handover history.`)) return;
    setBusy(true); setError('');
    const opt = (s: string) => s.trim() || undefined;
    const body = {
      fromUserId: Number(from), reason: opt(reason), effectiveMonth: month, markResigned, moveHistory, movePersonal: moveHistory && movePersonal,
      ...(creating ? { newUser: { fullName: nu.fullName.trim(), username: nu.username.trim(), password: nu.password, role: nu.role, email: opt(nu.email), phone: opt(nu.phone) } } : { toUserId: Number(to) }),
    };
    try {
      const r = await api<{ keptWithLeaver: Record<string, number> }>('/reassign', { json: body });
      const kept = Object.keys(r.keptWithLeaver ?? {}).length ? ` Kept with the leaver because ${toName} already had the same: ${list(r.keptWithLeaver)}.` : '';
      toast(`Handover complete.${kept}`);
      setFrom(''); setTo(''); setReason(''); setNu({ fullName: '', username: '', password: '', role: 'L1', email: '', phone: '' }); loadHist();
    } catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  }
  const eligible = people.filter((p) => p.status === 'active' && String(p.id) !== from);
  const ready = from && to && (!creating || (nu.fullName.trim().length >= 2 && nu.username.trim().length >= 3 && nu.password.length >= 10));
  return (
    <>
      <div className="page-head"><div><h1>Handover</h1><p className="muted">When someone leaves or changes role, move their doctors, chemists, targets, team and past work to another person, or to someone new, in one step.</p></div></div>
      <section className="panel pad">
        <div className="row">
          <Field label="Leaving / changing"><select className="input" value={from} onChange={(e) => setFrom(e.target.value)}><option value="">Choose a person</option>{people.filter((p) => p.id !== me?.user.id).map((p) => <option key={p.id} value={p.id}>{p.full_name}{p.status !== 'active' ? ` (${p.status})` : ''}</option>)}</select></Field>
          <Field label="Hand over to"><select className="input" value={to} onChange={(e) => setTo(e.target.value)}><option value="">Choose a person</option><option value={NEW}>+ Add a new person</option>{eligible.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select></Field>
          <Field label="Targets move from" hint={moveHistory ? 'With past work, all their targets move.' : undefined}><input className="input" type="month" value={month} onChange={(e) => setMonth(e.target.value)} /></Field>
        </div>
        {creating && (
          <div className="row">
            <Field label="Full name"><input className="input" value={nu.fullName} onChange={(e) => setNu({ ...nu, fullName: e.target.value })} maxLength={100} /></Field>
            <Field label="Username"><input className="input" value={nu.username} onChange={(e) => setNu({ ...nu, username: e.target.value.toLowerCase() })} autoCapitalize="none" autoComplete="off" spellCheck={false} maxLength={50} /></Field>
            <Field label="Password" hint="At least 10 characters"><input className="input" type="password" value={nu.password} onChange={(e) => setNu({ ...nu, password: e.target.value })} autoComplete="new-password" /></Field>
            <Field label="Role"><select className="input" value={nu.role} onChange={(e) => setNu({ ...nu, role: e.target.value })}>{(BELOW[myRole] ?? []).map((r) => <option key={r} value={r}>{ROLE_NAME[r]}</option>)}</select></Field>
            <Field label="Email (optional)"><input className="input" type="email" value={nu.email} onChange={(e) => setNu({ ...nu, email: e.target.value })} /></Field>
            <Field label="Phone (optional)"><input className="input" value={nu.phone} onChange={(e) => setNu({ ...nu, phone: e.target.value })} /></Field>
          </div>)}
        {creating && <p className="muted" style={{ fontSize: 13 }}>The new person reports to whoever {pv?.user.full_name ?? 'the leaving person'} reported to. Marking the leaver as resigned frees their seat for the new person.</p>}
        <Field label="Reason"><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={255} /></Field>
        <label style={{ display: 'block' }}><input type="checkbox" checked={markResigned} onChange={(e) => setMarkResigned(e.target.checked)} /> Mark {pv?.user.full_name ?? 'the person'} as resigned and stop them signing in (frees their seat)</label>
        <label style={{ display: 'block' }}><input type="checkbox" checked={moveHistory} onChange={(e) => setMoveHistory(e.target.checked)} /> Also move their past work: call reports, chemist calls and orders, RCPA, secondary sales, plans, tours, campaign doctors, samples and all targets</label>
        <label style={{ display: 'block', opacity: moveHistory ? 1 : 0.5 }}><input type="checkbox" disabled={!moveHistory} checked={moveHistory && movePersonal} onChange={(e) => setMovePersonal(e.target.checked)} /> Also move their attendance, leave and expense claims (they then count towards {toName ?? 'the new person'}'s attendance and reimbursements)</label>
        {pv && (
          <div className="stats" style={{ marginTop: 12 }}>
            {Object.entries(pv.wouldMove).map(([k, v]) => <div className="stat" key={k}><strong className="num">{v}</strong><span className="muted">{words(k)}</span></div>)}
            {moveHistory && pv.history.map((g) => <div className="stat" key={g.key}><strong className="num">{g.count}</strong><span className="muted">{g.label.toLowerCase()}</span></div>)}
            {moveHistory && movePersonal && pv.personal.map((g) => <div className="stat" key={g.key}><strong className="num">{g.count}</strong><span className="muted">{g.label.toLowerCase()}</span></div>)}
          </div>)}
        {pv && <p className="muted">{pv.note}</p>}
        {error && <p className="error-text" role="alert">{error}</p>}
        <button className="btn primary" disabled={!ready || busy} onClick={go}>{busy ? 'Handing over…' : 'Hand over'}</button>
      </section>
      <section className="panel"><div className="pad"><h2>History</h2></div>
        {hist && !hist.length ? <Empty title="No handovers yet" text="Completed handovers are recorded here." /> : (
          <div className="table-wrap"><table className="grid"><thead><tr><th>When</th><th>From</th><th>To</th><th>By</th><th>Reason</th><th>Moved</th></tr></thead>
            <tbody>{(hist ?? []).map((h) => <tr key={h.id}><td className="nowrap">{h.created_at.slice(0, 10)}</td><td>{h.from_name}{h.marked_resigned ? ' (resigned)' : ''}</td><td>{h.to_name}{h.successor_created ? ' (new)' : ''}</td><td>{h.by_name ?? '–'}</td><td>{h.reason ?? '–'}</td>
              <td>{list(h.moved)}{h.history_moved ? (h.personal_moved ? '; past work and personal records' : '; past work') : ''}{Object.keys(h.keptWithLeaver).length ? `. Kept: ${list(h.keptWithLeaver)}` : ''}</td></tr>)}</tbody></table></div>)}
      </section>
    </>
  );
}
