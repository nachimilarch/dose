import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { IoCheckmarkCircle, IoLocationOutline, IoPlayOutline } from 'react-icons/io5';
import { api } from '../api';
import { useAuth } from '../auth';
import { errMsg, useToast } from '../components/ui';
import { Empty, isoDay, prettyDate, usePeople } from './fieldKit';
import { prefetchDay, useQueue } from '../offline';

export type DayItem = { queued?: boolean; planId: number | null; doctorId: number; name: string; category: string | null; speciality: string | null; area: string | null; hasLocation: boolean; reported: boolean; visitId: number | null; visitTime: string | null; distanceM: number | null };
export type Day = { date: string; userId: number; today: string; radiusM: number; planned: DayItem[]; unplanned: DayItem[]; counts: { planned: number; reported: number; pending: number; unplanned: number } };
type Doc = { id: number; name: string; category: string | null; speciality: string | null; area: string | null; latitude: string | null };

/** The four steps of a doctor call, as in Cipher2.0. Shown on My day and at the top of a visit. */
export const FLOW = ['Plan', 'Detail', 'Location check', 'Report'] as const;
export function FlowSteps({ at }: { at?: number }) {
  return (
    <ol className="flow-steps" aria-label="Doctor call steps">
      {FLOW.map((s, i) => <li key={s} className={at == null ? '' : i < at ? 'done' : i === at ? 'on' : ''}><b>{i + 1}</b>{s}</li>)}
    </ol>
  );
}

const hhmm = (t: string | null) => (t ? t.slice(0, 5) : '');
const who = (d: { speciality: string | null; category: string | null; area: string | null }) => [d.speciality, d.category, d.area].filter(Boolean).join(' · ');

export function MyDay() {
  const { me } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const manager = me?.user.role !== 'L1';
  const people = usePeople(manager);
  const date = params.get('date') || isoDay(new Date());
  const userId = params.get('user') || '';
  const [tab, setTab] = useState<'planned' | 'all'>('planned');
  const [dayRaw, setDay] = useState<Day | null>(null);
  const queued = useQueue(me?.user.id).filter((q) => q.path === '/visits');
  // Calls saved on the phone while offline count as reported (waiting to upload).
  const day = useMemo<Day | null>(() => {
    if (!dayRaw) return dayRaw;
    const waiting = new Set(queued.map((q) => q.doctorId));
    const planned = dayRaw.planned.map((p) => (!p.reported && waiting.has(p.doctorId) && dayRaw.date === dayRaw.today ? { ...p, reported: true, queued: true } : p));
    return { ...dayRaw, planned, counts: { ...dayRaw.counts, reported: planned.filter((p) => p.reported).length, pending: planned.filter((p) => !p.reported).length } };
  }, [dayRaw, queued.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: string, v: string) => setParams((p) => { const n = new URLSearchParams(p); if (v) n.set(k, v); else n.delete(k); return n; }, { replace: true });

  const load = useCallback(() => {
    const q = new URLSearchParams({ date });
    if (userId) q.set('userId', userId);
    api<Day>(`/field/day?${q}`).then(setDay).catch((e) => toast(errMsg(e), true));
  }, [date, userId, toast]);
  useEffect(() => { load(); }, [load]);
  // Today's doctors and slides are saved on the phone, so a rep can work through a dead zone.
  useEffect(() => { if (dayRaw && dayRaw.date === dayRaw.today && dayRaw.userId === me?.user.id) prefetchDay(dayRaw.planned.filter((p) => !p.reported).map((p) => p.doctorId)); }, [dayRaw?.date, dayRaw?.planned.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const mine = !userId || Number(userId) === me?.user.id;
  const theirName = people.find((p) => String(p.id) === userId)?.full_name;
  const isToday = day ? date === day.today : false;
  const canPlan = mine && day ? date >= day.today : false;
  const next = day?.planned.find((p) => !p.reported);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{mine ? 'My day' : 'Team member’s day'}</h1>
          <p>{isToday ? 'Today' : prettyDate(date)}. Plan your doctors, detail, check in at the clinic, report.</p>
        </div>
        {mine && isToday && next && <button className="btn primary" onClick={() => nav(`/visit/${next.doctorId}`)}><IoPlayOutline /> Next call: {next.name}</button>}
      </div>

      <FlowSteps />

      {day && (
        <div className="stats day-stats" role="group" aria-label="Day summary">
          <div className="stat"><span className="muted">Planned</span><strong>{day.counts.planned}</strong></div>
          <div className="stat"><span className="muted">Reported</span><strong style={{ color: 'var(--teal-ink)' }}>{day.counts.reported}</strong></div>
          <div className={`stat${day.counts.pending && date < day.today ? ' warn' : ''}`}><span className="muted">Pending</span><strong>{day.counts.pending}</strong></div>
          <div className="stat"><span className="muted">Unplanned calls</span><strong>{day.counts.unplanned}</strong></div>
        </div>
      )}

      <section className="panel">
        <div className="toolbar">
          <input className="input" type="date" value={date} onChange={(e) => set('date', e.target.value)} aria-label="Day" style={{ width: 'auto' }} />
          {manager && people.length > 0 && (
            <select className="input" value={userId} onChange={(e) => { set('user', e.target.value); setTab('planned'); }} aria-label="Whose day">
              <option value="">My own day</option>
              {people.filter((p) => p.id !== me?.user.id).map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
            </select>
          )}
          <span className="spacer" />
          {mine && (
            <div className="seg" role="tablist">
              <button role="tab" aria-selected={tab === 'planned'} className={tab === 'planned' ? 'on' : ''} onClick={() => setTab('planned')}>Planned{day ? ` (${day.counts.planned})` : ''}</button>
              <button role="tab" aria-selected={tab === 'all'} className={tab === 'all' ? 'on' : ''} onClick={() => setTab('all')}>All my doctors</button>
            </div>
          )}
        </div>
        {tab === 'planned' || !mine
          ? <PlannedList day={day} mine={mine} isToday={isToday} onPlanMore={canPlan ? () => setTab('all') : undefined} />
          : <AllDoctors date={date} canPlan={canPlan} planned={new Set(day?.planned.map((p) => p.doctorId))} onAdded={() => { setTab('planned'); load(); }} />}
      </section>

      {day && day.unplanned.length > 0 && (
        <section className="panel">
          <div className="pad"><h2>Reported without a plan</h2><p className="muted">Calls made on this day to doctors that were not on the plan.</p></div>
          <div className="table-wrap"><table className="grid"><thead><tr><th>Doctor</th><th>Reported</th><th>From clinic</th></tr></thead>
            <tbody>{day.unplanned.map((d) => <tr key={d.doctorId}><td><strong>{d.name}</strong><div className="muted">{who(d)}</div></td><td>{hhmm(d.visitTime)}</td><td className="num">{d.distanceM != null ? `${d.distanceM} m` : '–'}</td></tr>)}</tbody></table></div>
        </section>
      )}
    </>
  );
}

function PlannedList({ day, mine, isToday, onPlanMore }: { day: Day | null; mine: boolean; isToday: boolean; onPlanMore?: () => void }) {
  const nav = useNavigate();
  if (!day) return null;
  if (!day.planned.length) {
    return (
      <div className="empty">
        <h2>No doctors planned for {isToday ? 'today' : prettyDate(day.date)}</h2>
        <p className="muted">{mine ? 'Pick the doctors you intend to visit. Each one then goes through detailing, a location check at the clinic, and the report.' : 'Nothing was planned for this day.'}</p>
        {onPlanMore && <button className="btn primary" onClick={onPlanMore}>Plan doctors</button>}
      </div>
    );
  }
  return (
    <div className="table-wrap">
      <table className="grid day-list">
        <thead><tr><th>Doctor</th><th>Clinic location</th><th>Status</th><th /></tr></thead>
        <tbody>{day.planned.map((d) => (
          <tr key={d.doctorId}>
            <td><strong>{d.name}</strong><div className="muted">{who(d) || '–'}</div></td>
            <td>{d.hasLocation ? <span className="tag approved">Pinned</span> : <span className="tag off">Set on first visit</span>}</td>
            <td>{d.reported
              ? (d.queued ? <span className="tag pending">Saved offline · waiting to upload</span> : <span className="tag approved">Reported {hhmm(d.visitTime)}{d.distanceM != null ? ` · ${d.distanceM} m` : ''}</span>)
              : <span className="tag pending">Pending</span>}</td>
            <td className="r">
              {mine && isToday && !d.reported && <button className="btn primary" onClick={() => nav(`/visit/${d.doctorId}`)}><IoPlayOutline /> Start call</button>}
              {d.reported && <IoCheckmarkCircle size={22} color="var(--teal)" aria-label="Reported" />}
            </td>
          </tr>
        ))}</tbody>
      </table>
      {mine && !isToday && day.counts.pending > 0 && day.date > day.today && <p className="muted pad" style={{ fontSize: 13 }}>Calls can be started on the day itself.</p>}
      {onPlanMore && <div className="pad" style={{ paddingTop: 0 }}><button className="btn quiet" onClick={onPlanMore}>+ Plan more doctors</button></div>}
    </div>
  );
}

function AllDoctors({ date, canPlan, planned, onAdded }: { date: string; canPlan: boolean; planned: Set<number>; onAdded: () => void }) {
  const toast = useToast();
  const { me } = useAuth();
  const [docs, setDocs] = useState<Doc[] | null>(null);
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  // Managers plan joint calls too (Cipher2.0): browse a team member's doctors and add them to their own plan.
  const manager = me?.user.role !== 'L1';
  const people = usePeople(manager);
  const [of, setOf] = useState('');
  useEffect(() => { setDocs(null); api<Doc[]>(of ? `/doctors?userId=${of}` : '/doctors?mine=1').then(setDocs).catch((e) => toast(errMsg(e), true)); }, [toast, of]);
  const shown = useMemo(() => (docs ?? []).filter((d) => `${d.name} ${d.area ?? ''} ${d.speciality ?? ''}`.toLowerCase().includes(q.toLowerCase())), [docs, q]);
  const toggle = (id: number) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  async function add() {
    setBusy(true);
    try {
      const r = await api<{ added: number }>('/plans', { json: { date, doctorIds: [...picked] } });
      toast(`${r.added} doctor${r.added === 1 ? '' : 's'} added to the plan`); setPicked(new Set()); onAdded();
    } catch (e) { toast(errMsg(e), true); } finally { setBusy(false); }
  }
  const picker = manager && people.length > 1 && (
    <select className="input" value={of} onChange={(e) => { setOf(e.target.value); setPicked(new Set()); }} aria-label="Whose doctor list" style={{ width: 'auto' }}>
      <option value="">My own list</option>
      {people.filter((p) => p.id !== me?.user.id).map((p) => <option key={p.id} value={p.id}>{p.full_name}'s doctors (joint call)</option>)}
    </select>
  );
  if (!docs) return null;
  if (!docs.length) return <><div className="toolbar" style={{ borderBottom: 0 }}>{picker}</div><Empty title={of ? 'No doctors on this list' : 'No doctors on your list'} text="Add doctors under Masters → Doctors, or ask your manager to assign them." /></>;
  return (
    <>
      {of && <p className="banner" style={{ margin: '12px 14px 0' }}>Joint calls: these doctors go on <strong>your</strong> plan and are reported under your name, as joint work with the rep.</p>}
      <div className="toolbar" style={{ borderBottom: 0 }}>
        {picker}
        <input className="input" placeholder="Search name, speciality or area" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search doctors" />
        <span className="spacer" />
        {canPlan
          ? <button className="btn primary" disabled={busy || !picked.size} onClick={add}>Add {picked.size || ''} to {date === isoDay(new Date()) ? 'today' : prettyDate(date)}</button>
          : <span className="muted">Pick today or a later date to plan.</span>}
      </div>
      <div className="table-wrap">
        <table className="grid">
          <thead><tr><th style={{ width: 44 }}><span className="sr">Select</span></th><th>Doctor</th><th>Clinic location</th><th /></tr></thead>
          <tbody>{shown.map((d) => {
            const on = planned.has(d.id);
            return (
              <tr key={d.id} onClick={() => canPlan && !on && toggle(d.id)} style={{ cursor: canPlan && !on ? 'pointer' : undefined }}>
                <td><input type="checkbox" checked={on || picked.has(d.id)} disabled={on || !canPlan} onChange={() => toggle(d.id)} onClick={(e) => e.stopPropagation()} aria-label={`Plan ${d.name}`} /></td>
                <td><strong>{d.name}</strong><div className="muted">{who(d) || '–'}</div></td>
                <td>{d.latitude != null ? <span className="tag approved">Pinned</span> : <span className="tag off">Not yet</span>}</td>
                <td className="r">{on ? <span className="tag">Planned</span> : date === isoDay(new Date()) && <Link className="btn quiet" to={`/visit/${d.id}`} onClick={(e) => e.stopPropagation()} title="Call without planning"><IoLocationOutline /> Call now</Link>}</td>
              </tr>
            );
          })}</tbody>
        </table>
      </div>
    </>
  );
}
