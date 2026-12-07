import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { Field, Modal, errMsg, useToast } from '../components/ui';
import { Empty, inr, isoDay, prettyDate } from './fieldKit';
import type { Party } from './Parties';

export type Batch = { batch_id: number; product_id: number; code: string; name: string; batch: string; expiry: string | null; qty: number; gst_percent: string; pts: string | null; ptr: string | null; mrp: string | null; cost: string | null };
type Purchase = { id: number; bill_no: string; bill_date: string; total: string; vendor: string; units: string };
type Product = { id: number; name: string; code: string };
type Line = { productId: string; batch: string; expiry: string; qty: string; cost: string };
const blankLine: Line = { productId: '', batch: '', expiry: '', qty: '', cost: '' };

function NewPurchase({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [vendors, setVendors] = useState<Party[]>([]); const [products, setProducts] = useState<Product[]>([]);
  const [vendorId, setVendorId] = useState(''); const [billNo, setBillNo] = useState(''); const [date, setDate] = useState(isoDay(new Date()));
  const [lines, setLines] = useState<Line[]>([{ ...blankLine }]);
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => { api<Party[]>('/parties?type=vendor').then((v) => setVendors(v.filter((x) => x.is_active))); api<Product[]>('/products').then(setProducts); }, []);
  const setLine = (i: number, k: keyof Line, v: string) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try {
      await api('/purchases', { json: { vendorId: Number(vendorId), billNo, date, lines: lines.map((l) => ({ productId: Number(l.productId), batch: l.batch, expiry: l.expiry || undefined, qty: Number(l.qty), cost: Number(l.cost) })) } });
      toast('Purchase recorded and stock added'); onDone();
    } catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  }
  return (
    <Modal title="Record a purchase" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" form="pur-form" disabled={busy}>Add to stock</button></>}>
      <form id="pur-form" onSubmit={submit}>
        <div className="row">
          <Field label="Vendor"><select className="input" value={vendorId} onChange={(e) => setVendorId(e.target.value)} required><option value="">Choose a vendor</option>{vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select></Field>
          <Field label="Bill no."><input className="input" value={billNo} onChange={(e) => setBillNo(e.target.value)} maxLength={40} required /></Field>
          <Field label="Bill date"><input className="input" type="date" value={date} max={isoDay(new Date())} onChange={(e) => setDate(e.target.value)} required /></Field>
        </div>
        {lines.map((l, i) => (
          <div className="row" key={i}>
            <Field label={i === 0 ? 'Product' : ''}><select className="input" value={l.productId} onChange={(e) => setLine(i, 'productId', e.target.value)} required aria-label={`Product ${i + 1}`}><option value="">Product</option>{products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
            <Field label={i === 0 ? 'Batch' : ''}><input className="input" value={l.batch} onChange={(e) => setLine(i, 'batch', e.target.value)} maxLength={50} required aria-label={`Batch ${i + 1}`} /></Field>
            <Field label={i === 0 ? 'Expiry' : ''}><input className="input" type="date" value={l.expiry} onChange={(e) => setLine(i, 'expiry', e.target.value)} aria-label={`Expiry ${i + 1}`} /></Field>
            <Field label={i === 0 ? 'Qty' : ''}><input className="input" type="number" min="1" value={l.qty} onChange={(e) => setLine(i, 'qty', e.target.value)} required aria-label={`Quantity ${i + 1}`} /></Field>
            <Field label={i === 0 ? 'Cost / unit' : ''}><input className="input" type="number" min="0" step="0.01" value={l.cost} onChange={(e) => setLine(i, 'cost', e.target.value)} required aria-label={`Cost ${i + 1}`} /></Field>
          </div>))}
        <button type="button" className="btn quiet" onClick={() => setLines((ls) => [...ls, { ...blankLine }])}>Add another line</button>
        {lines.length > 1 && <button type="button" className="btn quiet danger" onClick={() => setLines((ls) => ls.slice(0, -1))}>Remove last line</button>}
        {error && <p className="error-text" role="alert">{error}</p>}
      </form>
    </Modal>
  );
}

export function Stock() {
  const { me } = useAuth();
  const toast = useToast();
  const admin = me?.user.role === 'admin';
  const [tab, setTab] = useState<'stock' | 'purchases'>('stock');
  const [q, setQ] = useState('');
  const [stock, setStock] = useState<Batch[] | null>(null);
  const [purchases, setPurchases] = useState<Purchase[] | null>(null);
  const [adding, setAdding] = useState(false);
  const load = useCallback(() => {
    if (tab === 'stock') api<Batch[]>(`/stock?q=${encodeURIComponent(q)}`).then(setStock).catch((e) => toast(errMsg(e), true));
    else api<Purchase[]>('/purchases').then(setPurchases).catch((e) => toast(errMsg(e), true));
  }, [tab, q, toast]);
  useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t); }, [load]);
  async function adjust(b: Batch) {
    const v = window.prompt(`Counted quantity for ${b.name} batch ${b.batch} (system says ${b.qty})`, String(b.qty));
    if (v === null) return;
    const qty = Number(v);
    if (!Number.isInteger(qty) || qty < 0) { toast('Enter a whole number, zero or more', true); return; }
    try { await api(`/stock/${b.batch_id}`, { method: 'PATCH', json: { qty, reason: 'Stock count' } }); toast('Stock corrected'); load(); } catch (e) { toast(errMsg(e), true); }
  }
  const soon = (d: string | null) => d && new Date(d.slice(0, 10)).getTime() - Date.now() < 90 * 86400000;
  return (
    <>
      <div className="page-head"><div><h1>Stock</h1><p className="muted">Batch-wise stock. Purchases add to it and invoices take from it.</p></div>{admin && tab === 'purchases' && <button className="btn primary" onClick={() => setAdding(true)}>Record purchase</button>}</div>
      <section className="panel">
        <div className="toolbar">
          <div className="seg" role="tablist" aria-label="Stock"><button role="tab" aria-selected={tab === 'stock'} className={tab === 'stock' ? 'on' : ''} onClick={() => setTab('stock')}>On hand</button>{admin && <button role="tab" aria-selected={tab === 'purchases'} className={tab === 'purchases' ? 'on' : ''} onClick={() => setTab('purchases')}>Purchases</button>}</div>
          {tab === 'stock' && <input className="input" placeholder="Search product" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search stock" />}
        </div>
        {tab === 'stock' ? (stock && !stock.length ? <Empty title="No stock yet" text={admin ? 'Record a purchase to bring stock in.' : 'No stock has been entered.'} /> : (
          <div className="table-wrap"><table className="grid"><thead><tr><th>Product</th><th>Batch</th><th>Expiry</th><th className="r">Qty</th><th className="r">PTS</th><th className="r">MRP</th><th /></tr></thead>
            <tbody>{(stock ?? []).map((b) => <tr key={b.batch_id}><td><strong>{b.name}</strong><br /><span className="muted">{b.code}</span></td><td>{b.batch}</td><td className="nowrap">{b.expiry ? <span className={soon(b.expiry) ? 'error-text' : ''}>{prettyDate(b.expiry.slice(0, 10))}</span> : '–'}</td>
              <td className="num r">{b.qty}</td><td className="num r">{b.pts ? inr(b.pts) : '–'}</td><td className="num r">{b.mrp ? inr(b.mrp) : '–'}</td><td className="r">{admin && <button className="btn quiet" onClick={() => adjust(b)}>Correct</button>}</td></tr>)}</tbody></table></div>))
          : (purchases && !purchases.length ? <Empty title="No purchases yet" text="Purchases you record appear here." /> : (
            <div className="table-wrap"><table className="grid"><thead><tr><th>Date</th><th>Bill no.</th><th>Vendor</th><th className="r">Units</th><th className="r">Total</th></tr></thead>
              <tbody>{(purchases ?? []).map((p) => <tr key={p.id}><td className="nowrap">{prettyDate(p.bill_date.slice(0, 10))}</td><td>{p.bill_no}</td><td>{p.vendor}</td><td className="num r">{p.units}</td><td className="num r">{inr(p.total)}</td></tr>)}</tbody></table></div>))}
      </section>
      {adding && <NewPurchase onClose={() => setAdding(false)} onDone={() => { setAdding(false); load(); }} />}
    </>
  );
}
