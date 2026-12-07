import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { Field, Modal, errMsg, useToast } from '../components/ui';
import { ImportDialog } from '../components/ImportDialog';

type Product = { id: number; code: string; name: string; packaging: string | null; hsn_code: string | null; gst_percent: string | null; pts: string | null; ptr: string | null; mrp: string | null; detailing_count: number };

const money = (v: string | null) => (v == null ? '–' : Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

function ProductForm({ initial, onDone, onClose }: { initial?: Product; onDone: () => void; onClose: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({
    code: initial?.code ?? '', name: initial?.name ?? '', packaging: initial?.packaging ?? '', hsn_code: initial?.hsn_code ?? '',
    gst_percent: initial?.gst_percent ?? '', pts: initial?.pts ?? '', ptr: initial?.ptr ?? '', mrp: initial?.mrp ?? '',
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));

  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try {
      await api(initial ? `/products/${initial.id}` : '/products', { method: initial ? 'PUT' : 'POST', json: f });
      toast(initial ? 'Product updated' : 'Product added');
      onDone();
    } catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  }
  return (
    <Modal title={initial ? 'Edit product' : 'Add product'} onClose={onClose}
      footer={<><button className="btn" onClick={onClose} type="button">Cancel</button><button className="btn primary" form="product-form" disabled={busy}>{initial ? 'Save changes' : 'Add product'}</button></>}>
      <form id="product-form" onSubmit={submit}>
        <div className="row">
          <Field label="Product code"><input className="input" value={f.code} onChange={set('code')} required /></Field>
          <Field label="Product name"><input className="input" value={f.name} onChange={set('name')} required /></Field>
        </div>
        <div className="row">
          <Field label="Packaging"><input className="input" value={f.packaging} onChange={set('packaging')} /></Field>
          <Field label="HSN code"><input className="input" value={f.hsn_code} onChange={set('hsn_code')} /></Field>
          <Field label="GST %"><input className="input" inputMode="decimal" value={f.gst_percent} onChange={set('gst_percent')} /></Field>
        </div>
        <div className="row">
          <Field label="PTS" hint="Price to stockist"><input className="input" inputMode="decimal" value={f.pts} onChange={set('pts')} /></Field>
          <Field label="PTR" hint="Price to retailer"><input className="input" inputMode="decimal" value={f.ptr} onChange={set('ptr')} /></Field>
          <Field label="MRP"><input className="input" inputMode="decimal" value={f.mrp} onChange={set('mrp')} /></Field>
        </div>
        {error && <p className="error-text" role="alert">{error}</p>}
      </form>
    </Modal>
  );
}

export function Products() {
  const { me } = useAuth();
  const toast = useToast();
  const isAdmin = me?.user.role === 'admin';
  const [rows, setRows] = useState<Product[] | null>(null);
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<Product | 'new' | null>(null);
  const [importing, setImporting] = useState(false);

  const load = useCallback(() => api<Product[]>('/products').then(setRows).catch((e) => toast(errMsg(e), true)), [toast]);
  useEffect(() => { load(); }, [load]);

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (rows ?? []).filter((p) => !s || p.name.toLowerCase().includes(s) || p.code.toLowerCase().includes(s));
  }, [rows, q]);

  async function remove(p: Product) {
    if (!confirm(`Remove ${p.name}? Past reports keep their history.`)) return;
    try { await api(`/products/${p.id}`, { method: 'DELETE' }); toast('Product removed'); load(); } catch (e) { toast(errMsg(e), true); }
  }

  return (
    <>
      <div className="page-head">
        <div><h1>Products</h1><p className="muted">Your product list and the detailing images your field team shows doctors.</p></div>
        {isAdmin && <div style={{ display: 'flex', gap: 8 }}><button className="btn" onClick={() => setImporting(true)}>Import from file</button><button className="btn primary" onClick={() => setEditing('new')}>Add product</button></div>}
      </div>
      <section className="panel">
        {rows && rows.length === 0 ? (
          <div className="empty"><h2>No products yet</h2><p className="muted">Upload the product sheet you already have, or add products one at a time.</p>
            {isAdmin && <button className="btn primary" onClick={() => setImporting(true)}>Import from file</button>}</div>
        ) : (
          <>
            <div className="toolbar"><input className="input" placeholder="Search by name or code" aria-label="Search products" value={q} onChange={(e) => setQ(e.target.value)} /><span className="spacer" /><span className="muted num">{shown.length} product{shown.length === 1 ? '' : 's'}</span></div>
            <div className="table-wrap"><table className="grid">
              <thead><tr><th>Code</th><th>Name</th><th>Pack</th><th className="r">PTS</th><th className="r">PTR</th><th className="r">MRP</th><th>Detailing</th><th /></tr></thead>
              <tbody>{shown.map((p) => (
                <tr key={p.id}>
                  <td className="num">{p.code}</td><td><strong>{p.name}</strong></td><td>{p.packaging ?? '–'}</td>
                  <td className="r num">{money(p.pts)}</td><td className="r num">{money(p.ptr)}</td><td className="r num">{money(p.mrp)}</td>
                  <td><Link to={`/products/${p.id}/detailing`}>{p.detailing_count ? `${p.detailing_count} image${p.detailing_count === 1 ? '' : 's'}` : isAdmin ? 'Add images' : 'None'}</Link></td>
                  <td className="r">{isAdmin && <><button className="btn quiet" onClick={() => setEditing(p)}>Edit</button><button className="btn quiet danger" onClick={() => remove(p)}>Remove</button></>}</td>
                </tr>))}</tbody>
            </table></div>
          </>
        )}
      </section>
      {editing && <ProductForm initial={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} onDone={() => { setEditing(null); load(); }} />}
      {importing && <ImportDialog path="products" noun="product" intro="Upload a .csv or .xlsx file. Products with a code that already exists are updated." onClose={() => setImporting(false)} onDone={load} />}
    </>
  );
}
