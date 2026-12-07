import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { Field, errMsg, useToast } from '../components/ui';
import { Empty, isoDay, prettyDate } from './fieldKit';

type Chemist = { id: number; name: string };
type PlanDoc = { id: number; name: string; category: string | null; area: string | null; chemists: Chemist[]; hasRcpa: boolean };
type Product = { id: number; name: string };
type Entry = { id: number; user_name: string; entry_date: string; doctor_name: string; chemist_name: string; product_name: string; own_rx: number; comp1_name: string | null; comp1_rx: number; market_share_pct: number; scheme_given: string | null };
type Summary = { products: { product_id: number; product_name: string; own_rx: number; total_rx: number; avg_share: number; entries: number }[]; people: { user_id: number; user_name: string; entries: number; own_rx: number; avg_share: number }[] };
const blank = { chemistId: '', productId: '', ownRx: '0', comp1Name: '', comp1Company: '', comp1Rx: '0', comp2Name: '', comp2Rx: '0', comp3Name: '', comp3Rx: '0', schemeGiven: '', remarks: '' };

function Enter({ onSaved }: { onSaved: () => void }) {
  const toast = useToast();
  const [plan, setPlan] = useState<PlanDoc[] | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [docId, setDocId] = useState('');
  const [f, setF] = useState(blank);
  const [newChemist, setNewChemist] = useState('');
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const loadPlan = useCallback(() => { api<{ doctors: PlanDoc[] }>('/rcpa/today-plan').then((r) => setPlan(r.doctors)).catch((e) => toast(errMsg(e), true)); }, [toast]);
  useEffect(() => { loadPlan(); api<Product[]>('/products').then(setProducts).catch(() => {}); }, [loadPlan]);
  const doc = plan?.find((d) => String(d.id) === docId);
  const set = (k: keyof typeof blank) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  async function addChemist() {
    if (!doc || newChemist.trim().length < 2) return;
    try { const c = await api<{ id: number }>('/rcpa/chemists', { json: { doctorId: doc.id, name: newChemist.trim() } }); setNewChemist(''); loadPlan(); setF((s) => ({ ...s, chemistId: String(c.id) })); }
    catch (e) { setError(errMsg(e)); }
  }
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    const n = (v: string) => Number(v) || 0;
    try {
      const r = await api<{ marketSharePct: number }>('/rcpa', { json: {
        date: isoDay(new Date()), doctorId: Number(docId), chemistId: Number(f.chemistId), productId: Number(f.productId), ownRx: n(f.ownRx),
        comp1Name: f.comp1Name || undefined, comp1Company: f.comp1Company || undefined, comp1Rx: n(f.comp1Rx), comp2Name: f.comp2Name || undefined, comp2Rx: n(f.comp2Rx), comp3Name: f.comp3Name || undefined, comp3Rx: n(f.comp3Rx),
        schemeGiven: f.schemeGiven || undefined, remarks: f.remarks || undefined } });
      toast(`Saved. Market share ${r.marketSharePct}%`); setF(blank); loadPlan(); onSaved();
    } catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  }
  if (plan && !plan.length) return <section className="panel"><Empty title="No calls planned for today" text="RCPA is filed against the doctors in today's call plan. Plan your calls first under Planning." /></section>;
  return (
    <section className="panel pad">
      <form onSubmit={submit}>
        <div className="row">
          <Field label="Doctor (today's plan)"><select className="input" value={docId} onChange={(e) => { setDocId(e.target.value); setF(blank); }} required>
            <option value="">Choose a doctor</option>{(plan ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}{d.hasRcpa ? ' ✓' : ''}</option>)}</select></Field>
          <Field label="Chemist"><select className="input" value={f.chemistId} onChange={set('chemistId')} required disabled={!doc}>
            <option value="">Choose a chemist</option>{doc?.chemists.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        </div>
        {doc && (
          <div className="inline-form"><label className="field grow"><span className="lbl">Chemist not listed? Add one</span><input className="input" value={newChemist} onChange={(e) => setNewChemist(e.target.value)} maxLength={150} placeholder="Chemist name" /></label>
            <button type="button" className="btn" onClick={addChemist}>Add chemist</button></div>)}
        <div className="row">
          <Field label="Product"><select className="input" value={f.productId} onChange={set('productId')} required><option value="">Choose a product</option>{products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
          <Field label="Our prescriptions"><input className="input" type="number" min="0" value={f.ownRx} onChange={set('ownRx')} inputMode="numeric" /></Field>
        </div>
        <h3>Competitors</h3>
        <div className="row"><Field label="Competitor 1 brand"><input className="input" value={f.comp1Name} onChange={set('comp1Name')} maxLength={150} /></Field><Field label="Company"><input className="input" value={f.comp1Company} onChange={set('comp1Company')} maxLength={150} /></Field><Field label="Rx"><input className="input" type="number" min="0" value={f.comp1Rx} onChange={set('comp1Rx')} /></Field></div>
        <div className="row"><Field label="Competitor 2 brand"><input className="input" value={f.comp2Name} onChange={set('comp2Name')} maxLength={150} /></Field><Field label="Rx"><input className="input" type="number" min="0" value={f.comp2Rx} onChange={set('comp2Rx')} /></Field></div>
        <div className="row"><Field label="Competitor 3 brand"><input className="input" value={f.comp3Name} onChange={set('comp3Name')} maxLength={150} /></Field><Field label="Rx"><input className="input" type="number" min="0" value={f.comp3Rx} onChange={set('comp3Rx')} /></Field></div>
        <div className="row"><Field label="Scheme given"><input className="input" value={f.schemeGiven} onChange={set('schemeGiven')} maxLength={255} /></Field><Field label="Remarks"><input className="input" value={f.remarks} onChange={set('remarks')} maxLength={500} /></Field></div>
        {error && <p className="error-text" role="alert">{error}</p>}
        <button className="btn primary" disabled={busy || !docId}>Save RCPA entry</button>
      </form>
    </section>
  );
}

function Entries({ refresh }: { refresh: number }) {
  const toast = useToast();
  const [month, setMonth] = useState(isoDay(new Date()).slice(0, 7));
  const [rows, setRows] = useState<Entry[] | null>(null);
  useEffect(() => { api<Entry[]>(`/rcpa?month=${month}&limit=500`).then(setRows).catch((e) => toast(errMsg(e), true)); }, [month, refresh, toast]);
  return (
    <section className="panel">
      <div className="toolbar"><input className="input" type="month" value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month" /></div>
      {rows && !rows.length ? <Empty title="No RCPA entries this month" text="Entries you file will be listed here." /> : (
        <div className="table-wrap"><table className="grid"><thead><tr><th>Date</th><th>Who</th><th>Doctor</th><th>Chemist</th><th>Product</th><th className="r">Our Rx</th><th>Top competitor</th><th className="r">Share</th></tr></thead>
          <tbody>{(rows ?? []).map((r) => <tr key={r.id}><td className="nowrap">{prettyDate(r.entry_date.slice(0, 10))}</td><td>{r.user_name}</td><td>{r.doctor_name}</td><td>{r.chemist_name}</td><td>{r.product_name}</td><td className="num r">{r.own_rx}</td><td>{r.comp1_name ? `${r.comp1_name} (${r.comp1_rx})` : '–'}</td><td className="num r">{r.market_share_pct}%</td></tr>)}</tbody></table></div>)}
    </section>
  );
}

function SummaryTab() {
  const toast = useToast();
  const [month, setMonth] = useState(isoDay(new Date()).slice(0, 7));
  const [s, setS] = useState<Summary | null>(null);
  useEffect(() => { api<Summary>(`/rcpa/summary?month=${month}`).then(setS).catch((e) => toast(errMsg(e), true)); }, [month, toast]);
  return (
    <>
      <section className="panel">
        <div className="toolbar"><input className="input" type="month" value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month" /></div>
        {s && !s.products.length ? <Empty title="No data this month" text="Nothing has been filed yet." /> : (
          <div className="table-wrap"><table className="grid"><thead><tr><th>Product</th><th className="r">Entries</th><th className="r">Our Rx</th><th className="r">Market Rx</th><th className="r">Avg share</th></tr></thead>
            <tbody>{(s?.products ?? []).map((p) => <tr key={p.product_id}><td><strong>{p.product_name}</strong></td><td className="num r">{p.entries}</td><td className="num r">{p.own_rx}</td><td className="num r">{p.total_rx}</td><td className="num r">{p.avg_share}%</td></tr>)}</tbody></table></div>)}
      </section>
      {s && s.people.length > 0 && (
        <section className="panel"><div className="pad"><h2>By person</h2></div>
          <div className="table-wrap"><table className="grid"><thead><tr><th>Person</th><th className="r">Entries</th><th className="r">Our Rx</th><th className="r">Avg share</th></tr></thead>
            <tbody>{s.people.map((p) => <tr key={p.user_id}><td>{p.user_name}</td><td className="num r">{p.entries}</td><td className="num r">{p.own_rx}</td><td className="num r">{p.avg_share}%</td></tr>)}</tbody></table></div></section>)}
    </>
  );
}

export function Rcpa() {
  const { me } = useAuth();
  const [tab, setTab] = useState<'enter' | 'entries' | 'summary'>('enter');
  const [tick, setTick] = useState(0);
  const tabs: ['enter' | 'entries' | 'summary', string][] = [['enter', 'File RCPA'], ['entries', 'Entries'], ['summary', 'Summary']];
  return (
    <>
      <div className="page-head"><div><h1>RCPA</h1><p className="muted">Record what the chemist is dispensing against each doctor, and watch your market share.</p></div></div>
      <div className="seg" role="tablist" aria-label="RCPA" style={{ marginBottom: 12 }}>
        {tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      {tab === 'enter' && (me?.user.role === 'admin' ? <section className="panel"><Empty title="Reps file RCPA" text="Entries are filed by field executives against their own plan. Use Entries and Summary to review." /></section> : <Enter onSaved={() => setTick((t) => t + 1)} />)}
      {tab === 'entries' && <Entries refresh={tick} />}
      {tab === 'summary' && <SummaryTab />}
    </>
  );
}
