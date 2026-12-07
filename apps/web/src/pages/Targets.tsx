import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { Field, Modal, errMsg, useToast } from '../components/ui';
import { ImportDialog } from '../components/ImportDialog';
import { Empty, PersonSelect, inr, isoDay, usePeople, type Person } from './fieldKit';

type Target = { id: number; user_id: number; user_name: string; product_id: number; product_name: string; target_qty: number; target_value: string; achieved_qty: number; achieved_value: string };
type Product = { id: number; name: string };

function SetTarget({ month, people, onDone, onClose }: { month: string; people: Person[]; onDone: () => void; onClose: () => void }) {
  const toast = useToast();
  const [products, setProducts] = useState<Product[]>([]);
  const [f, setF] = useState({ userId: '', productId: '', targetQty: '', targetValue: '', achievedQty: '', achievedValue: '' });
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => { api<Product[]>('/products').then(setProducts).catch((e) => setError(errMsg(e))); }, []);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try {
      await api('/targets', { method: 'PUT', json: {
        userId: Number(f.userId), productId: Number(f.productId), month,
        targetQty: Number(f.targetQty || 0), targetValue: Number(f.targetValue || 0),
        ...(f.achievedQty !== '' && { achievedQty: Number(f.achievedQty) }), ...(f.achievedValue !== '' && { achievedValue: Number(f.achievedValue) }),
      } });
      toast('Target saved'); onDone();
    } catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  }
  return (
    <Modal title={`Set target · ${month}`} onClose={onClose} footer={<><button className="btn" type="button" onClick={onClose}>Cancel</button><button className="btn primary" form="tgt-form" disabled={busy}>Save target</button></>}>
      <form id="tgt-form" onSubmit={submit}>
        <div className="row">
          <Field label="Team member"><select className="input" value={f.userId} onChange={set('userId')} required><option value="">Choose</option>{people.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select></Field>
          <Field label="Product"><select className="input" value={f.productId} onChange={set('productId')} required><option value="">Choose</option>{products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
        </div>
        <div className="row">
          <Field label="Target quantity"><input className="input" type="number" min="0" value={f.targetQty} onChange={set('targetQty')} inputMode="numeric" /></Field>
          <Field label="Target value (₹)"><input className="input" type="number" min="0" step="0.01" value={f.targetValue} onChange={set('targetValue')} inputMode="decimal" /></Field>
        </div>
        <div className="row">
          <Field label="Achieved quantity" hint="Leave blank to keep as is"><input className="input" type="number" min="0" value={f.achievedQty} onChange={set('achievedQty')} inputMode="numeric" /></Field>
          <Field label="Achieved value (₹)"><input className="input" type="number" min="0" step="0.01" value={f.achievedValue} onChange={set('achievedValue')} inputMode="decimal" /></Field>
        </div>
        {error && <p className="error-text" role="alert">{error}</p>}
      </form>
    </Modal>
  );
}

const pct = (a: number, t: number) => (t > 0 ? Math.min(999, Math.round((a / t) * 100)) : 0);

export function Targets() {
  const { me } = useAuth();
  const toast = useToast();
  const manager = me?.user.role !== 'L1';
  const people = usePeople(manager);
  const [month, setMonth] = useState(isoDay(new Date()).slice(0, 7));
  const [userId, setUserId] = useState('');
  const [rows, setRows] = useState<Target[] | null>(null);
  const [setting, setSetting] = useState(false);
  const [importing, setImporting] = useState(false);
  const load = useCallback(() => {
    const q = new URLSearchParams({ month });
    if (userId) q.set('userId', userId);
    api<Target[]>(`/targets?${q}`).then(setRows).catch((e) => toast(errMsg(e), true));
  }, [month, userId, toast]);
  useEffect(() => { load(); }, [load]);
  const assignable = people.filter((p) => p.status === 'active' && p.id !== me?.user.id);

  return (
    <>
      <div className="page-head"><div><h1>Targets</h1><p className="muted">Monthly targets and how far each person has got.</p></div>
        {manager && <div className="actions">{me?.user.role === 'admin' && <button className="btn" onClick={() => setImporting(true)}>Import from file</button>}<button className="btn primary" onClick={() => setSetting(true)}>Set a target</button></div>}</div>
      <section className="panel">
        <div className="toolbar"><input className="input" type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} aria-label="Month" />{manager && <PersonSelect people={people} value={userId} onChange={setUserId} />}</div>
        {rows && rows.length === 0 ? <Empty title="No targets for this month" text={manager ? 'Set a target to start tracking progress.' : 'Your manager has not set targets yet.'} /> : (
          <div className="table-wrap"><table className="grid"><thead><tr><th>Who</th><th>Product</th><th className="r">Target</th><th className="r">Achieved</th><th>Progress</th><th className="r">Value achieved</th></tr></thead>
            <tbody>{(rows ?? []).map((t) => {
              const p = pct(t.achieved_qty, t.target_qty);
              return <tr key={t.id}><td>{t.user_name}</td><td><strong>{t.product_name}</strong></td><td className="num r">{t.target_qty}</td><td className="num r">{t.achieved_qty}</td>
                <td><div className="meter" role="progressbar" aria-valuenow={Math.min(p, 100)} aria-valuemin={0} aria-valuemax={100} aria-label={`${t.user_name} ${t.product_name}`}><i style={{ width: `${Math.min(p, 100)}%` }} /></div><span className="muted num" style={{ fontSize: 13 }}>{p}%</span></td>
                <td className="num r">{inr(t.achieved_value)} <span className="muted">of {inr(t.target_value)}</span></td></tr>;
            })}</tbody></table></div>)}
      </section>
      {importing && <ImportDialog path="targets" noun="target" onClose={() => setImporting(false)} onDone={load}
        intro="Upload a .csv or .xlsx file with one row per person, product and month. Products must exist first. Blank achieved cells keep what is already recorded." />}
      {setting && <SetTarget month={month} people={assignable} onClose={() => setSetting(false)} onDone={() => { setSetting(false); load(); }} />}
    </>
  );
}
