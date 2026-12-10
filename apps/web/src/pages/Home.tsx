import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { IoCallOutline, IoMedkitOutline, IoCalendarOutline, IoBarChartOutline, IoPeopleOutline, IoCheckmarkCircleOutline, IoAlertCircleOutline, IoLogInOutline, IoLogOutOutline, IoTodayOutline } from 'react-icons/io5';
import { api } from '../api';
import { useAuth } from '../auth';
import { Modal, errMsg, useToast } from '../components/ui';
import { ClockInDialog, quickPosition } from '../components/ClockIn';
import { Dashboard as SetupChecklist } from './Dashboard';
import { inr } from './fieldKit';
import { AndroidAppCard } from '../components/AndroidApp';

type Kpis = { totalCalls: number; daysWorked: number; totalDoctors: number; callAverage: number; targetValue: number; achievedValue: number };
type TeamRow = Kpis & { id: number; name: string; role: string; designation: string | null; present: boolean; workType: string | null; clockInAt: string | null; clockOutAt: string | null; today: { planned: number; reported: number } };
export type HomeData = {
  today: string; month: string; role: string;
  attendance: { workType: string; fieldDay: boolean; clockInAt: string; clockOutAt: string | null; distanceKm: number; autoClockedOut: boolean } | null;
  kpis: Kpis;
  compliance: { daysWorked: number; totalWorkingDays: number; effectiveWorkingDays: number; holidays: { date: string; title: string }[] };
  targets: { product: string; targetQty: number; targetValue: number; achievedQty: number; achievedValue: number }[];
  dcrGaps: { doctorId: number; name: string; category: string | null; area: string | null }[];
  rcpa: { noChemist: string[]; pending: string[] };
  team?: TeamRow[];
};

const hhmm = (dt: string | null) => (dt ? dt.slice(11, 16) : '–');
const greeting = () => { const h = Number(new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit' })); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };
const pct = (a: number, b: number) => (b > 0 ? Math.min(100, Math.round((a / b) * 100)) : 0);
const once = (key: string) => { try { if (sessionStorage.getItem(key)) return false; sessionStorage.setItem(key, '1'); return true; } catch { return true; } };

function Stat({ label, value, icon: Icon, tone }: { label: string; value: string | number; icon: typeof IoCallOutline; tone?: 'warn' | 'ok' | 'bad' }) {
  return <div className={`stat kpi${tone ? ` ${tone}` : ''}`}><span className="muted"><Icon aria-hidden /> {label}</span><strong>{value}</strong></div>;
}

/** Clock-in card: the work-type dialog to clock in, clock-out with distance travelled. */
function AttendanceCard({ data, title, onChange }: { data: HomeData; title: string; onChange: () => void }) {
  const toast = useToast();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const a = data.attendance;
  async function clockOut() {
    setBusy(true);
    try { const r = await api<{ totalDistanceKm: number }>('/attendance/clock-out', { json: await quickPosition() }); toast(`Clocked out · ${r.totalDistanceKm} km travelled`); onChange(); }
    catch (e) { toast(errMsg(e), true); } finally { setBusy(false); }
  }
  const status = !a ? 'Not clocked in' : a.clockOutAt ? (a.autoClockedOut ? 'Auto clocked out at 11 PM' : 'Clocked out') : 'Clocked in';
  return (
    <section className="panel pad home-card">
      <header><h2>{title}</h2><span className={`tag ${!a ? 'off' : a.clockOutAt ? '' : 'approved'}`}>{status}</span></header>
      {a ? (
        <dl className="facts compact">
          <div><dt>Work type</dt><dd>{a.workType} <span className="muted">· {a.fieldDay ? 'field day' : 'non-field day'}</span></dd></div>
          <div><dt>In</dt><dd className="num">{hhmm(a.clockInAt)}</dd></div>
          {a.clockOutAt && <div><dt>Out</dt><dd className="num">{hhmm(a.clockOutAt)} · {a.distanceKm} km</dd></div>}
        </dl>
      ) : <p className="muted">Clock in when you start work. Your location is tracked until you clock out; you are clocked out automatically at 11 PM.</p>}
      <div className="card-actions">
        {!a && <button className="btn primary big" onClick={() => setAsking(true)}><IoLogInOutline /> Clock in</button>}
        {a && !a.clockOutAt && <button className="btn danger big" disabled={busy} onClick={clockOut}><IoLogOutOutline /> {busy ? 'Clocking out…' : 'Clock out'}</button>}
      </div>
      {asking && <ClockInDialog onClose={() => setAsking(false)} onDone={() => { setAsking(false); onChange(); }} />}
    </section>
  );
}

function TargetsCard({ data }: { data: HomeData }) {
  const t = data.targets;
  const tv = t.reduce((s, x) => s + x.targetValue, 0), av = t.reduce((s, x) => s + x.achievedValue, 0);
  return (
    <section className="panel home-card">
      <header className="pad"><h2>Sales targets</h2><Link to="/targets" className="btn quiet">Open</Link></header>
      {!t.length ? <p className="muted pad" style={{ paddingTop: 0 }}>No targets set for this month.</p> : (
        <>
          <div className="pad" style={{ paddingTop: 0 }}>
            <div className="big-figure"><strong>{inr(av)}</strong><span className="muted"> of {inr(tv)} · {pct(av, tv)}%</span></div>
            <div className="meter"><i style={{ width: `${pct(av, tv)}%` }} /></div>
          </div>
          <div className="table-wrap"><table className="grid"><thead><tr><th>Product</th><th className="r">Target qty</th><th className="r">Achieved qty</th><th className="r">Achieved</th></tr></thead>
            <tbody>{t.map((x) => <tr key={x.product}><td><strong>{x.product}</strong></td><td className="num r">{x.targetQty}</td><td className="num r">{x.achievedQty}</td><td className="num r">{pct(x.achievedValue, x.targetValue)}%</td></tr>)}</tbody></table></div>
        </>
      )}
    </section>
  );
}

function ComplianceCard({ data }: { data: HomeData }) {
  const c = data.compliance;
  return (
    <section className="panel pad home-card">
      <header><h2>Compliance</h2><Link to="/compliance" className="btn quiet">Report</Link></header>
      <div className="big-figure"><strong>{c.daysWorked}</strong><span className="muted"> of {c.effectiveWorkingDays} working days</span></div>
      <div className="meter"><i style={{ width: `${pct(c.daysWorked, c.effectiveWorkingDays)}%` }} /></div>
      <p className="muted" style={{ fontSize: 13, marginTop: 8 }}>Monday to Saturday{c.holidays.length ? `, less ${c.holidays.length} holiday${c.holidays.length === 1 ? '' : 's'}` : ''}. A day counts when at least one call is reported.</p>
    </section>
  );
}

function TodayCard({ data }: { data: HomeData }) {
  const planned = data.dcrGaps.length;
  return (
    <section className="panel pad home-card">
      <header><h2>Today's calls</h2></header>
      {planned ? <p><strong>{planned}</strong> planned doctor{planned === 1 ? '' : 's'} still to report.</p> : <p className="muted">Nothing pending on today's plan.</p>}
      <div className="card-actions"><Link to="/day" className="btn primary"><IoTodayOutline /> Open my day</Link></div>
    </section>
  );
}

/** Cipher2.0 pop-ups on the home screen: missed doctor visits today, then RCPA due. Shown once per sign-in session per day. */
function Reminders({ data, rcpaOn }: { data: HomeData; rcpaOn: boolean }) {
  const nav = useNavigate();
  const [which, setWhich] = useState<'gaps' | 'rcpa' | null>(null);
  useEffect(() => {
    const afternoon = Number(new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit' })) >= 14;
    if (afternoon && data.dcrGaps.length && once(`dose.gaps.${data.today}`)) setWhich('gaps');
    else if (rcpaOn && (data.rcpa.noChemist.length || data.rcpa.pending.length) && once(`dose.rcpa.${data.today}`)) setWhich('rcpa');
  }, [data, rcpaOn]);
  // RCPA is a Growth feature: no RCPA reminder on Starter.
  const next = () => setWhich(which === 'gaps' && rcpaOn && (data.rcpa.noChemist.length || data.rcpa.pending.length) && once(`dose.rcpa.${data.today}`) ? 'rcpa' : null);
  if (which === 'gaps') {
    const n = data.dcrGaps.length;
    return (
      <Modal title={n === 1 ? 'Missed doctor visit' : `${n} missed doctor visits`} onClose={next} footer={<button className="btn" onClick={next}>Remind me later</button>}>
        <p className="muted" style={{ marginBottom: 10 }}>These were planned for today but haven't been reported yet:</p>
        <ul className="plain-list">{data.dcrGaps.map((g) => (
          <li key={g.doctorId}><div><strong>{g.name}</strong><div className="muted">{[g.category, g.area].filter(Boolean).join(' · ') || 'No category'}</div></div>
            <button className="btn soft" onClick={() => nav(`/visit/${g.doctorId}`)}>Report now</button></li>))}</ul>
      </Modal>
    );
  }
  if (which === 'rcpa') {
    const total = data.rcpa.noChemist.length + data.rcpa.pending.length;
    return (
      <Modal title={total === 1 ? 'RCPA pending' : `RCPA pending (${total})`} onClose={() => setWhich(null)}
        footer={<><button className="btn" onClick={() => setWhich(null)}>Later</button><button className="btn primary" onClick={() => nav('/rcpa')}>Do it now</button></>}>
        {data.rcpa.noChemist.length > 0 && <><h3 className="mini-h">No chemist linked</h3><ul className="plain-list">{data.rcpa.noChemist.map((d) => <li key={d}><div><strong>{d}</strong><div className="muted">Add the chemist first</div></div></li>)}</ul></>}
        {data.rcpa.pending.length > 0 && <><h3 className="mini-h">RCPA not submitted today</h3><ul className="plain-list">{data.rcpa.pending.map((d) => <li key={d}><div><strong>{d}</strong><div className="muted">Chemist linked, RCPA due today</div></div></li>)}</ul></>}
      </Modal>
    );
  }
  return null;
}

/** The team block managers and admin see (Cipher2.0's manager dashboard). */
function Team({ data }: { data: HomeData }) {
  const team = data.team ?? [];
  const present = team.filter((t) => t.present).length;
  const calls = team.reduce((s, t) => s + t.totalCalls, 0);
  const docs = team.reduce((s, t) => s + t.totalDoctors, 0);
  const days = team.reduce((s, t) => s + t.daysWorked, 0);
  const tv = team.reduce((s, t) => s + t.targetValue, 0), av = team.reduce((s, t) => s + t.achievedValue, 0);
  if (!team.length) return <section className="panel"><div className="empty"><h2>No team yet</h2><p className="muted">People who report to you appear here.</p></div></section>;
  return (
    <>
      <div className="stats home-stats">
        <Stat label="Team size" value={team.length} icon={IoPeopleOutline} />
        <Stat label="Present today" value={present} icon={IoCheckmarkCircleOutline} tone="ok" />
        <Stat label="Absent" value={team.length - present} icon={IoAlertCircleOutline} tone={team.length - present ? 'bad' : undefined} />
        <Stat label="Total calls" value={calls} icon={IoCallOutline} />
        <Stat label="Doctors" value={docs} icon={IoMedkitOutline} />
        <Stat label="Call average" value={days ? (calls / days).toFixed(1) : '0'} icon={IoBarChartOutline} />
      </div>
      <div className="home-grid">
        <section className="panel home-card">
          <header className="pad"><h2>Team attendance today</h2><Link to="/attendance" className="btn quiet">All</Link></header>
          <div className="table-wrap"><table className="grid"><thead><tr><th>Person</th><th>Status</th><th>Work type</th><th className="r">Calls today</th></tr></thead>
            <tbody>{team.map((t) => <tr key={t.id}><td><Link to={`/day?user=${t.id}`}><strong>{t.name}</strong></Link></td>
              <td>{t.present ? <span className="tag approved">In {hhmm(t.clockInAt)}{t.clockOutAt ? ` – ${hhmm(t.clockOutAt)}` : ''}</span> : <span className="tag rejected">Absent</span>}</td>
              <td>{t.workType ?? '–'}</td><td className="num r">{t.today.reported}/{t.today.planned}</td></tr>)}</tbody></table></div>
        </section>
        <section className="panel home-card">
          <header className="pad"><h2>Team sales</h2><span className="muted num">{inr(av)} of {inr(tv)}</span></header>
          <div className="table-wrap"><table className="grid"><thead><tr><th>Person</th><th className="r">Target</th><th className="r">Achieved</th><th className="r">%</th></tr></thead>
            <tbody>{team.map((t) => <tr key={t.id}><td><strong>{t.name}</strong></td><td className="num r">{inr(t.targetValue)}</td><td className="num r">{inr(t.achievedValue)}</td><td className="num r">{pct(t.achievedValue, t.targetValue)}%</td></tr>)}</tbody></table></div>
        </section>
        <section className="panel home-card wide">
          <header className="pad"><h2>Compliance this month</h2><Link to="/compliance" className="btn quiet">Report</Link></header>
          <div className="table-wrap"><table className="grid"><thead><tr><th>Person</th><th className="r">Calls</th><th className="r">Call avg</th><th className="r">Days worked</th><th className="r">Doctors</th><th /></tr></thead>
            <tbody>{team.map((t) => <tr key={t.id}><td><strong>{t.name}</strong></td><td className="num r">{t.totalCalls}</td><td className="num r">{t.callAverage}</td><td className="num r">{t.daysWorked} / {data.compliance.effectiveWorkingDays}</td><td className="num r">{t.totalDoctors}</td>
              <td className="r"><Link className="btn quiet" to={`/compliance?user=${t.id}`}>Details</Link></td></tr>)}</tbody></table></div>
        </section>
      </div>
    </>
  );
}

export function Home() {
  const { me } = useAuth();
  const toast = useToast();
  const [data, setData] = useState<HomeData | null>(null);
  const load = useCallback(() => { api<HomeData>('/home').then(setData).catch((e) => toast(errMsg(e), true)); }, [toast]);
  useEffect(() => { load(); }, [load]);
  if (!me) return null;
  const role = me.user.role;
  if (role === 'admin') {
    return (
      <>
        <SetupChecklist />
        {data && <><h2 className="section-h">Your team today</h2><Team data={data} /></>}
        <div className="home-grid"><AndroidAppCard /></div>
      </>
    );
  }
  const first = (me.user.full_name || me.user.username).split(' ')[0];
  const day = new Date().toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
  const a = data?.attendance;
  return (
    <>
      <div className="page-head">
        <div><h1>{greeting()}, {first}</h1><p>{({ L3: 'Regional manager', L2: 'Area manager', L1: 'Field executive' } as Record<string, string>)[role]} · {day}</p></div>
        {data && <span className={`tag ${!a ? 'off' : a.clockOutAt ? '' : 'approved'}`}>{!a ? 'Not clocked in' : a.clockOutAt ? 'Clocked out' : 'Clocked in'}</span>}
      </div>
      {!data ? <p className="muted">Loading…</p> : (
        <>
          <Reminders data={data} rcpaOn={!!me?.addons?.includes('insights')} />
          {role === 'L1' ? (
            <>
              <div className="stats home-stats">
                <Stat label="Total calls" value={data.kpis.totalCalls} icon={IoCallOutline} />
                <Stat label="Doctors" value={data.kpis.totalDoctors} icon={IoMedkitOutline} />
                <Stat label="Days worked" value={data.kpis.daysWorked} icon={IoCalendarOutline} />
                <Stat label="Call average" value={data.kpis.callAverage} icon={IoBarChartOutline} />
              </div>
              <div className="home-grid">
                <div className="home-col"><AttendanceCard data={data} title="Today's attendance" onChange={load} /><TodayCard data={data} /><ComplianceCard data={data} /><AndroidAppCard /></div>
                <div className="home-col"><TargetsCard data={data} /></div>
              </div>
            </>
          ) : (
            <>
              <div className="home-grid">
                <div className="home-col"><AttendanceCard data={data} title="My attendance" onChange={load} /></div>
                <div className="home-col"><TodayCard data={data} /><AndroidAppCard /></div>
              </div>
              <Team data={data} />
            </>
          )}
        </>
      )}
    </>
  );
}
