import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { errMsg, useToast } from '../components/ui';
import { Empty, isoDay } from './fieldKit';

type Live = { user_id: number; name: string; clock_in_at: string | null; latitude: number | null; longitude: number | null; recorded_at: string | null; battery_pct: number | null; onDuty: boolean };
type Route = { date: string; attendance: { clock_in_at: string | null; clock_out_at: string | null; total_distance_km: string } | null; points: { lat: number; lng: number; at: string }[]; visits: { time: string | null; doctor: string; lat: number | null; lng: number | null }[] };
const W = 640, H = 360, PAD = 28;

/** A dependency-free plot: positions scaled into a box (no map tiles, so nothing is sent to third parties). Each point links to the real map. */
function Plot({ pts, line, visits }: { pts: { lat: number; lng: number; label?: string }[]; line?: boolean; visits?: { lat: number; lng: number; label: string }[] }) {
  const all = [...pts, ...(visits ?? [])];
  if (!all.length) return null;
  const lats = all.map((p) => p.lat), lngs = all.map((p) => p.lng);
  const minLa = Math.min(...lats), maxLa = Math.max(...lats), minLo = Math.min(...lngs), maxLo = Math.max(...lngs);
  const sx = (lng: number) => PAD + (maxLo === minLo ? (W - 2 * PAD) / 2 : ((lng - minLo) / (maxLo - minLo)) * (W - 2 * PAD));
  const sy = (lat: number) => H - PAD - (maxLa === minLa ? (H - 2 * PAD) / 2 : ((lat - minLa) / (maxLa - minLa)) * (H - 2 * PAD));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Location plot" style={{ width: '100%', background: 'var(--surface-2, #f4f4f8)', borderRadius: 8 }}>
      {line && pts.length > 1 && <polyline fill="none" stroke="var(--accent, #5B52A3)" strokeWidth="2" points={pts.map((p) => `${sx(p.lng)},${sy(p.lat)}`).join(' ')} />}
      {pts.map((p, i) => <a key={i} href={`https://www.google.com/maps?q=${p.lat},${p.lng}`} target="_blank" rel="noreferrer noopener"><circle cx={sx(p.lng)} cy={sy(p.lat)} r={line ? 2.5 : 6} fill="var(--accent, #5B52A3)"><title>{p.label ?? ''}</title></circle></a>)}
      {(visits ?? []).map((v, i) => <a key={`v${i}`} href={`https://www.google.com/maps?q=${v.lat},${v.lng}`} target="_blank" rel="noreferrer noopener"><rect x={sx(v.lng) - 5} y={sy(v.lat) - 5} width="10" height="10" fill="#d9822b"><title>{v.label}</title></rect></a>)}
    </svg>
  );
}

export function LiveMap() {
  const toast = useToast();
  const [live, setLive] = useState<Live[] | null>(null);
  const [sel, setSel] = useState<number | null>(null);
  const [date, setDate] = useState(isoDay(new Date()));
  const [route, setRoute] = useState<Route | null>(null);
  useEffect(() => {
    const load = () => api<Live[]>('/tracking/live').then(setLive).catch((e) => toast(errMsg(e), true));
    load();
    const t = setInterval(load, 60000);
    return () => clearInterval(t);
  }, [toast]);
  useEffect(() => {
    setRoute(null);
    if (sel) api<Route>(`/tracking/route?userId=${sel}&date=${date}`).then(setRoute).catch((e) => toast(errMsg(e), true));
  }, [sel, date, toast]);
  const located = useMemo(() => (live ?? []).filter((l) => l.latitude != null && l.longitude != null), [live]);
  const ago = (s: string | null) => { if (!s) return 'no location yet'; const m = Math.round((Date.now() - new Date(s.replace(' ', 'T') + '+05:30').getTime()) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`; };
  return (
    <>
      <div className="page-head"><div><h1>Live team map</h1><p className="muted">Who is on duty right now and where they were last seen. Refreshes every minute.</p></div></div>
      <section className="panel pad">
        {live && !live.length ? <Empty title="Nobody has clocked in today" text="People appear here once they start their day." /> : (
          <>
            <Plot pts={located.map((l) => ({ lat: l.latitude!, lng: l.longitude!, label: l.name }))} />
            <div className="table-wrap"><table className="grid"><thead><tr><th>Person</th><th>Status</th><th>Last seen</th><th>Battery</th><th /></tr></thead>
              <tbody>{(live ?? []).map((l) => (
                <tr key={l.user_id}><td><strong>{l.name}</strong></td><td><span className={`tag ${l.onDuty ? 'approved' : 'off'}`}>{l.onDuty ? 'On duty' : 'Finished'}</span></td><td>{ago(l.recorded_at)}</td><td className="num">{l.battery_pct != null ? `${l.battery_pct}%` : '–'}</td>
                  <td className="r nowrap">{l.latitude != null && <a className="btn quiet" href={`https://www.google.com/maps?q=${l.latitude},${l.longitude}`} target="_blank" rel="noreferrer noopener">Open in Maps</a>}<button className="btn quiet" onClick={() => setSel(l.user_id)}>Route</button></td></tr>))}</tbody></table></div>
          </>)}
      </section>
      {sel && (
        <section className="panel pad">
          <div className="toolbar"><h2>Route</h2><input className="input" type="date" value={date} max={isoDay(new Date())} onChange={(e) => setDate(e.target.value)} aria-label="Route date" /><span className="spacer" /><button className="btn" onClick={() => setSel(null)}>Close</button></div>
          {route && (route.points.length || route.visits.length) ? (
            <>
              <Plot line pts={route.points} visits={route.visits.filter((v) => v.lat != null).map((v) => ({ lat: v.lat!, lng: v.lng!, label: `${v.time ?? ''} ${v.doctor}` }))} />
              <p className="muted">{route.points.length} location points · {route.visits.length} visits (orange squares){route.attendance ? ` · ${route.attendance.total_distance_km} km` : ''}</p>
            </>) : route ? <Empty title="No movement recorded" text="No location points or visits were captured on this date." /> : null}
        </section>)}
    </>
  );
}
