import { useEffect, useState } from 'react';
import { api } from '../api';
import { errMsg, useToast } from '../components/ui';
import { PrintFrame } from '../components/PrintFrame';
import { Empty, inr } from './fieldKit';

type Row = { id: number; month: string; net_pay: string; issued_at: string };
const label = (m: string) => new Date(`${m}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });

export function MyPayslips() {
  const toast = useToast();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [view, setView] = useState<Row | null>(null);
  useEffect(() => { api<Row[]>('/my/payslips').then(setRows).catch((e) => toast(errMsg(e), true)); }, [toast]);
  return (
    <>
      <div className="page-head"><div><h1>My payslips</h1><p className="muted">Payslips your company has issued to you.</p></div></div>
      <section className="panel">
        {rows && !rows.length ? <Empty title="No payslips yet" text="Your payslips appear here once they are issued." /> : (
          <div className="table-wrap"><table className="grid"><thead><tr><th>Month</th><th className="r">Net pay</th><th /></tr></thead>
            <tbody>{(rows ?? []).map((r) => <tr key={r.id}><td><strong>{label(r.month)}</strong></td><td className="num r">{inr(r.net_pay)}</td><td className="r"><button className="btn quiet" onClick={() => setView(r)}>View / print</button></td></tr>)}</tbody></table></div>)}
      </section>
      {view && <PrintFrame path={`/payslips/${view.id}/html`} title={`Payslip ${label(view.month)}`} onClose={() => setView(null)} />}
    </>
  );
}
