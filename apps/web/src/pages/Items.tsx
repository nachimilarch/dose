import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, tokenStore } from '../api';
import { useAuth } from '../auth';
import { downloadWithAuth } from '../components/ImportDialog';
import { Field, Modal, errMsg, useToast } from '../components/ui';
import { Empty, daysAgo, isoDay, prettyDate, usePeople } from './fieldKit';

type Item = { id: number; kind: 'sample' | 'gift' | 'literature'; name: string; product_name: string | null; is_active: boolean; unit_value: number | string | null };
type Ucpmp = {
  year: number; label: string; packsPerDoctor: number; salesPct: number; salesInDose: number | null; sampleCap: number | null;
  rows: { doctorId: number; doctor: string; kind: string; item: string; qty: number; value: number | null; valueMissing: boolean; over: boolean }[];
  totals: { sampleValue: number; reminderValue: number; overLimit: number; valueMissing: number };
};
type Stock = { user_id: number; user_name: string; item_id: number; kind: string; item_name: string; qty: number };
type Req = { id: number; user_id: number; user_name: string; item_name: string; kind: string; qty: number; note: string | null; status: 'Pending' | 'Approved' | 'Rejected'; created_at: string };
type Given = { user_name: string; doctor_name: string; category: string | null; kind: string; item_name: string; qty: number; calls: number };
const KIND_LABEL: Record<string, string> = { sample: 'Sample', gift: 'Brand reminder', literature: 'Literature' };

function Pick({ items, value, onChange }: { items: Item[]; value: string; onChange: (v: string) => void }) {
  return (
    <select className="input" value={value} onChange={(e) => onChange(e.target.value)} required>
      <option value="">Choose an item…</option>
      {items.map((i) => <option key={i.id} value={i.id}>{KIND_LABEL[i.kind]}: {i.name}</option>)}
    </select>
  );
}

function RequestDialog({ items, onDone, onClose }: { items: Item[]; onDone: () => void; onClose: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ itemId: '', qty: '10', note: '' });
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try { await api('/items/requests', { json: { itemId: Number(f.itemId), qty: Number(f.qty), note: f.note || undefined } }); toast('Request sent to your manager'); onDone(); }
    catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  }
  return (
    <Modal title="Request stock" onClose={onClose} footer={<><button className="btn" type="button" onClick={onClose}>Cancel</button><button className="btn primary" form="req-form" disabled={busy}>Send request</button></>}>
      <form id="req-form" onSubmit={submit}>
        <Field label="Item"><Pick items={items} value={f.itemId} onChange={(v) => setF({ ...f, itemId: v })} /></Field>
        <Field label="Quantity"><input className="input" type="number" min="1" value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} required /></Field>
        <Field label="Note"><input className="input" value={f.note} maxLength={255} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
        {error && <p className="error-text" role="alert">{error}</p>}
      </form>
    </Modal>
  );
}

function IssueDialog({ items, onDone, onClose }: { items: Item[]; onDone: () => void; onClose: () => void }) {
  const toast = useToast();
  const people = usePeople(true);
  const [f, setF] = useState({ userId: '', itemId: '', qty: '10', note: '' });
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try { await api('/items/issue', { json: { userId: Number(f.userId), itemId: Number(f.itemId), qty: Number(f.qty), note: f.note || undefined } }); toast('Stock issued'); onDone(); }
    catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  }
  return (
    <Modal title="Issue stock" onClose={onClose} footer={<><button className="btn" type="button" onClick={onClose}>Cancel</button><button className="btn primary" form="issue-form" disabled={busy}>Issue</button></>}>
      <form id="issue-form" onSubmit={submit}>
        <Field label="To"><select className="input" value={f.userId} onChange={(e) => setF({ ...f, userId: e.target.value })} required><option value="">Choose a person…</option>{people.filter((p) => p.status === 'active' && p.role !== 'admin').map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select></Field>
        <Field label="Item"><Pick items={items} value={f.itemId} onChange={(v) => setF({ ...f, itemId: v })} /></Field>
        <Field label="Quantity"><input className="input" type="number" min="1" value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} required /></Field>
        <Field label="Note"><input className="input" value={f.note} maxLength={255} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
        {error && <p className="error-text" role="alert">{error}</p>}
      </form>
    </Modal>
  );
}

/** Yearly record of samples and brand reminders per doctor, for the company's UCPMP self-declaration. */
function UcpmpReport() {
  const toast = useToast();
  const now = new Date(); const current = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  const [year, setYear] = useState(current);
  const [r, setR] = useState<Ucpmp | null>(null);
  useEffect(() => { setR(null); api<Ucpmp>(`/items/ucpmp?year=${year}`).then(setR).catch((e) => toast(errMsg(e), true)); }, [year, toast]);
  const get = (detail: boolean) => downloadWithAuth(`/items/ucpmp?year=${year}&format=csv${detail ? '&detail=1' : ''}`, `ucpmp-${year}${detail ? '-every-call' : ''}.csv`).catch((e) => toast(errMsg(e), true));
  const rs = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
  return <>
    <div className="toolbar">
      <select className="input" value={year} onChange={(e) => setYear(Number(e.target.value))} aria-label="Financial year">{[0, 1, 2].map((n) => current - n).map((y) => <option key={y} value={y}>April {y} to March {y + 1}</option>)}</select>
      <button className="btn" onClick={() => get(false)}>Download summary</button><button className="btn" onClick={() => get(true)}>Download every call</button>
    </div>
    {r && <div className="pad">
      <p>Samples worth <strong>{rs(r.totals.sampleValue)}</strong>{r.sampleCap != null && r.salesInDose ? <> of the {rs(r.sampleCap)} allowed ({r.salesPct}% of the {rs(r.salesInDose)} sales recorded in DOSE)</> : <>. The code allows up to {r.salesPct}% of your domestic sales; no sales are recorded in DOSE to compare with</>}. Brand reminders worth <strong>{rs(r.totals.reminderValue)}</strong>.</p>
      {r.totals.overLimit > 0 && <div className="banner warn">{r.totals.overLimit} case{r.totals.overLimit === 1 ? ' is' : 's are'} over {r.packsPerDoctor} packs of one drug for one doctor.</div>}
      {r.totals.valueMissing > 0 && <div className="banner warn">{r.totals.valueMissing} row{r.totals.valueMissing === 1 ? ' has' : 's have'} no value. Add the value of each item in Catalogue so the totals are right.</div>}
      <p className="muted small">Use this for the yearly self-declaration under UCPMP 2024, due within two months of 31 March.</p>
    </div>}
    {r && (r.rows.length === 0 ? <Empty title="Nothing given this year" text="Samples and brand reminders given in calls show here, by doctor." /> : (
      <div className="table-wrap"><table className="grid"><thead><tr><th>Doctor</th><th>Type</th><th>Item</th><th className="r">Qty</th><th className="r">Value</th><th /></tr></thead>
        <tbody>{r.rows.map((x, i) => <tr key={i}><td>{x.doctor}</td><td>{KIND_LABEL[x.kind]}</td><td>{x.item}</td><td className="num r">{x.qty}</td><td className="num r">{x.valueMissing || x.value == null ? 'Not set' : rs(x.value)}</td><td>{x.over && <span className="tag rejected">Over limit</span>}</td></tr>)}</tbody></table></div>))}
  </>;
}

export function Items() {
  const { me } = useAuth();
  const toast = useToast();
  const role = me?.user.role;
  const manager = role !== 'L1';
  const [tab, setTab] = useState<'stock' | 'requests' | 'given' | 'ucpmp' | 'catalogue'>('stock');
  const [items, setItems] = useState<Item[]>([]);
  const [stock, setStock] = useState<Stock[] | null>(null);
  const [reqs, setReqs] = useState<Req[] | null>(null);
  const [given, setGiven] = useState<Given[] | null>(null);
  const [from, setFrom] = useState(daysAgo(30)); const [to, setTo] = useState(isoDay(new Date()));
  const [dialog, setDialog] = useState<'request' | 'issue' | null>(null);
  const [newItem, setNewItem] = useState({ kind: 'sample', name: '', unitValue: '' });

  const loadItems = useCallback(() => { api<Item[]>(`/items${role === 'admin' ? '?all=1' : ''}`).then(setItems).catch((e) => toast(errMsg(e), true)); }, [role, toast]);
  const loadStock = useCallback(() => { api<Stock[]>('/items/stock').then(setStock).catch((e) => toast(errMsg(e), true)); }, [toast]);
  const loadReqs = useCallback(() => { api<Req[]>('/items/requests').then(setReqs).catch((e) => toast(errMsg(e), true)); }, [toast]);
  useEffect(() => { loadItems(); loadStock(); loadReqs(); }, [loadItems, loadStock, loadReqs]);
  useEffect(() => { if (tab === 'given' && manager) api<Given[]>(`/items/report?from=${from}&to=${to}`).then(setGiven).catch((e) => toast(errMsg(e), true)); }, [tab, from, to, manager, toast]);

  async function decide(id: number, status: 'Approved' | 'Rejected') {
    try { await api(`/items/requests/${id}/decision`, { method: 'PATCH', json: { status } }); toast(status); loadReqs(); loadStock(); } catch (e) { toast(errMsg(e), true); }
  }
  async function addItem(e: FormEvent) {
    e.preventDefault();
    try { await api('/items', { json: { kind: newItem.kind, name: newItem.name, ...(newItem.unitValue ? { unitValue: Number(newItem.unitValue) } : {}) } }); setNewItem({ ...newItem, name: '', unitValue: '' }); toast('Item added'); loadItems(); } catch (err) { toast(errMsg(err), true); }
  }
  async function setValue(i: Item, v: string) {
    if ((v === '' ? null : Number(v)) === (i.unit_value == null ? null : Number(i.unit_value))) return;
    try { await api(`/items/${i.id}`, { method: 'PATCH', json: { unitValue: v === '' ? null : Number(v) } }); toast('Value saved'); } catch (err) { toast(errMsg(err), true); }
    loadItems();
  }
  async function toggle(i: Item) {
    try { await api(`/items/${i.id}`, { method: 'PATCH', json: { isActive: !i.is_active } }); loadItems(); } catch (err) { toast(errMsg(err), true); }
  }
  async function csv() {
    const r = await fetch(`/api/items/report?from=${from}&to=${to}&format=csv`, { headers: { Authorization: `Bearer ${tokenStore.get()}` } });
    const url = URL.createObjectURL(await r.blob()); const a = document.createElement('a'); a.href = url; a.download = 'items-given.csv'; a.click(); URL.revokeObjectURL(url);
  }

  const active = items.filter((i) => i.is_active);
  const tabs: [typeof tab, string][] = [['stock', 'Stock'], ['requests', 'Requests'], ...(manager ? [['given', 'Given to doctors'] as [typeof tab, string]] : []), ...(role === 'admin' ? [['ucpmp', 'UCPMP report'] as [typeof tab, string], ['catalogue', 'Catalogue'] as [typeof tab, string]] : [])];
  const pending = (reqs ?? []).filter((r) => r.status === 'Pending').length;

  return (
    <>
      <div className="page-head"><div><h1>Samples &amp; inputs</h1><p className="muted">{manager ? 'Issue stock to your team, approve their requests, and see what reached doctors.' : 'Your sample, brand reminder and literature stock. Give items during a doctor call and they come off your balance.'}</p></div>
        <div className="head-actions">
          {manager && <button className="btn" onClick={() => setDialog('issue')}>Issue stock</button>}
          <button className="btn primary" onClick={() => setDialog('request')}>Request stock</button>
        </div></div>
      <section className="panel">
        <div className="toolbar"><div className="seg" role="tablist">{tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}{k === 'requests' && manager && pending ? ` (${pending})` : ''}</button>)}</div></div>

        {tab === 'stock' && (stock && stock.length === 0
          ? <Empty title="No stock yet" text="Ask your manager to issue stock, or send a request." />
          : <div className="table-wrap"><table className="grid"><thead><tr>{manager && <th>Person</th>}<th>Type</th><th>Item</th><th className="r">In hand</th></tr></thead>
            <tbody>{(stock ?? []).map((s) => <tr key={`${s.user_id}-${s.item_id}`}>{manager && <td>{s.user_name}</td>}<td>{KIND_LABEL[s.kind]}</td><td>{s.item_name}</td><td className="num r">{s.qty}</td></tr>)}</tbody></table></div>)}

        {tab === 'requests' && (reqs && reqs.length === 0
          ? <Empty title="No requests" text="Stock requests and their decisions appear here." />
          : <div className="table-wrap"><table className="grid"><thead><tr><th>Date</th><th>Who</th><th>Item</th><th className="r">Qty</th><th>Note</th><th>Status</th><th /></tr></thead>
            <tbody>{(reqs ?? []).map((r) => <tr key={r.id}><td>{prettyDate(r.created_at.slice(0, 10))}</td><td>{r.user_name}</td><td>{r.item_name}</td><td className="num r">{r.qty}</td><td>{r.note ?? '–'}</td><td><span className={`tag ${r.status.toLowerCase()}`}>{r.status}</span></td>
              <td className="r">{manager && r.status === 'Pending' && r.user_id !== me?.user.id && <><button className="btn quiet" onClick={() => decide(r.id, 'Approved')}>Approve</button><button className="btn quiet danger" onClick={() => decide(r.id, 'Rejected')}>Reject</button></>}</td></tr>)}</tbody></table></div>)}

        {tab === 'given' && manager && <>
          <div className="toolbar"><input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From" /><input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To" /><button className="btn" onClick={csv}>Download CSV</button></div>
          {given && given.length === 0 ? <Empty title="Nothing given in this period" text="Items handed over in doctor calls show here." /> : (
            <div className="table-wrap"><table className="grid"><thead><tr><th>Rep</th><th>Doctor</th><th>Class</th><th>Item</th><th className="r">Qty</th><th className="r">Calls</th></tr></thead>
              <tbody>{(given ?? []).map((g, i) => <tr key={i}><td>{g.user_name}</td><td>{g.doctor_name}</td><td>{g.category ?? '–'}</td><td>{g.item_name}</td><td className="num r">{g.qty}</td><td className="num r">{g.calls}</td></tr>)}</tbody></table></div>)}
        </>}

        {tab === 'ucpmp' && role === 'admin' && <UcpmpReport />}

        {tab === 'catalogue' && role === 'admin' && <>
          <p className="muted pad" style={{ paddingBottom: 0 }}>The value of one unit is used in the yearly UCPMP report. A brand reminder may not be worth more than ₹1,000, and personal gifts to doctors are not allowed.</p>
          <form className="toolbar" onSubmit={addItem}>
            <select className="input" value={newItem.kind} onChange={(e) => setNewItem({ ...newItem, kind: e.target.value })} aria-label="Type"><option value="sample">Sample</option><option value="gift">Brand reminder</option><option value="literature">Literature</option></select>
            <input className="input" placeholder="Name, e.g. Cardio Plus 10s" value={newItem.name} onChange={(e) => setNewItem({ ...newItem, name: e.target.value })} required minLength={2} maxLength={150} />
            <input className="input" type="number" min="0" step="0.01" placeholder="Value of one (₹)" aria-label="Value of one in rupees" value={newItem.unitValue} onChange={(e) => setNewItem({ ...newItem, unitValue: e.target.value })} style={{ maxWidth: 170 }} />
            <button className="btn primary">Add</button>
          </form>
          <div className="table-wrap"><table className="grid"><thead><tr><th>Type</th><th>Name</th><th>Value of one (₹)</th><th>Status</th><th /></tr></thead>
            <tbody>{items.map((i) => <tr key={i.id}><td>{KIND_LABEL[i.kind]}</td><td>{i.name}</td><td><input key={String(i.unit_value)} className="input num" type="number" min="0" step="0.01" style={{ maxWidth: 130 }} defaultValue={i.unit_value ?? ''} aria-label={`Value of one ${i.name}`} onBlur={(e) => setValue(i, e.target.value)} /></td><td><span className={`tag ${i.is_active ? 'approved' : 'off'}`}>{i.is_active ? 'Active' : 'Hidden'}</span></td><td className="r"><button className="btn quiet" onClick={() => toggle(i)}>{i.is_active ? 'Hide' : 'Show'}</button></td></tr>)}</tbody></table></div>
        </>}
      </section>
      {dialog === 'request' && <RequestDialog items={active} onClose={() => setDialog(null)} onDone={() => { setDialog(null); loadReqs(); }} />}
      {dialog === 'issue' && <IssueDialog items={active} onClose={() => setDialog(null)} onDone={() => { setDialog(null); loadStock(); }} />}
    </>
  );
}
