import { useEffect, useState } from 'react';
import { api } from '../api';
import { downloadWithAuth } from '../components/ImportDialog';
import { errMsg, useToast } from '../components/ui';
import { DateRange, Empty, PersonSelect, daysAgo, isoDay, usePeople } from './fieldKit';

type Def = { key: string; label: string; range: boolean; month?: boolean; base?: string };
const REPORTS: Def[] = [
  { key: 'visits', label: 'Visits', range: true },
  { key: 'attendance', label: 'Attendance', range: true },
  { key: 'expenses', label: 'Expenses', range: true },
  { key: 'rcpa', label: 'RCPA', range: true },
  { key: 'compliance', label: 'Compliance', range: false, month: true },
  { key: 'team-summary', label: 'Team summary', range: true },
];
const head = (k: string) => k.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
const cell = (v: unknown) => (v == null || v === '' ? '–' : typeof v === 'number' ? v.toLocaleString('en-IN') : String(v).replace('T', ' ').replace(/\.000Z$/, ''));

export const DIST_REPORTS: Def[] = [
  { key: 'gst', label: 'GST register', range: true, base: '/dist-reports' },
  { key: 'monthly', label: 'Monthly sales', range: true, base: '/dist-reports' },
  { key: 'customer', label: 'Sales by customer', range: true, base: '/dist-reports' },
  { key: 'product', label: 'Sales by product', range: true, base: '/dist-reports' },
  { key: 'salesperson', label: 'Sales by salesperson', range: true, base: '/dist-reports' },
  { key: 'collections', label: 'Collections', range: true, base: '/dist-reports' },
  { key: 'stock', label: 'Stock valuation', range: false, base: '/dist-reports' },
  { key: 'expiry', label: 'Expiring stock', range: false, base: '/dist-reports' },
];

export const Reports = () => <ReportPage title="Reports" intro="Everything your team recorded, ready to filter and download." defs={REPORTS} />;
export const SalesReports = () => <ReportPage title="Sales & stock reports" intro="GST register, sales analysis, collections and stock." defs={DIST_REPORTS} />;

function ReportPage({ title, intro, defs }: { title: string; intro: string; defs: Def[] }) {
  const toast = useToast();
  const people = usePeople(true);
  const [kind, setKind] = useState(defs[0].key);
  const def = defs.find((r) => r.key === kind)!;
  const [from, setFrom] = useState(daysAgo(30)); const [to, setTo] = useState(isoDay(new Date()));
  const [month, setMonth] = useState(isoDay(new Date()).slice(0, 7));
  const [userId, setUserId] = useState('');
  const [rows, setRows] = useState<Record<string, unknown>[] | null>(null);
  const qs = (extra = '') => {
    const p = new URLSearchParams();
    if (def.range) { p.set('from', from); p.set('to', to); }
    if (def.month) p.set('month', month);
    if (userId && !def.base && kind !== 'compliance') p.set('userId', userId);
    return `${def.base ?? '/reports'}/${kind}?${p}${extra}`;
  };
  const path = kind === 'compliance' ? `/hr/compliance?month=${month}` : qs();
  useEffect(() => {
    setRows(null);
    api<Record<string, unknown>[]>(path).then(setRows).catch((e) => { toast(errMsg(e), true); setRows([]); });
  }, [path, toast]);
  const cols = rows?.length ? Object.keys(rows[0]).filter((k) => !/(^|_)id$/i.test(k) && k !== 'userId') : [];
  return (
    <>
      <div className="page-head"><div><h1>{title}</h1><p className="muted">{intro}</p></div>
        <button className="btn" onClick={() => downloadWithAuth(`${path}${path.includes('?') ? '&' : '?'}format=csv`, `${kind}-${isoDay(new Date())}.csv`).catch((e) => toast(errMsg(e), true))}>Download CSV</button></div>
      <section className="panel">
        <div className="toolbar">
          <select className="input" value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Report">{defs.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}</select>
          {def.range && <DateRange from={from} to={to} setFrom={setFrom} setTo={setTo} />}
          {def.month && <input className="input" type="month" value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month" />}
          {!def.base && kind !== 'compliance' && <PersonSelect people={people} value={userId} onChange={setUserId} />}
        </div>
        {rows && !rows.length ? <Empty title="Nothing to show" text="No records match these filters." /> : (
          <div className="table-wrap"><table className="grid"><thead><tr>{cols.map((c) => <th key={c}>{head(c)}</th>)}</tr></thead>
            <tbody>{(rows ?? []).map((r, i) => <tr key={i}>{cols.map((c) => <td key={c} className={typeof r[c] === 'number' ? 'num' : ''}>{c === 'grade' ? <strong>{cell(r[c])}</strong> : cell(r[c])}</td>)}</tr>)}</tbody></table></div>)}
      </section>
    </>
  );
}
