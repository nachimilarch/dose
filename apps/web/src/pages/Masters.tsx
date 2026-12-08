import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { Field, Modal, errMsg, useToast } from '../components/ui';
import { ImportDialog } from '../components/ImportDialog';
import { Empty, usePeople } from './fieldKit';

type Row = Record<string, any> & { id: number; name: string };

type Cfg = {
  path: 'doctors' | 'chemists'; title: string; noun: string; blurb: string;
  fields: { key: string; label: string; wide?: boolean; date?: boolean }[];
  columns: { key: string; label: string }[];
  importIntro: string;
};
const DOCTORS: Cfg = {
  path: 'doctors', title: 'Doctors', noun: 'doctor', blurb: 'The doctors your team visits.',
  fields: [{ key: 'name', label: 'Name' }, { key: 'code', label: 'Your own ID (optional)' }, { key: 'category', label: 'Category' }, { key: 'speciality', label: 'Speciality' }, { key: 'area', label: 'Area' }, { key: 'hq', label: 'HQ' }, { key: 'phone', label: 'Phone' }, { key: 'birthday', label: 'Birthday', date: true }, { key: 'anniversary', label: 'Anniversary', date: true }, { key: 'address', label: 'Address', wide: true }],
  columns: [{ key: 'name', label: 'Name' }, { key: 'speciality', label: 'Speciality' }, { key: 'category', label: 'Cat.' }, { key: 'area', label: 'Area' }, { key: 'phone', label: 'Phone' }],
  importIntro: 'Upload a .csv or .xlsx file. A doctor is matched by your own ID, or by name and area, so uploading the same sheet again updates instead of duplicating. Blank cells never erase existing details. Use the assigned_to column (usernames, separated by ;) to give doctors to reps.',
};
const CHEMISTS: Cfg = {
  path: 'chemists', title: 'Chemists', noun: 'chemist', blurb: 'Chemists and stockists your team serves.',
  fields: [{ key: 'name', label: 'Name' }, { key: 'code', label: 'Your own ID (optional)' }, { key: 'type', label: 'Type' }, { key: 'phone', label: 'Phone' }, { key: 'dl_number', label: 'Drug licence no.' }, { key: 'gst_number', label: 'GSTIN' }, { key: 'address', label: 'Address', wide: true }],
  columns: [{ key: 'name', label: 'Name' }, { key: 'type', label: 'Type' }, { key: 'address', label: 'Address' }, { key: 'phone', label: 'Phone' }, { key: 'gst_number', label: 'GSTIN' }],
  importIntro: 'Upload a .csv or .xlsx file. A chemist is matched by your own ID, or by name and address, so uploading the same sheet again updates instead of duplicating. Use the assigned_to column (usernames, separated by ;) to give chemists to reps.',
};

function AddDialog({ cfg, existing, onDone, onClose }: { cfg: Cfg; existing?: Row; onDone: () => void; onClose: () => void }) {
  const toast = useToast();
  const { me } = useAuth();
  const rep = me?.user.role === 'L1';
  const people = usePeople(!rep);
  const [f, setF] = useState<Record<string, string>>(() => Object.fromEntries(cfg.fields.filter((x) => existing?.[x.key] != null).map((x) => [x.key, x.date ? String(existing![x.key]).slice(0, 10) : String(existing![x.key])])));
  const [exStation, setExStation] = useState(!!existing?.ex_station);
  const [assign, setAssign] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    const body: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(f)) if (v.trim()) body[k] = v.trim();
    if (cfg.path === 'doctors') body.exStation = exStation;
    if (assign && !existing) body.assignTo = [Number(assign)];
    try { await api(existing ? `/${cfg.path}/${existing.id}` : `/${cfg.path}`, { method: existing ? 'PUT' : 'POST', json: body }); toast(existing ? 'Saved' : `${cfg.noun[0].toUpperCase()}${cfg.noun.slice(1)} added`); onDone(); }
    catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  }
  return (
    <Modal title={existing ? `Edit ${existing.name}` : `Add ${cfg.noun}`} onClose={onClose} footer={<><button className="btn" type="button" onClick={onClose}>Cancel</button><button className="btn primary" form="master-form" disabled={busy}>{existing ? 'Save' : `Add ${cfg.noun}`}</button></>}>
      <form id="master-form" onSubmit={submit}>
        <div className="row">
          {cfg.fields.filter((x) => !x.wide).map((x) => <Field key={x.key} label={x.label}><input className="input" type={x.date ? 'date' : 'text'} value={f[x.key] ?? ''} onChange={(e) => setF((s) => ({ ...s, [x.key]: e.target.value }))} required={x.key === 'name'} /></Field>)}
        </div>
        {cfg.fields.filter((x) => x.wide).map((x) => <Field key={x.key} label={x.label}><input className="input" value={f[x.key] ?? ''} onChange={(e) => setF((s) => ({ ...s, [x.key]: e.target.value }))} /></Field>)}
        {cfg.path === 'doctors' && <label><input type="checkbox" checked={exStation} onChange={(e) => setExStation(e.target.checked)} /> Ex-station (outside the rep's headquarters town; earns a travel allowance)</label>}
        {rep && !existing && <p className="muted" style={{ fontSize: 13 }}>The doctor is added to your own list.</p>}
        {!rep && !existing && people.length > 0 && <Field label="Assign to"><select className="input" value={assign} onChange={(e) => setAssign(e.target.value)}><option value="">Nobody yet</option>{people.filter((p) => p.status === 'active').map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select></Field>}
        {error && <p className="error-text" role="alert">{error}</p>}
      </form>
    </Modal>
  );
}

/** Reps keep a doctor's contact details current (Cipher2.0's Edit on the doctor list): phone, address, birthday, anniversary. */
function DetailsDialog({ doc, onDone, onClose }: { doc: Row; onDone: () => void; onClose: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ phone: doc.phone ?? '', address: doc.address ?? '', birthday: doc.birthday ? String(doc.birthday).slice(0, 10) : '', anniversary: doc.anniversary ? String(doc.anniversary).slice(0, 10) : '' });
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try { await api(`/doctors/${doc.id}/details`, { method: 'PATCH', json: { phone: f.phone || null, address: f.address || null, birthday: f.birthday || null, anniversary: f.anniversary || null } }); toast('Saved'); onDone(); }
    catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  }
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  return (
    <Modal title={`Edit ${doc.name}`} onClose={onClose} footer={<><button className="btn" type="button" onClick={onClose}>Cancel</button><button className="btn primary" form="details-form" disabled={busy}>Save</button></>}>
      <form id="details-form" onSubmit={submit}>
        <div className="row">
          <Field label="Phone"><input className="input" inputMode="tel" value={f.phone} onChange={set('phone')} maxLength={20} /></Field>
          <Field label="Birthday"><input className="input" type="date" value={f.birthday} onChange={set('birthday')} /></Field>
          <Field label="Anniversary"><input className="input" type="date" value={f.anniversary} onChange={set('anniversary')} /></Field>
        </div>
        <Field label="Address"><input className="input" value={f.address} onChange={set('address')} maxLength={255} /></Field>
        {error && <p className="error-text" role="alert">{error}</p>}
      </form>
    </Modal>
  );
}

function MasterList({ cfg }: { cfg: Cfg }) {
  const { me } = useAuth();
  const toast = useToast();
  const isAdmin = me?.user.role === 'admin';
  const rep = me?.user.role === 'L1';
  // Doctors: everyone adds (reps to their own list, as in Cipher2.0). Chemists: managers and admin.
  const canAdd = cfg.path === 'doctors' || !rep;
  const [rows, setRows] = useState<Row[] | null>(null);
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Row | null>(null);
  const [importing, setImporting] = useState(false);
  const [detailsOf, setDetailsOf] = useState<Row | null>(null);
  async function removeMine(r: Row) {
    if (!confirm(`Remove ${r.name} from your list? Your future plans for this doctor are removed too; past calls stay.`)) return;
    try { await api(`/doctors/${r.id}/assignments/${me!.user.id}`, { method: 'DELETE' }); toast('Removed from your list'); load(); } catch (e) { toast(errMsg(e), true); }
  }
  async function removeDoctor(r: Row) {
    if (!confirm(`Delete ${r.name} from the company? A doctor with call history is switched off instead and the history stays.`)) return;
    try {
      const x = await api<{ removed: boolean }>(`/doctors/${r.id}`, { method: 'DELETE' });
      toast(x.removed ? 'Doctor deleted' : 'Doctor has call history, so was switched off instead'); load();
    } catch (e) { toast(errMsg(e), true); }
  }
  const load = useCallback(() => { api<Row[]>(`/${cfg.path}`).then(setRows).catch((e) => toast(errMsg(e), true)); }, [cfg.path, toast]);
  useEffect(() => { setRows(null); setQ(''); load(); }, [load]);
  const shown = useMemo(() => (rows ?? []).filter((r) => !q || Object.values(r).some((v) => String(v ?? '').toLowerCase().includes(q.toLowerCase()))), [rows, q]);

  return (
    <>
      <div className="page-head"><div><h1>{cfg.title}</h1><p className="muted">{cfg.blurb}</p></div>
        <div className="actions">
          {isAdmin && <button className="btn" onClick={() => setImporting(true)}>Import from file</button>}
          {canAdd && <button className="btn primary" onClick={() => setAdding(true)}>Add {cfg.noun}</button>}
        </div></div>
      <section className="panel">
        <div className="toolbar"><input className="input" type="search" placeholder={`Search ${cfg.title.toLowerCase()}`} value={q} onChange={(e) => setQ(e.target.value)} aria-label={`Search ${cfg.title.toLowerCase()}`} /><span className="spacer" /><span className="muted">{rows ? `${shown.length} of ${rows.length}` : ''}</span></div>
        {rows && rows.length === 0
          ? <Empty title={`No ${cfg.title.toLowerCase()} yet`} text={isAdmin ? 'Import your list from a spreadsheet, or add them one by one.' : cfg.path === 'doctors' ? 'Add the doctors you visit, or ask your manager to assign them.' : 'Nothing has been assigned to you yet.'} />
          : <div className="table-wrap"><table className="grid"><thead><tr>{cfg.columns.map((c) => <th key={c.key}>{c.label}</th>)}{cfg.path === 'doctors' && <><th>Ex-station</th><th /></>}</tr></thead>
            <tbody>{shown.map((r) => <tr key={r.id}>{cfg.columns.map((c, i) => <td key={c.key}>{i === 0 ? <strong>{r[c.key]}</strong> : (r[c.key] ?? '–')}</td>)}{cfg.path === 'doctors' && <><td>{r.ex_station ? <span className="tag pending">Ex-station</span> : '–'}</td><td className="r nowrap">{rep
              ? <><button className="btn quiet" onClick={() => setDetailsOf(r)} aria-label={`Edit ${r.name}`}>Edit</button><button className="btn quiet danger" onClick={() => removeMine(r)} aria-label={`Remove ${r.name} from my list`}>Remove</button></>
              : <><button className="btn quiet" onClick={() => setEditing(r)} aria-label={`Edit ${r.name}`}>Edit</button>{isAdmin && <button className="btn quiet danger" onClick={() => removeDoctor(r)} aria-label={`Delete ${r.name}`}>Delete</button>}</>}</td></>}</tr>)}</tbody></table></div>}
      </section>
      {adding && <AddDialog cfg={cfg} onClose={() => setAdding(false)} onDone={() => { setAdding(false); load(); }} />}
      {editing && <AddDialog cfg={cfg} existing={editing} onClose={() => setEditing(null)} onDone={() => { setEditing(null); load(); }} />}
      {detailsOf && <DetailsDialog doc={detailsOf} onClose={() => setDetailsOf(null)} onDone={() => { setDetailsOf(null); load(); }} />}
      {importing && <ImportDialog path={cfg.path} noun={cfg.noun} intro={cfg.importIntro} onClose={() => setImporting(false)} onDone={load} />}
    </>
  );
}

export const Doctors = () => <MasterList cfg={DOCTORS} />;
export const Chemists = () => <MasterList cfg={CHEMISTS} />;
