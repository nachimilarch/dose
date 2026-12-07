import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { Field, Modal, errMsg, useToast } from '../components/ui';
import { Empty } from './fieldKit';

export type Party = { id: number; type: 'customer' | 'vendor'; name: string; gstin: string | null; address: string | null; phone: string | null; dl_number: string | null; credit_days: number; is_active: number };

function PartyForm({ party, type, onClose, onDone }: { party: Party | null; type: 'customer' | 'vendor'; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ name: party?.name ?? '', gstin: party?.gstin ?? '', address: party?.address ?? '', phone: party?.phone ?? '', dlNumber: party?.dl_number ?? '', creditDays: String(party?.credit_days ?? 30), isActive: party ? !!party.is_active : true });
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    const json = { type: party?.type ?? type, name: f.name, gstin: f.gstin.toUpperCase(), address: f.address || undefined, phone: f.phone || undefined, dlNumber: f.dlNumber || undefined, creditDays: Number(f.creditDays) || 0, isActive: f.isActive };
    try { await api(party ? `/parties/${party.id}` : '/parties', { method: party ? 'PUT' : 'POST', json }); toast('Saved'); onDone(); }
    catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  }
  return (
    <Modal title={party ? `Edit ${party.name}` : `New ${type}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" form="party-form" disabled={busy}>Save</button></>}>
      <form id="party-form" onSubmit={submit}>
        <Field label="Name"><input className="input" value={f.name} onChange={set('name')} minLength={2} maxLength={150} required /></Field>
        <div className="row"><Field label="GSTIN" hint="Optional. Needed for GST-registered customers."><input className="input" value={f.gstin} onChange={set('gstin')} maxLength={15} /></Field><Field label="Phone"><input className="input" value={f.phone} onChange={set('phone')} maxLength={20} /></Field></div>
        <Field label="Address"><input className="input" value={f.address} onChange={set('address')} maxLength={255} /></Field>
        <div className="row"><Field label="Drug licence no."><input className="input" value={f.dlNumber} onChange={set('dlNumber')} maxLength={40} /></Field>
          {(party?.type ?? type) === 'customer' && <Field label="Credit days" hint="Payment is due this many days after the invoice."><input className="input" type="number" min="0" max="365" value={f.creditDays} onChange={set('creditDays')} /></Field>}</div>
        {party && <label><input type="checkbox" checked={f.isActive} onChange={(e) => setF((s) => ({ ...s, isActive: e.target.checked }))} /> Active</label>}
        {error && <p className="error-text" role="alert">{error}</p>}
      </form>
    </Modal>
  );
}

export function Parties() {
  const { me } = useAuth();
  const toast = useToast();
  const admin = me?.user.role === 'admin';
  const [type, setType] = useState<'customer' | 'vendor'>('customer');
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<Party[] | null>(null);
  const [edit, setEdit] = useState<Party | 'new' | null>(null);
  const load = useCallback(() => { api<Party[]>(`/parties?type=${type}&q=${encodeURIComponent(q)}`).then(setRows).catch((e) => toast(errMsg(e), true)); }, [type, q, toast]);
  useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t); }, [load]);
  return (
    <>
      <div className="page-head"><div><h1>Customers &amp; vendors</h1><p className="muted">Stockists and hospitals you bill, and the suppliers you buy from.</p></div>{admin && <button className="btn primary" onClick={() => setEdit('new')}>New {type}</button>}</div>
      <section className="panel">
        <div className="toolbar">
          <div className="seg" role="tablist" aria-label="Type"><button role="tab" aria-selected={type === 'customer'} className={type === 'customer' ? 'on' : ''} onClick={() => setType('customer')}>Customers</button><button role="tab" aria-selected={type === 'vendor'} className={type === 'vendor' ? 'on' : ''} onClick={() => setType('vendor')}>Vendors</button></div>
          <input className="input" placeholder="Search by name" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" />
        </div>
        {rows && !rows.length ? <Empty title={`No ${type}s yet`} text={admin ? `Add your first ${type}.` : 'Nothing here yet.'} /> : (
          <div className="table-wrap"><table className="grid"><thead><tr><th>Name</th><th>GSTIN</th><th>Phone</th>{type === 'customer' && <th className="r">Credit days</th>}<th>Status</th><th /></tr></thead>
            <tbody>{(rows ?? []).map((p) => <tr key={p.id}><td><strong>{p.name}</strong><br /><span className="muted">{p.address ?? ''}</span></td><td className="nowrap">{p.gstin ?? '–'}</td><td>{p.phone ?? '–'}</td>{type === 'customer' && <td className="num r">{p.credit_days}</td>}
              <td><span className={`tag ${p.is_active ? 'approved' : 'off'}`}>{p.is_active ? 'Active' : 'Inactive'}</span></td><td className="r">{admin && <button className="btn quiet" onClick={() => setEdit(p)}>Edit</button>}</td></tr>)}</tbody></table></div>)}
      </section>
      {edit && <PartyForm party={edit === 'new' ? null : edit} type={type} onClose={() => setEdit(null)} onDone={() => { setEdit(null); load(); }} />}
    </>
  );
}
