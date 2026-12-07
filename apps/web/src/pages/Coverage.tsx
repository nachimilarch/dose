import { useCallback, useEffect, useState } from 'react';
import { api, tokenStore } from '../api';
import { useAuth } from '../auth';
import { errMsg, useToast } from '../components/ui';
import { Empty, PersonSelect, isoDay, prettyDate, usePeople } from './fieldKit';

type Tally = { doctors: number; covered: number; missed: number; behind: number; met: number; requiredCalls: number; achievedCalls: number; coveragePct: number; frequencyPct: number };
type Doc = { userId: number; userName: string; doctorId: number; doctorName: string; class: string; speciality: string | null; area: string | null; required: number; done: number; status: 'met' | 'behind' | 'missed'; behindPace: boolean; lastVisit: string | null };
type Cov = { month: string; summary: Tally; byClass: (Tally & { class: string })[]; byRep: (Tally & { userId: number; name: string })[]; doctors: Doc[] };
type Freq = { category: string; visitsPerMonth: number };

const Bar = ({ pct }: { pct: number }) => <div className="bar" aria-hidden><i style={{ width: `${Math.min(100, pct)}%` }} /></div>;

/** Call frequency by doctor class, and how well each rep covered their doctors in the month. */
export function Coverage() {
  const { me } = useAuth();
  const toast = useToast();
  const manager = me?.user.role !== 'L1';
  const people = usePeople(manager);
  const [month, setMonth] = useState(isoDay(new Date()).slice(0, 7));
  const [userId, setUserId] = useState('');
  const [status, setStatus] = useState('');
  const [cls, setCls] = useState('');
  const [data, setData] = useState<Cov | null>(null);
  const [freq, setFreq] = useState<Freq[] | null>(null);
  const [edit, setEdit] = useState<Freq[] | null>(null);

  const load = useCallback(() => {
    const q = new URLSearchParams({ month });
    if (userId) q.set('userId', userId);
    if (status) q.set('status', status);
    if (cls) q.set('class', cls);
    api<Cov>(`/coverage?${q}`).then(setData).catch((e) => toast(errMsg(e), true));
  }, [month, userId, status, cls, toast]);
  useEffect(() => { load(); }, [load]);
  const loadFreq = useCallback(() => { api<Freq[]>('/call-frequency').then(setFreq).catch(() => {}); }, []);
  useEffect(() => { loadFreq(); }, [loadFreq]);

  async function saveFreq() {
    if (!edit) return;
    try { await api('/call-frequency', { method: 'PUT', json: { rows: edit.filter((r) => r.category.trim()) } }); toast('Frequencies saved'); setEdit(null); loadFreq(); load(); } catch (e) { toast(errMsg(e), true); }
  }
  async function csv() {
    const q = new URLSearchParams({ month, format: 'csv' });
    if (userId) q.set('userId', userId);
    const r = await fetch(`/api/coverage?${q}`, { headers: { Authorization: `Bearer ${tokenStore.get()}` } });
    const url = URL.createObjectURL(await r.blob()); const a = document.createElement('a'); a.href = url; a.download = `coverage-${month}.csv`; a.click(); URL.revokeObjectURL(url);
  }

  const s = data?.summary;
  return (
    <>
      <div className="page-head"><div><h1>Coverage</h1><p className="muted">How many of the doctors each rep was supposed to call on were actually called on, by class. Class A, B and C each have a monthly call target.</p></div></div>
      {s && (
        <div className="stats" role="group" aria-label="Coverage summary">
          <div className="stat"><span className="muted">Doctors with a target</span><strong>{s.doctors}</strong></div>
          <div className="stat"><span className="muted">Covered</span><strong style={{ color: 'var(--teal-ink)' }}>{s.coveragePct}%</strong></div>
          <div className="stat"><span className="muted">Calls vs target</span><strong>{s.achievedCalls}/{s.requiredCalls}</strong></div>
          <div className={`stat${s.missed ? ' warn' : ''}`}><span className="muted">Not called on</span><strong>{s.missed}</strong></div>
        </div>
      )}
      <section className="panel">
        <div className="toolbar">
          <input className="input" type="month" value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month" style={{ width: 'auto' }} />
          {manager && <PersonSelect people={people} value={userId} onChange={setUserId} />}
          <select className="input" value={cls} onChange={(e) => setCls(e.target.value)} aria-label="Class"><option value="">All classes</option>{(data?.byClass ?? []).map((c) => <option key={c.class}>{c.class}</option>)}</select>
          <select className="input" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status"><option value="">All doctors</option><option value="missed">Not called on</option><option value="behind">Behind target</option><option value="met">Target met</option></select>
          <span className="spacer" /><button className="btn" onClick={csv}>Download CSV</button>
        </div>

        {data && data.byClass.length > 0 && <div className="pad"><h3>By class</h3>
          <div className="table-wrap"><table className="grid"><thead><tr><th>Class</th><th className="r">Doctors</th><th className="r">Covered</th><th className="r">Not called</th><th className="r">Calls</th><th>Frequency</th></tr></thead>
            <tbody>{data.byClass.map((c) => <tr key={c.class}><td><strong>{c.class}</strong></td><td className="num r">{c.doctors}</td><td className="num r">{c.covered} ({c.coveragePct}%)</td><td className="num r">{c.missed}</td><td className="num r">{c.achievedCalls}/{c.requiredCalls}</td><td style={{ minWidth: 120 }}><Bar pct={c.frequencyPct} /> <small>{c.frequencyPct}%</small></td></tr>)}</tbody></table></div></div>}

        {manager && data && data.byRep.length > 1 && <div className="pad"><h3>By rep</h3>
          <div className="table-wrap"><table className="grid"><thead><tr><th>Rep</th><th className="r">Doctors</th><th className="r">Covered</th><th className="r">Not called</th><th className="r">Behind</th><th className="r">Calls</th><th>Frequency</th></tr></thead>
            <tbody>{data.byRep.map((r) => <tr key={r.userId}><td>{r.name}</td><td className="num r">{r.doctors}</td><td className="num r">{r.coveragePct}%</td><td className="num r">{r.missed}</td><td className="num r">{r.behind}</td><td className="num r">{r.achievedCalls}/{r.requiredCalls}</td><td style={{ minWidth: 120 }}><Bar pct={r.frequencyPct} /> <small>{r.frequencyPct}%</small></td></tr>)}</tbody></table></div></div>}

        <div className="pad"><h3>Doctors</h3></div>
        {data && data.doctors.length === 0 ? <Empty title="No doctors match" text={status === 'missed' ? 'Every doctor with a target has been called on this month.' : 'Nothing matches these filters.'} /> : (
          <div className="table-wrap"><table className="grid"><thead><tr><th>Doctor</th><th>Rep</th><th>Class</th><th className="r">Calls</th><th>Status</th><th>Last call</th></tr></thead>
            <tbody>{(data?.doctors ?? []).map((d) => <tr key={`${d.userId}-${d.doctorId}`}><td><strong>{d.doctorName}</strong><div className="muted">{[d.speciality, d.area].filter(Boolean).join(' · ')}</div></td><td>{d.userName}</td><td>{d.class}</td><td className="num r">{d.done}/{d.required}</td>
              <td><span className={`tag ${d.status === 'met' ? 'approved' : d.status === 'behind' ? 'pending' : 'rejected'}`}>{d.status === 'met' ? 'Target met' : d.status === 'behind' ? (d.behindPace ? 'Behind pace' : 'In progress') : 'Not called on'}</span></td><td>{d.lastVisit ? prettyDate(d.lastVisit) : 'Never'}</td></tr>)}</tbody></table></div>)}
      </section>

      <section className="panel pad">
        <h2>Calls needed per month</h2>
        <p className="muted">Set by class. A doctor's own number (under Doctors) overrides it; 0 means no target.</p>
        {!edit ? <>
          <p>{(freq ?? []).map((f) => `Class ${f.category}: ${f.visitsPerMonth}`).join(' · ')}</p>
          {me?.user.role === 'admin' && <button className="btn" onClick={() => setEdit(freq ?? [])}>Change</button>}
        </> : <>
          {edit.map((f, i) => <div key={i} className="row" style={{ marginBottom: 8 }}>
            <input className="input" value={f.category} maxLength={40} aria-label="Class" onChange={(e) => setEdit(edit.map((x, n) => (n === i ? { ...x, category: e.target.value } : x)))} />
            <input className="input" type="number" min={0} max={31} value={f.visitsPerMonth} aria-label="Calls per month" onChange={(e) => setEdit(edit.map((x, n) => (n === i ? { ...x, visitsPerMonth: Number(e.target.value) } : x)))} />
            <button className="btn quiet danger" onClick={() => setEdit(edit.filter((_, n) => n !== i))}>Remove</button></div>)}
          <div className="visit-actions"><button className="btn" onClick={() => setEdit([...edit, { category: '', visitsPerMonth: 1 }])}>+ Add class</button><button className="btn primary" onClick={saveFreq}>Save</button><button className="btn quiet" onClick={() => setEdit(null)}>Cancel</button></div>
        </>}
      </section>
    </>
  );
}
