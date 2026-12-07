import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { errMsg, useToast } from '../components/ui';
import { Empty, isoDay, prettyDate, usePeople } from './fieldKit';

type Doc = { doctorId: number; name: string; category: string | null; speciality: string | null; area: string | null; visitCount: number; dates: string[] };
type Report = {
  person: { id: number; name: string; role: string; designation: string | null }; month: string;
  totalCalls: number; daysWorked: number; totalDoctors: number; callAverage: number;
  totalWorkingDays: number; effectiveWorkingDays: number; holidayCount: number; holidays: { date: string; title: string }[];
  coveragePct: number | null; metDoctors: Doc[]; neverMetDoctors: Doc[];
};
const monthLabel = (m: string) => new Date(`${m}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
const shift = (m: string, n: number) => { const [y, mo] = m.split('-').map(Number); const d = new Date(Date.UTC(y, mo - 1 + n, 1)); return d.toISOString().slice(0, 7); };
const dd = (s: string) => s.slice(8, 10);

/** Cipher2.0's compliance report: coverage of the doctor list, days worked against working days, call average. */
export function Compliance() {
  const { me } = useAuth();
  const toast = useToast();
  const manager = me?.user.role !== 'L1';
  const people = usePeople(manager);
  const [params, setParams] = useSearchParams();
  const [month, setMonth] = useState(isoDay(new Date()).slice(0, 7));
  const userId = params.get('user') || '';
  const [r, setR] = useState<Report | null>(null);
  const [tab, setTab] = useState<'met' | 'never'>('met');
  useEffect(() => {
    const q = new URLSearchParams({ month }); if (userId) q.set('userId', userId);
    setR(null);
    api<Report>(`/compliance?${q}`).then(setR).catch((e) => toast(errMsg(e), true));
  }, [month, userId, toast]);
  const thisMonth = isoDay(new Date()).slice(0, 7);
  return (
    <>
      <div className="page-head">
        <div><h1>Compliance</h1><p>{r ? `${r.person.name} · ` : ''}{monthLabel(month)} · doctor coverage and visits</p></div>
        <div className="month-switch" role="group" aria-label="Month">
          <button className="btn" onClick={() => setMonth(shift(month, -1))} aria-label="Previous month">‹</button>
          <strong>{monthLabel(month)}</strong>
          <button className="btn" onClick={() => setMonth(shift(month, 1))} disabled={month >= thisMonth} aria-label="Next month">›</button>
        </div>
      </div>
      {manager && people.length > 0 && (
        <div className="toolbar bare">
          <select className="input" value={userId} onChange={(e) => setParams(e.target.value ? { user: e.target.value } : {}, { replace: true })} aria-label="Whose report">
            <option value="">My own report</option>
            {people.filter((p) => p.id !== me?.user.id).map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
          </select>
        </div>
      )}
      {r && (
        <>
          <div className="stats">
            <div className="stat"><span className="muted">Total calls</span><strong>{r.totalCalls}</strong></div>
            <div className="stat"><span className="muted">Call average</span><strong>{r.callAverage}</strong></div>
            <div className="stat"><span className="muted">Days worked</span><strong>{r.daysWorked}<small className="muted"> / {r.effectiveWorkingDays}</small></strong></div>
            <div className="stat"><span className="muted">Doctors met</span><strong>{r.metDoctors.length}<small className="muted"> / {r.totalDoctors}</small></strong></div>
            <div className={`stat${r.neverMetDoctors.length ? ' warn' : ''}`}><span className="muted">Never met</span><strong>{r.neverMetDoctors.length}</strong></div>
            <div className="stat"><span className="muted">Coverage</span><strong>{r.coveragePct ?? 0}%</strong></div>
          </div>
          <p className="muted" style={{ margin: '-8px 0 16px', fontSize: 13 }}>
            {r.totalWorkingDays} working days (Monday to Saturday){r.holidayCount ? `, less ${r.holidayCount} holiday${r.holidayCount === 1 ? '' : 's'}: ${r.holidays.map((h) => `${h.title} (${prettyDate(h.date)})`).join(', ')}` : ''}.
          </p>
          <section className="panel">
            <div className="toolbar">
              <div className="seg" role="tablist">
                <button role="tab" aria-selected={tab === 'met'} className={tab === 'met' ? 'on' : ''} onClick={() => setTab('met')}>Met ({r.metDoctors.length})</button>
                <button role="tab" aria-selected={tab === 'never'} className={tab === 'never' ? 'on' : ''} onClick={() => setTab('never')}>Never met ({r.neverMetDoctors.length})</button>
              </div>
            </div>
            {(tab === 'met' ? r.metDoctors : r.neverMetDoctors).length === 0
              ? <Empty title={tab === 'met' ? 'No doctors met this month' : 'Every doctor on the list was met'} text={tab === 'met' ? 'Calls reported this month appear here.' : 'Full coverage this month.'} />
              : (
                <div className="table-wrap"><table className="grid"><thead><tr><th>Doctor</th><th>Category</th><th>Area</th>{tab === 'met' && <><th className="r">Visits</th><th>Dates</th></>}</tr></thead>
                  <tbody>{(tab === 'met' ? r.metDoctors : r.neverMetDoctors).map((d) => (
                    <tr key={d.doctorId}><td><strong>{d.name}</strong></td><td>{[d.speciality, d.category].filter(Boolean).join(' · ') || '–'}</td><td>{d.area ?? '–'}</td>
                      {tab === 'met' && <><td className="num r">{d.visitCount}</td><td className="num">{d.dates.map(dd).join(', ')}</td></>}</tr>))}</tbody></table></div>
              )}
          </section>
        </>
      )}
    </>
  );
}
