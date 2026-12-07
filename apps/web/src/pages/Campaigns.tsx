import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { Field, Modal, errMsg, useToast } from '../components/ui';
import { Empty, isoDay, prettyDate } from './fieldKit';

type Campaign = { id: number; name: string; description: string | null; start_date: string; end_date: string; status: string; total: number; done: number; categories: string[] };
type Coverage = { campaign: { id: number; name: string }; people: { userId: number; userName: string; total: number; done: number; doctors: { doctorId: number; name: string; category: string | null; area: string | null; done: boolean; doneDate: string | null }[] }[] };

function NewCampaign({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ name: '', description: '', startDate: isoDay(new Date()), endDate: isoDay(new Date(Date.now() + 30 * 86400000)), categories: '' });
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try {
      const r = await api<{ doctorsAdded: number }>('/campaigns', { json: { name: f.name, description: f.description || undefined, startDate: f.startDate, endDate: f.endDate, categories: f.categories.split(',').map((c) => c.trim()).filter(Boolean), status: 'active' } });
      toast(`Campaign created with ${r.doctorsAdded} doctor calls to cover`); onDone();
    } catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  }
  return (
    <Modal title="New campaign" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" form="camp-form" disabled={busy}>Create campaign</button></>}>
      <form id="camp-form" onSubmit={submit}>
        <Field label="Name"><input className="input" value={f.name} onChange={set('name')} minLength={2} maxLength={150} required /></Field>
        <Field label="What should reps do?"><input className="input" value={f.description} onChange={set('description')} maxLength={500} /></Field>
        <div className="row"><Field label="Starts"><input className="input" type="date" value={f.startDate} onChange={set('startDate')} required /></Field><Field label="Ends"><input className="input" type="date" value={f.endDate} min={f.startDate} onChange={set('endDate')} required /></Field></div>
        <Field label="Doctor categories" hint="Comma separated, e.g. A, B. Leave empty to include every doctor."><input className="input" value={f.categories} onChange={set('categories')} /></Field>
        {error && <p className="error-text" role="alert">{error}</p>}
      </form>
    </Modal>
  );
}

function CoverageView({ id, onBack }: { id: number; onBack: () => void }) {
  const { me } = useAuth();
  const toast = useToast();
  const [c, setC] = useState<Coverage | null>(null);
  const load = useCallback(() => { api<Coverage>(`/campaigns/${id}/coverage`).then(setC).catch((e) => toast(errMsg(e), true)); }, [id, toast]);
  useEffect(() => { load(); }, [load]);
  async function mark(userId: number, doctorId: number, done: boolean) {
    try { await api(`/campaigns/${id}/mark`, { json: { userId, doctorId, done } }); load(); } catch (e) { toast(errMsg(e), true); }
  }
  const canMark = (userId: number) => me?.user.role === 'admin' || userId === me?.user.id || me?.user.role !== 'L1';
  return (
    <>
      <div className="page-head"><div><h1>{c?.campaign.name ?? 'Campaign'}</h1><p className="muted">Tick each doctor once the campaign has been covered.</p></div><button className="btn" onClick={onBack}>Back to campaigns</button></div>
      {c && !c.people.length && <section className="panel"><Empty title="No doctors to cover" text="No active rep has doctors in the selected categories." /></section>}
      {c?.people.map((p) => (
        <section className="panel" key={p.userId}>
          <div className="pad"><h2>{p.userName}</h2><p className="muted">{p.done} of {p.total} covered</p><div className="meter"><i style={{ width: `${p.total ? (p.done / p.total) * 100 : 0}%` }} /></div></div>
          <div className="table-wrap"><table className="grid"><thead><tr><th>Doctor</th><th>Category</th><th>Area</th><th>Covered</th></tr></thead>
            <tbody>{p.doctors.map((d) => (
              <tr key={d.doctorId}><td>{d.name}</td><td>{d.category ?? '–'}</td><td>{d.area ?? '–'}</td>
                <td><label><input type="checkbox" checked={d.done} disabled={!canMark(p.userId)} onChange={(e) => mark(p.userId, d.doctorId, e.target.checked)} aria-label={`${d.name} covered`} /> {d.done && d.doneDate ? prettyDate(d.doneDate.slice(0, 10)) : ''}</label></td></tr>))}</tbody></table></div>
        </section>))}
    </>
  );
}

export function Campaigns() {
  const { me } = useAuth();
  const toast = useToast();
  const [rows, setRows] = useState<Campaign[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const load = useCallback(() => { api<Campaign[]>('/campaigns').then(setRows).catch((e) => toast(errMsg(e), true)); }, [toast]);
  useEffect(() => { load(); }, [load]);
  async function setStatus(c: Campaign, status: string) {
    try { await api(`/campaigns/${c.id}`, { method: 'PUT', json: { name: c.name, description: c.description || undefined, startDate: c.start_date.slice(0, 10), endDate: c.end_date.slice(0, 10), categories: c.categories, status } }); load(); }
    catch (e) { toast(errMsg(e), true); }
  }
  async function reseed(c: Campaign) {
    try { const r = await api<{ doctorsAdded: number }>(`/campaigns/${c.id}/seed`, { method: 'POST' }); toast(r.doctorsAdded ? `${r.doctorsAdded} new doctor calls added` : 'Nothing new to add'); load(); } catch (e) { toast(errMsg(e), true); }
  }
  if (open) return <CoverageView id={open} onBack={() => { setOpen(null); load(); }} />;
  const admin = me?.user.role === 'admin';
  return (
    <>
      <div className="page-head"><div><h1>Campaigns</h1><p className="muted">Product pushes and drives with a coverage target for every rep.</p></div>{admin && <button className="btn primary" onClick={() => setAdding(true)}>New campaign</button>}</div>
      <section className="panel">
        {rows && !rows.length ? <Empty title="No campaigns" text={admin ? 'Create one to give your team a coverage goal.' : 'Nothing has been assigned to you.'} /> : (
          <div className="table-wrap"><table className="grid"><thead><tr><th>Campaign</th><th>Dates</th><th>Status</th><th>Coverage</th><th /></tr></thead>
            <tbody>{(rows ?? []).map((c) => (
              <tr key={c.id}><td><strong>{c.name}</strong><br /><span className="muted">{c.description ?? ''}{c.categories.length ? ` Categories: ${c.categories.join(', ')}` : ''}</span></td>
                <td className="nowrap">{prettyDate(c.start_date.slice(0, 10))} – {prettyDate(c.end_date.slice(0, 10))}</td>
                <td><span className={`tag ${c.status === 'active' ? 'approved' : 'off'}`}>{c.status}</span></td>
                <td style={{ minWidth: 150 }}>{c.done} / {c.total}<div className="meter"><i style={{ width: `${c.total ? (c.done / c.total) * 100 : 0}%` }} /></div></td>
                <td className="r nowrap"><button className="btn quiet" onClick={() => setOpen(c.id)}>Open</button>
                  {admin && <><button className="btn quiet" onClick={() => reseed(c)}>Add new doctors</button><button className="btn quiet" onClick={() => setStatus(c, c.status === 'active' ? 'closed' : 'active')}>{c.status === 'active' ? 'Close' : 'Reopen'}</button></>}</td></tr>))}</tbody></table></div>)}
      </section>
      {adding && <NewCampaign onClose={() => setAdding(false)} onDone={() => { setAdding(false); load(); }} />}
    </>
  );
}
