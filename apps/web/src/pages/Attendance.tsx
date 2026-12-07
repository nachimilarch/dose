import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { errMsg, useToast } from '../components/ui';
import { ClockInDialog } from '../components/ClockIn';
import { DateRange, Empty, PersonSelect, clock, daysAgo, isoDay, prettyDate, usePeople } from './fieldKit';

type Row = { id: number; user_id: number; full_name: string; work_date: string; work_type: string | null; clock_in_at: string | null; clock_out_at: string | null; total_distance_km: string; status: string; auto_clocked_out?: number; clock_in_lat: string | null; clock_in_lng: string | null };

const hours = (a: string | null, b: string | null) => {
  if (!a || !b) return '–';
  const m = Math.round((Date.parse(b.replace(' ', 'T')) - Date.parse(a.replace(' ', 'T'))) / 60000);
  return m < 0 ? '–' : `${Math.floor(m / 60)}h ${m % 60}m`;
};
/** Location is a bonus on the web: never make clocking in wait on a permission prompt. */
async function position(): Promise<{ lat?: number; lng?: number }> {
  try {
    if (!navigator.geolocation || !navigator.permissions) return {};
    if ((await navigator.permissions.query({ name: 'geolocation' })).state !== 'granted') return {};
    return await new Promise((resolve) =>
      navigator.geolocation.getCurrentPosition((p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }), () => resolve({}), { timeout: 4000 }));
  } catch { return {}; }
}

export function Attendance() {
  const { me } = useAuth();
  const toast = useToast();
  const manager = me?.user.role !== 'L1';
  const people = usePeople(manager);
  const [from, setFrom] = useState(daysAgo(14));
  const [to, setTo] = useState(isoDay(new Date()));
  const [userId, setUserId] = useState('');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [today, setToday] = useState<Row | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);

  const load = useCallback(() => {
    const q = new URLSearchParams({ from, to });
    if (userId) q.set('userId', userId);
    api<Row[]>(`/attendance?${q}`).then(setRows).catch((e) => toast(errMsg(e), true));
    api<Row | null>('/attendance/today').then(setToday).catch(() => setToday(null));
  }, [from, to, userId, toast]);
  useEffect(() => { load(); }, [load]);

  async function punch(kind: 'clock-in' | 'clock-out') {
    setBusy(true);
    try {
      const pos = await position();
      const r = await api<{ totalDistanceKm?: number }>(`/attendance/${kind}`, { json: pos });
      toast(kind === 'clock-in' ? 'Clocked in' : `Clocked out · ${r.totalDistanceKm ?? 0} km travelled`);
      load();
    } catch (e) { toast(errMsg(e), true); } finally { setBusy(false); }
  }

  return (
    <>
      <div className="page-head"><div><h1>Attendance</h1><p className="muted">Clock-in with today's work type, clock-out, and distance travelled from GPS. Anyone still clocked in at 11 PM is clocked out automatically.</p></div></div>
      <section className="panel pad today">
        <div>
          <strong>Today</strong>
          <p className="muted" style={{ margin: '4px 0 0' }}>
            {today === undefined ? 'Checking…' : !today ? 'You have not clocked in yet.' : today.clock_out_at ? `Clocked out at ${clock(today.clock_out_at)} · ${today.total_distance_km} km` : `Clocked in at ${clock(today.clock_in_at)} · ${today.work_type ?? ''}`}
          </p>
        </div>
        {today === null && <button className="btn primary" disabled={busy} onClick={() => setAsking(true)}>Clock in</button>}
        {today && !today.clock_out_at && <button className="btn primary" disabled={busy} onClick={() => punch('clock-out')}>Clock out</button>}
      </section>
      {asking && <ClockInDialog onClose={() => setAsking(false)} onDone={() => { setAsking(false); load(); }} />}
      <section className="panel">
        <div className="toolbar"><DateRange from={from} to={to} setFrom={setFrom} setTo={setTo} />{manager && <PersonSelect people={people} value={userId} onChange={setUserId} />}</div>
        {rows && rows.length === 0 ? <Empty title="No attendance in this period" text="Records appear when the team clocks in." /> : (
          <div className="table-wrap"><table className="grid"><thead><tr><th>Date</th><th>Rep</th><th>Type</th><th>In</th><th>Out</th><th>Hours</th><th className="r">Distance</th><th>Status</th></tr></thead>
            <tbody>{(rows ?? []).map((a) => (
              <tr key={a.id}><td>{prettyDate(a.work_date)}</td><td>{a.full_name}</td><td>{a.work_type ?? '–'}</td><td className="num">{clock(a.clock_in_at)}</td><td className="num">{clock(a.clock_out_at)}</td><td className="num">{hours(a.clock_in_at, a.clock_out_at)}</td><td className="num r">{a.total_distance_km} km</td><td><span className="tag">{a.status}</span>{a.auto_clocked_out ? <span className="muted"> · auto 11 PM</span> : null}</td></tr>))}</tbody></table></div>)}
      </section>
    </>
  );
}
