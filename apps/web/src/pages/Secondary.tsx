import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { Field, errMsg, useToast } from '../components/ui';
import { Empty, inr, isoDay, prettyDate } from './fieldKit';

type Sale = { id: number; user_id: number; user_name: string; sale_date: string; product_name: string; qty: number; value: number };
type Product = { id: number; name: string };

export function Secondary() {
  const { me } = useAuth();
  const toast = useToast();
  const [month, setMonth] = useState(isoDay(new Date()).slice(0, 7));
  const [rows, setRows] = useState<Sale[] | null>(null); const [products, setProducts] = useState<Product[]>([]);
  const [f, setF] = useState({ productId: '', qty: '', value: '', date: isoDay(new Date()) });
  const [error, setError] = useState('');
  const load = useCallback(() => { api<Sale[]>(`/secondary-sales?month=${month}`).then(setRows).catch((e) => toast(errMsg(e), true)); }, [month, toast]);
  useEffect(() => { load(); api<Product[]>('/products').then(setProducts).catch(() => {}); }, [load]);
  async function add(e: FormEvent) {
    e.preventDefault(); setError('');
    try { await api('/secondary-sales', { json: { productId: Number(f.productId), qty: Number(f.qty), value: Number(f.value) || 0, date: f.date } }); toast('Sale recorded; your target progress is updated'); setF({ ...f, qty: '', value: '' }); load(); }
    catch (err) { setError(errMsg(err)); }
  }
  async function remove(s: Sale) {
    try { await api(`/secondary-sales/${s.id}`, { method: 'DELETE' }); toast('Removed'); load(); } catch (e) { toast(errMsg(e), true); }
  }
  const total = (rows ?? []).reduce((a, r) => a + r.value, 0);
  return (
    <>
      <div className="page-head"><div><h1>Secondary sales</h1><p className="muted">Sales from stockists to chemists. These count towards your monthly targets.</p></div></div>
      {me?.user.role !== 'admin' && (
        <form className="panel pad inline-form" onSubmit={add}>
          <label className="field grow"><span className="lbl">Product</span><select className="input" value={f.productId} onChange={(e) => setF({ ...f, productId: e.target.value })} required><option value="">Choose a product</option>{products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          <label className="field"><span className="lbl">Quantity</span><input className="input" type="number" min="1" value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} required /></label>
          <label className="field"><span className="lbl">Value (₹)</span><input className="input" type="number" min="0" step="0.01" value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} /></label>
          <label className="field"><span className="lbl">Date</span><input className="input" type="date" value={f.date} max={isoDay(new Date())} onChange={(e) => setF({ ...f, date: e.target.value })} required /></label>
          <button className="btn primary">Add</button>
        </form>)}
      {error && <p className="error-text" role="alert">{error}</p>}
      <section className="panel">
        <div className="toolbar"><input className="input" type="month" value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month" /><span className="spacer" /><span className="muted">Total {inr(total)}</span></div>
        {rows && !rows.length ? <Empty title="No sales this month" text="Sales you record are listed here." /> : (
          <div className="table-wrap"><table className="grid"><thead><tr><th>Date</th><th>Who</th><th>Product</th><th className="r">Qty</th><th className="r">Value</th><th /></tr></thead>
            <tbody>{(rows ?? []).map((s) => <tr key={s.id}><td className="nowrap">{prettyDate(s.sale_date.slice(0, 10))}</td><td>{s.user_name}</td><td>{s.product_name}</td><td className="num r">{s.qty}</td><td className="num r">{inr(s.value)}</td>
              <td className="r">{s.user_id === me?.user.id && <button className="btn quiet danger" onClick={() => remove(s)}>Remove</button>}</td></tr>)}</tbody></table></div>)}
      </section>
    </>
  );
}
