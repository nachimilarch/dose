import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, ApiError } from '../api';
import { useAuth } from '../auth';
import { Field, Modal, errMsg, useToast } from '../components/ui';
import { ImportDialog, downloadText } from '../components/ImportDialog';

type U = { id: number; username: string; full_name: string; designation: string | null; role: 'admin' | 'L3' | 'L2' | 'L1'; email: string | null; phone: string | null; status: string; manager_ids: number[] };
const ROLE: Record<U['role'], string> = { admin: 'Administrator', L3: 'Regional manager', L2: 'Area manager', L1: 'Field executive' };

function AddUser({ users, onDone, onClose }: { users: U[]; onDone: () => void; onClose: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ fullName: '', username: '', password: '', role: 'L1', designation: '', email: '', phone: '', managerId: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  const managers = users.filter((u) => u.status === 'active' && u.role !== 'L1');

  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try {
      await api('/users', { json: { fullName: f.fullName, username: f.username.toLowerCase(), password: f.password, role: f.role, designation: f.designation || undefined, email: f.email || undefined, phone: f.phone || undefined, managerIds: f.managerId ? [Number(f.managerId)] : [] } });
      toast(`${f.fullName} added`); onDone();
    } catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  }
  return (
    <Modal title="Add team member" onClose={onClose} footer={<><button className="btn" type="button" onClick={onClose}>Cancel</button><button className="btn primary" form="user-form" disabled={busy}>Add team member</button></>}>
      <form id="user-form" onSubmit={submit}>
        <div className="row">
          <Field label="Full name"><input className="input" value={f.fullName} onChange={set('fullName')} required minLength={2} /></Field>
          <Field label="Username" hint="Used to sign in"><input className="input" value={f.username} onChange={set('username')} autoCapitalize="none" required minLength={3} /></Field>
        </div>
        <Field label="Temporary password" hint="At least 10 characters. Ask them to keep it private."><input className="input" type="password" value={f.password} onChange={set('password')} required minLength={10} autoComplete="new-password" /></Field>
        <div className="row">
          <Field label="Role"><select className="input" value={f.role} onChange={set('role')}>{(Object.keys(ROLE) as U['role'][]).map((r) => <option key={r} value={r}>{ROLE[r]}</option>)}</select></Field>
          <Field label="Reports to"><select className="input" value={f.managerId} onChange={set('managerId')}><option value="">No one</option>{managers.map((m) => <option key={m.id} value={m.id}>{m.full_name}</option>)}</select></Field>
        </div>
        <div className="row">
          <Field label="Designation"><input className="input" value={f.designation} onChange={set('designation')} /></Field>
          <Field label="Phone"><input className="input" value={f.phone} onChange={set('phone')} inputMode="tel" /></Field>
        </div>
        <Field label="Email"><input className="input" type="email" value={f.email} onChange={set('email')} /></Field>
        {error && <p className="error-text" role="alert">{error}</p>}
      </form>
    </Modal>
  );
}

function EditUser({ user, users, self, onDone, onClose }: { user: U; users: U[]; self: boolean; onDone: () => void; onClose: () => void }) {
  const toast = useToast();
  // The picker holds one manager. Someone with several keeps them all unless a different choice is made.
  const initialManager = user.manager_ids.length > 1 ? 'keep' : String(user.manager_ids[0] ?? '');
  const [f, setF] = useState({ fullName: user.full_name, password: '', role: user.role as string, designation: user.designation ?? '', email: user.email ?? '', phone: user.phone ?? '', managerId: initialManager });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  const managers = users.filter((u) => u.id !== user.id && ((u.status === 'active' && u.role !== 'L1') || user.manager_ids.includes(u.id)));

  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try {
      await api(`/users/${user.id}`, { method: 'PUT', json: { fullName: f.fullName, role: f.role, designation: f.designation, email: f.email, phone: f.phone, managerIds: f.managerId === initialManager ? undefined : f.managerId ? [Number(f.managerId)] : [], password: f.password || undefined } });
      toast(`${f.fullName} updated`); onDone();
    } catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  }
  return (
    <Modal title="Edit team member" onClose={onClose} footer={<><button className="btn" type="button" onClick={onClose}>Cancel</button><button className="btn primary" form="user-edit-form" disabled={busy}>Save changes</button></>}>
      <form id="user-edit-form" onSubmit={submit}>
        <div className="row">
          <Field label="Full name"><input className="input" value={f.fullName} onChange={set('fullName')} required minLength={2} /></Field>
          <Field label="Username" hint="Cannot be changed"><input className="input" value={user.username} disabled /></Field>
        </div>
        {!self && <Field label="New password" hint="Leave blank to keep the current one. At least 10 characters; setting it signs them out."><input className="input" type="password" value={f.password} onChange={set('password')} minLength={10} autoComplete="new-password" /></Field>}
        <div className="row">
          <Field label="Role" hint={self ? 'You cannot change your own role' : undefined}><select className="input" value={f.role} onChange={set('role')} disabled={self}>{(Object.keys(ROLE) as U['role'][]).map((r) => <option key={r} value={r}>{ROLE[r]}</option>)}</select></Field>
          <Field label="Reports to"><select className="input" value={f.managerId} onChange={set('managerId')}>{initialManager === 'keep' && <option value="keep">{user.manager_ids.map((id) => users.find((u) => u.id === id)?.full_name ?? '–').join(', ')}</option>}<option value="">No one</option>{managers.map((m) => <option key={m.id} value={m.id}>{m.full_name}</option>)}</select></Field>
        </div>
        <div className="row">
          <Field label="Designation"><input className="input" value={f.designation} onChange={set('designation')} /></Field>
          <Field label="Phone"><input className="input" value={f.phone} onChange={set('phone')} inputMode="tel" /></Field>
        </div>
        <Field label="Email"><input className="input" type="email" value={f.email} onChange={set('email')} /></Field>
        {error && <p className="error-text" role="alert">{error}</p>}
      </form>
    </Modal>
  );
}

type Doomed = { user: U; history: { label: string; count: number }[]; reports: number };

function DeleteWithHistory({ doomed: { user, history, reports }, onDone, onClose }: { doomed: Doomed; onDone: () => void; onClose: () => void }) {
  const toast = useToast();
  const [typed, setTyped] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault(); if (typed !== user.username) return;
    setBusy(true); setError('');
    try {
      await api(`/users/${user.id}?purge=true`, { method: 'DELETE', json: { confirmUsername: typed } });
      toast(`${user.full_name} and their data deleted`); onDone();
    } catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  }
  return (
    <Modal title={`Delete ${user.full_name} and their data?`} onClose={onClose} footer={<><button className="btn" type="button" onClick={onClose}>Cancel</button><button className="btn danger" form="purge-form" disabled={busy || typed !== user.username}>Delete permanently</button></>}>
      <form id="purge-form" onSubmit={submit}>
        <div className="banner warn" role="alert"><strong>This is permanent and cannot be undone.</strong></div>
        <p>These records will be deleted:</p>
        <ul>{history.map((h) => <li key={h.label}>{h.label}: <strong>{h.count}</strong></li>)}</ul>
        {reports > 0 && <p>{reports === 1 ? '1 person reports' : `${reports} people report`} to {user.full_name} and will no longer have them as a manager.</p>}
        <p className="muted">Invoices, collections, stock and other people's records are kept, without this person's name. To keep their history, deactivate them instead.</p>
        <Field label={`Type ${user.username} to confirm`}><input className="input" value={typed} onChange={(e) => setTyped(e.target.value)} autoCapitalize="none" autoComplete="off" spellCheck={false} /></Field>
        {error && <p className="error-text" role="alert">{error}</p>}
      </form>
    </Modal>
  );
}

export function Team() {
  const { me } = useAuth();
  const toast = useToast();
  const isAdmin = me?.user.role === 'admin';
  const [users, setUsers] = useState<U[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [editing, setEditing] = useState<U | null>(null);
  const [doomed, setDoomed] = useState<Doomed | null>(null);
  const [seats, setSeats] = useState<number | null>(null);
  const load = useCallback(() => api<U[]>('/users').then(setUsers).catch((e) => toast(errMsg(e), true)), [toast]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (isAdmin) api<{ subscription: { seats: number } | null }>('/summary').then((s) => setSeats(s.subscription?.seats ?? null)).catch(() => {}); }, [isAdmin, users]);
  const activeCount = users?.filter((u) => u.status === 'active').length ?? 0;
  const activeAdmins = users?.filter((u) => u.status === 'active' && u.role === 'admin').length ?? 0;

  const nameOf = (id: number) => users?.find((u) => u.id === id)?.full_name ?? '–';
  async function setStatus(u: U, status: 'active' | 'inactive') {
    try { await api(`/users/${u.id}/status`, { method: 'PATCH', json: { status } }); toast(status === 'active' ? `${u.full_name} reactivated` : `${u.full_name} deactivated`); load(); } catch (e) { toast(errMsg(e), true); }
  }

  async function remove(u: U) {
    if (!confirm(`Remove ${u.full_name} permanently? If they have recorded work, you will be shown what would be deleted first.`)) return;
    try {
      await api(`/users/${u.id}`, { method: 'DELETE' });
      toast(`${u.full_name} removed`); load();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'HAS_HISTORY') setDoomed({ user: u, history: e.data.history, reports: e.data.reports });
      else toast(errMsg(e), true);
    }
  }

  return (
    <>
      <div className="page-head"><div><h1>Team</h1><p className="muted">People who can sign in, and who they report to.</p>
        {isAdmin && users && seats !== null && <p className="muted" style={{ fontSize: 13 }}>{activeCount} of {seats} seats used. Every active user takes a seat, including {activeAdmins === 1 ? 'the admin' : `the ${activeAdmins} admins`}.</p>}</div>
        {isAdmin && <div className="actions"><button className="btn" onClick={() => setImporting(true)}>Import from file</button><button className="btn primary" onClick={() => setAdding(true)}>Add team member</button></div>}</div>
      <section className="panel table-wrap">
        <table className="grid"><thead><tr><th>Name</th><th>Username</th><th>Role</th><th>Reports to</th><th>Status</th><th /></tr></thead>
          <tbody>{(users ?? []).map((u) => (
            <tr key={u.id}><td><strong>{u.full_name}</strong><div className="muted" style={{ fontSize: 13 }}>{u.designation ?? ''}</div></td><td>{u.username}</td><td>{ROLE[u.role]}</td>
              <td>{u.manager_ids.length ? u.manager_ids.map(nameOf).join(', ') : '–'}</td>
              <td><span className={`tag ${u.status === 'active' ? 'approved' : 'rejected'}`}>{u.status === 'active' ? 'Active' : 'Inactive'}</span></td>
              <td className="r nowrap">{isAdmin && <button className="btn quiet" onClick={() => setEditing(u)} aria-label={`Edit ${u.full_name}`}>Edit</button>}{isAdmin && u.id !== me?.user.id && (u.status === 'active' ? <button className="btn quiet danger" onClick={() => setStatus(u, 'inactive')}>Deactivate</button> : <button className="btn quiet" onClick={() => setStatus(u, 'active')}>Reactivate</button>)}{isAdmin && u.id !== me?.user.id && <button className="btn quiet danger" onClick={() => remove(u)} aria-label={`Remove ${u.full_name}`}>Remove</button>}</td></tr>))}</tbody></table>
      </section>
      {importing && <ImportDialog path="users" noun="team member" onClose={() => setImporting(false)} onDone={load}
        intro="Upload a .csv or .xlsx file (up to 100 people). Role is L1, L2, L3 or admin; manager is the username of their manager. Leave password blank to generate one. Existing usernames are never changed."
        afterCommit={(r) => r.extra?.generatedPasswords?.length ? (
          <div className="creds" role="alert">
            <h3>Save these temporary passwords now</h3>
            <p className="muted">They are shown only once. Give each person theirs and ask them to change it from the Account page.</p>
            <button className="btn" onClick={() => downloadText('temporary-passwords.csv', 'username,temporary_password\n' + r.extra!.generatedPasswords!.map((g) => `${g.username},${g.password}`).join('\n') + '\n')}>Download passwords (.csv)</button>
          </div>) : null} />}
      {doomed && <DeleteWithHistory doomed={doomed} onClose={() => setDoomed(null)} onDone={() => { setDoomed(null); load(); }} />}
      {editing && users && <EditUser user={editing} users={users} self={editing.id === me?.user.id} onClose={() => setEditing(null)} onDone={() => { setEditing(null); load(); }} />}
      {adding && users && <AddUser users={users} onClose={() => setAdding(false)} onDone={() => { setAdding(false); load(); }} />}
    </>
  );
}
