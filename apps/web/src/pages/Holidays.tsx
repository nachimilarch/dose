import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { errMsg, useToast } from '../components/ui';
import { Empty, isoDay } from './fieldKit';

type Holiday = { id: number; holiday_date: string; title: string };
const pretty = (s: string) => new Date(s + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

export function Holidays() {
  const { me } = useAuth();
  const toast = useToast();
  const isAdmin = me?.user.role === 'admin';
  const [rows, setRows] = useState<Holiday[] | null>(null);
  const [date, setDate] = useState(isoDay(new Date()));
  const [title, setTitle] = useState('');
  const load = useCallback(() => { api<Holiday[]>('/holidays').then(setRows).catch((e) => toast(errMsg(e), true)); }, [toast]);
  useEffect(() => { load(); }, [load]);

  async function add(e: FormEvent) {
    e.preventDefault();
    try { await api('/holidays', { json: { date, title } }); setTitle(''); toast('Holiday saved'); load(); } catch (err) { toast(errMsg(err), true); }
  }
  async function remove(h: Holiday) {
    try { await api(`/holidays/${h.id}`, { method: 'DELETE' }); toast(`${h.title} removed`); load(); } catch (err) { toast(errMsg(err), true); }
  }
  const years = [...new Set((rows ?? []).map((h) => h.holiday_date.slice(0, 4)))];

  return (
    <>
      <div className="page-head"><div><h1>Holidays</h1><p className="muted">Company holidays your team sees.</p></div></div>
      {isAdmin && (
        <form className="panel pad inline-form" onSubmit={add}>
          <label className="field"><span className="lbl">Date</span><input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></label>
          <label className="field grow"><span className="lbl">Holiday name</span><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} minLength={2} maxLength={100} required placeholder="e.g. Diwali" /></label>
          <button className="btn primary">Add holiday</button>
        </form>
      )}
      <section className="panel">
        {rows && rows.length === 0 ? <Empty title="No holidays yet" text={isAdmin ? 'Add your company holidays above.' : 'Your administrator has not added any.'} /> : (
          <div className="table-wrap"><table className="grid"><thead><tr><th>Date</th><th>Holiday</th><th /></tr></thead>
            <tbody>{years.flatMap((y) => [
              <tr key={`y${y}`} className="yr"><td colSpan={3}>{y}</td></tr>,
              ...(rows ?? []).filter((h) => h.holiday_date.startsWith(y)).map((h) => (
                <tr key={h.id}><td className="nowrap">{pretty(h.holiday_date)}</td><td><strong>{h.title}</strong></td>
                  <td className="r">{isAdmin && <button className="btn quiet danger" onClick={() => remove(h)} aria-label={`Remove ${h.title}`}>Remove</button>}</td></tr>)),
            ])}</tbody></table></div>)}
      </section>
    </>
  );
}
