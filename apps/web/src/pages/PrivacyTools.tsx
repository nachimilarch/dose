import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';
import { Field, Modal, errMsg, useToast } from '../components/ui';
import { downloadWithAuth } from '../components/ImportDialog';
import { REQUEST_KIND as KIND } from '../components/MyPrivacyRequests';
import { Empty } from './fieldKit';

type Notice = { action: 'granted' | 'withdrawn'; version: string; current: boolean; at: string } | null;
type Person = { id: number; name: string; username: string; role: string; notices: Record<string, Notice> };
type Req = { id: number; subject_kind: string; subject_ref: string | null; subject_name: string; kind: string; details: string | null; status: string; received_on: string; due_on: string; outcome: string | null; overdue: boolean; handled_by_name: string | null };
type Retention = Record<string, { label: string; min: number; suggested?: number | null; days: number | null }>;
type AuditRow = { id: number; user_name: string | null; action: string; entity: string | null; entity_id: string | null; meta: string | null; created_at: string };
type Ai = { enabled: boolean; disclosure: { version: string; text: string } };
type Doctor = { id: number; name: string; area?: string | null };

const day = (s: string | null) => (s ? String(s).slice(0, 10) : '');
const when = (s: string) => new Date(s).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** Admin tools for personal data: notice acknowledgements, data requests, exports, doctor erasure, retention, audit log. */
export function PrivacyTools() {
  const toast = useToast();
  const [people, setPeople] = useState<Person[] | null>(null);
  const [reqs, setReqs] = useState<Req[] | null>(null);
  const [ret, setRet] = useState<Retention | null>(null);
  const [log, setLog] = useState<AuditRow[] | null>(null);
  const [show, setShow] = useState<'changes' | 'signins'>('changes');
  const [ai, setAi] = useState<Ai | null>(null);
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [adding, setAdding] = useState(false);
  const [erase, setErase] = useState<Doctor | null>(null);
  const [closing, setClosing] = useState<Req | null>(null);

  const load = useCallback(() => {
    const fail = (e: unknown) => toast(errMsg(e), true);
    api<{ people: Person[] }>('/privacy/consents').then((r) => setPeople(r.people)).catch(fail);
    api<Req[]>('/privacy/requests').then(setReqs).catch(fail);
    api<Retention>('/privacy/retention').then(setRet).catch(fail);
    api<Ai>('/privacy/ai').then(setAi).catch(fail);
    api<Doctor[]>('/doctors').then((d) => setDoctors(Array.isArray(d) ? d : [])).catch(() => {});
  }, [toast]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { api<AuditRow[]>(`/privacy/audit?limit=100&show=${show}`).then(setLog).catch((e) => toast(errMsg(e), true)); }, [show, toast, ret]);

  const pendingCount = (people ?? []).filter((p) => !(p.notices.location?.action === 'granted' && p.notices.location.current)).length;

  return (
    <>
      <div className="page-head"><div><h1>Privacy &amp; data</h1><p className="muted">Your company decides why and how it uses its team's and doctors' personal data. These tools help you answer requests and keep records.</p></div></div>

      <section className="panel pad">
        <h2>Location notice</h2>
        <p className="muted" style={{ margin: '6px 0 12px' }}>Each person sees a short notice about location tracking, which is part of their job, the first time they open DOSE. {people && <>{pendingCount === 0 ? 'Everyone has read it.' : `${pendingCount} of ${people.length} have not read the current notice yet.`}</>}</p>
        {people && people.length > 0 && (
          <div className="table-wrap"><table className="grid"><thead><tr><th>Person</th><th>Location notice</th><th>When</th><th /></tr></thead>
            <tbody>{people.map((p) => {
              const n = p.notices.location;
              const label = !n ? 'Not yet seen' : n.action === 'withdrawn' ? 'Raised a concern' : n.current ? 'Read' : 'Read an older version';
              const tone = n?.action === 'granted' && n.current ? 'approved' : n?.action === 'withdrawn' ? 'rejected' : 'pending';
              return (
                <tr key={p.id}><td><strong>{p.name}</strong> <span className="muted">{p.username}</span></td>
                  <td><span className={`tag ${tone}`}>{label}</span></td><td className="nowrap muted">{n ? when(n.at) : ''}</td>
                  <td className="r"><button className="btn quiet" onClick={() => downloadWithAuth(`/privacy/people/${p.id}/export`, `employee-${p.username}-data.json`).catch((e) => toast(errMsg(e), true))}>Export data</button></td></tr>
              );
            })}</tbody></table></div>)}
      </section>

      <section className="panel pad" style={{ marginTop: 18 }}>
        <div className="row-between"><h2>Data requests and grievances</h2><button className="btn primary" onClick={() => setAdding(true)}>Log a request</button></div>
        <p className="muted" style={{ margin: '6px 0 12px' }}>When an employee, doctor or anyone else asks for a copy of their data, a correction, erasure, or raises a complaint, log it here so it is answered on time.</p>
        {reqs && reqs.length === 0 ? <Empty title="No requests" text="Nothing logged yet." /> : (
          <div className="table-wrap"><table className="grid"><thead><tr><th>Received</th><th>From</th><th>Request</th><th>Due</th><th>Status</th><th /></tr></thead>
            <tbody>{(reqs ?? []).map((r) => (
              <tr key={r.id}><td className="nowrap">{day(r.received_on)}</td><td><strong>{r.subject_name}</strong> <span className="muted">{r.subject_kind}</span></td>
                <td>{KIND[r.kind] ?? r.kind}{r.details && <div className="muted small">{r.details}</div>}</td>
                <td className="nowrap">{day(r.due_on)} {r.overdue && <span className="tag rejected">Overdue</span>}</td>
                <td>{r.status.replace('_', ' ')}{r.outcome && <div className="muted small">{r.outcome}</div>}</td>
                <td className="r">{['open', 'in_progress'].includes(r.status) && <button className="btn quiet" onClick={() => setClosing(r)}>Close</button>}</td></tr>))}</tbody></table></div>)}
      </section>

      <section className="panel pad" style={{ marginTop: 18 }}>
        <h2>Doctors</h2>
        <p className="muted" style={{ margin: '6px 0 12px' }}>Export everything DOSE holds about one doctor, or erase their personal details when they ask. Erasing keeps call, sample and RCPA records for your books but removes the name, phone, address, dates and clinic location. It cannot be undone.</p>
        <DoctorPicker doctors={doctors} onExport={(d) => downloadWithAuth(`/privacy/doctors/${d.id}/export`, `doctor-${d.id}-data.json`).catch((e) => toast(errMsg(e), true))} onErase={setErase} />
      </section>

      {ai && <AiPanel ai={ai} onSaved={load} />}

      {ret && <RetentionPanel ret={ret} onSaved={load} />}

      <section className="panel pad" style={{ marginTop: 18 }}>
        <div className="row-between"><h2>Audit log</h2><div className="seg" role="tablist" aria-label="Show"><button role="tab" aria-selected={show === 'changes'} className={show === 'changes' ? 'on' : ''} onClick={() => setShow('changes')}>Changes</button><button role="tab" aria-selected={show === 'signins'} className={show === 'signins' ? 'on' : ''} onClick={() => setShow('signins')}>Sign-ins</button></div></div>
        <p className="muted" style={{ margin: '6px 0 12px' }}>{show === 'changes' ? 'Changes made by administrators (and by DOSE support), data exports and privacy actions. Latest 100.' : 'Who signed in or failed to, and changes to two-step sign-in. Latest 100.'}</p>
        {log && log.length === 0 ? <Empty title="Nothing yet" text={show === 'changes' ? 'Admin changes will show here.' : 'Sign-ins will show here.'} /> : (
          <div className="table-wrap"><table className="grid"><thead><tr><th>When</th><th>Who</th><th>What</th><th>Details</th></tr></thead>
            <tbody>{(log ?? []).map((a) => (
              <tr key={a.id}><td className="nowrap muted">{when(a.created_at)}</td><td>{a.user_name ?? 'System or support'}</td><td>{a.action}</td>
                <td className="muted small">{[a.entity, a.entity_id].filter(Boolean).join(' #')} {a.meta && <code>{a.meta.slice(0, 160)}</code>}</td></tr>))}</tbody></table></div>)}
      </section>

      {adding && <AddRequest onClose={() => setAdding(false)} onDone={() => { setAdding(false); load(); }} />}
      {closing && <CloseRequest req={closing} onClose={() => setClosing(null)} onDone={() => { setClosing(null); load(); }} />}
      {erase && <EraseDoctor doctor={erase} requests={(reqs ?? []).filter((r) => r.kind === 'erasure' && ['open', 'in_progress'].includes(r.status))} onClose={() => setErase(null)} onDone={() => { setErase(null); load(); }} />}
    </>
  );
}

function DoctorPicker({ doctors, onExport, onErase }: { doctors: Doctor[]; onExport: (d: Doctor) => void; onErase: (d: Doctor) => void }) {
  const [q, setQ] = useState('');
  const hits = q.trim().length >= 2 ? doctors.filter((d) => d.name.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 8) : [];
  return (
    <>
      <Field label="Find a doctor"><input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type at least 2 letters of the name" /></Field>
      {hits.length > 0 && (
        <div className="table-wrap"><table className="grid"><tbody>{hits.map((d) => (
          <tr key={d.id}><td><strong>{d.name}</strong> {d.area && <span className="muted">{d.area}</span>}</td>
            <td className="r nowrap"><button className="btn quiet" onClick={() => onExport(d)}>Export data</button> <button className="btn quiet danger" onClick={() => onErase(d)}>Erase details</button></td></tr>))}</tbody></table></div>)}
    </>
  );
}

function AiPanel({ ai, onSaved }: { ai: Ai; onSaved: () => void }) {
  const toast = useToast();
  const [read, setRead] = useState(false);
  async function save(enabled: boolean) {
    try { await api('/privacy/ai', { method: 'PUT', json: { enabled, disclosureVersion: ai.disclosure.version } }); toast(enabled ? 'The assistant is on for your company' : 'The assistant is off'); setRead(false); onSaved(); } catch (e) { toast(errMsg(e), true); }
  }
  return (
    <section className="panel pad" style={{ marginTop: 18 }}>
      <h2>AI assistant <span className={`tag ${ai.enabled ? 'approved' : 'off'}`}>{ai.enabled ? 'On' : 'Off'}</span></h2>
      <p className="muted" style={{ margin: '6px 0 12px' }}>{ai.disclosure.text}</p>
      {ai.enabled ? <button className="btn" onClick={() => save(false)}>Turn off</button> : <>
        <label style={{ display: 'flex', gap: 8, marginBottom: 12 }}><input type="checkbox" checked={read} onChange={(e) => setRead(e.target.checked)} /> <span>I have read this and my company agrees to it</span></label>
        <button className="btn primary" disabled={!read} onClick={() => save(true)}>Turn on for my company</button></>}
    </section>
  );
}

function RetentionPanel({ ret, onSaved }: { ret: Retention; onSaved: () => void }) {
  const toast = useToast();
  const [v, setV] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(ret).map(([k, r]) => [k, r.days ? String(r.days) : ''])));
  async function save(e: FormEvent) {
    e.preventDefault();
    try {
      await api('/privacy/retention', { method: 'PUT', json: Object.fromEntries(Object.entries(v).map(([k, s]) => [k, s.trim() ? Number(s) : null])) });
      toast('Retention saved. Older records are removed overnight.');
      onSaved();
    } catch (err) { toast(errMsg(err), true); }
  }
  return (
    <form className="panel pad" style={{ marginTop: 18 }} onSubmit={save}>
      <h2>How long to keep</h2>
      <p className="muted" style={{ margin: '6px 0 12px' }}>Leave a box empty to keep everything. Records older than the number of days you set are deleted every night. Invoices, payslips, call reports and stock records are never deleted here, because the law asks you to keep them.</p>
      <div className="row">
        {Object.entries(ret).map(([k, r]) => (
          <Field key={k} label={`${r.label} (days)`} hint={`At least ${r.min}${r.suggested ? `. Suggested ${r.suggested}` : ''}`}>
            <input className="input" inputMode="numeric" value={v[k]} onChange={(e) => setV((s) => ({ ...s, [k]: e.target.value.replace(/\D/g, '') }))} placeholder="Keep all" />
          </Field>))}
      </div>
      <button className="btn primary">Save</button>
    </form>
  );
}

function AddRequest({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ subjectKind: 'employee', subjectName: '', kind: 'access', details: '', receivedOn: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) });
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try { await api('/privacy/requests', { json: f }); toast('Request logged'); onDone(); } catch (e) { toast(errMsg(e), true); } finally { setBusy(false); }
  }
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  return (
    <Modal title="Log a data request" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !f.subjectName.trim()} onClick={save}>Save</button></>}>
      <Field label="Who is asking"><input className="input" value={f.subjectName} onChange={set('subjectName')} maxLength={150} /></Field>
      <div className="row">
        <Field label="They are"><select className="input" value={f.subjectKind} onChange={set('subjectKind')}><option value="employee">An employee</option><option value="doctor">A doctor</option><option value="chemist">A chemist</option><option value="other">Someone else</option></select></Field>
        <Field label="Request"><select className="input" value={f.kind} onChange={set('kind')}>{Object.entries(KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="Received on"><input className="input" type="date" value={f.receivedOn} onChange={set('receivedOn')} /></Field>
      </div>
      <Field label="Details"><textarea className="input" rows={3} value={f.details} onChange={set('details')} maxLength={4000} /></Field>
      <p className="muted small">The due date is set 30 days after it was received.</p>
    </Modal>
  );
}

function CloseRequest({ req, onClose, onDone }: { req: Req; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [outcome, setOutcome] = useState('');
  const [status, setStatus] = useState<'done' | 'rejected'>('done');
  async function save() {
    try { await api(`/privacy/requests/${req.id}`, { method: 'PATCH', json: { status, outcome } }); toast('Request closed'); onDone(); } catch (e) { toast(errMsg(e), true); }
  }
  return (
    <Modal title={`Close: ${req.subject_name}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!outcome.trim()} onClick={save}>Close request</button></>}>
      <Field label="Result"><select className="input" value={status} onChange={(e) => setStatus(e.target.value as 'done' | 'rejected')}><option value="done">Done</option><option value="rejected">Refused</option></select></Field>
      <Field label={status === 'done' ? 'What was done' : 'Why it was refused'}><textarea className="input" rows={3} value={outcome} onChange={(e) => setOutcome(e.target.value)} maxLength={500} /></Field>
    </Modal>
  );
}

function EraseDoctor({ doctor, requests, onClose, onDone }: { doctor: Doctor; requests: Req[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [typed, setTyped] = useState('');
  const [requestId, setRequestId] = useState<string>('');
  async function go() {
    try {
      await api(`/privacy/doctors/${doctor.id}/anonymise`, { json: { confirm: true, ...(requestId ? { requestId: Number(requestId) } : {}) } });
      toast(`${doctor.name}'s details were erased`);
      onDone();
    } catch (e) { toast(errMsg(e), true); }
  }
  return (
    <Modal title={`Erase ${doctor.name}?`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary danger" disabled={typed.trim().toUpperCase() !== 'ERASE'} onClick={go}>Erase details</button></>}>
      <p>The doctor's name, phone, address, birthday, anniversary and clinic location are removed and they leave everyone's lists. Calls, samples and RCPA entries stay, shown as “Erased doctor”. This cannot be undone. Export their data first if they asked for a copy.</p>
      {requests.length > 0 && (
        <Field label="Close this erasure request too"><select className="input" value={requestId} onChange={(e) => setRequestId(e.target.value)}><option value="">None</option>{requests.map((r) => <option key={r.id} value={r.id}>{r.subject_name}, received {day(r.received_on)}</option>)}</select></Field>)}
      <Field label="Type ERASE to confirm"><input className="input" value={typed} onChange={(e) => setTyped(e.target.value)} /></Field>
    </Modal>
  );
}
