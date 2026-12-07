import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { errMsg, useToast } from '../components/ui';
import { DateRange, Empty, PersonSelect, clock, daysAgo, isoDay, prettyDate, usePeople } from './fieldKit';

type Visit = { id: number; user_name: string; doctor_name: string; visit_date: string; visit_time: string | null; work_type: string | null; outcome: string | null; latitude: string | null; longitude: string | null; distance_m: number | null; planned: boolean; products: string | null; items_given?: string | null };

export function Visits() {
  const { me } = useAuth();
  const toast = useToast();
  const manager = me?.user.role !== 'L1';
  const people = usePeople(manager);
  const [from, setFrom] = useState(daysAgo(30));
  const [to, setTo] = useState(isoDay(new Date()));
  const [userId, setUserId] = useState('');
  const [rows, setRows] = useState<Visit[] | null>(null);
  const load = useCallback(() => {
    const q = new URLSearchParams({ from, to });
    if (userId) q.set('userId', userId);
    api<Visit[]>(`/visits?${q}`).then(setRows).catch((e) => toast(errMsg(e), true));
  }, [from, to, userId, toast]);
  useEffect(() => { load(); }, [load]);

  return (
    <>
      <div className="page-head"><div><h1>Call reports</h1><p className="muted">Doctor calls reported after detailing and a location check at the clinic.</p></div>
        <Link className="btn primary" to="/day">Start a call</Link></div>
      <section className="panel">
        <div className="toolbar"><DateRange from={from} to={to} setFrom={setFrom} setTo={setTo} />{manager && <PersonSelect people={people} value={userId} onChange={setUserId} />}<span className="spacer" /><span className="muted">{rows ? `${rows.length} call${rows.length === 1 ? '' : 's'}` : ''}</span></div>
        {rows && rows.length === 0 ? <Empty title="No calls in this period" text="Try a wider date range. Calls are started from My day." /> : (
          <div className="table-wrap"><table className="grid"><thead><tr><th>Date</th><th>Time</th><th>Rep</th><th>Doctor</th><th>Detailed</th><th>Notes</th><th>From clinic</th><th>Where</th></tr></thead>
            <tbody>{(rows ?? []).map((v) => (
              <tr key={v.id}><td>{prettyDate(v.visit_date)}</td><td className="num">{clock(v.visit_time ? `0000-00-00 ${v.visit_time}` : null)}</td><td>{v.user_name}</td><td><strong>{v.doctor_name}</strong>{!v.planned && <div className="muted">Not planned</div>}</td><td>{v.products ?? '–'}{v.items_given && <div className="muted">Given: {v.items_given}</div>}</td><td>{v.outcome ?? '–'}</td><td className="num">{v.distance_m != null ? `${v.distance_m} m` : '–'}</td>
                <td>{v.latitude && v.longitude ? <a href={`https://www.google.com/maps?q=${v.latitude},${v.longitude}`} target="_blank" rel="noreferrer">Map</a> : '–'}</td></tr>))}</tbody></table></div>)}
      </section>
    </>
  );
}
