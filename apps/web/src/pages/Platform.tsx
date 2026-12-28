import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, NavLink, Outlet, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { Field, Modal, errMsg, useToast } from '../components/ui';
import { tokenStore } from '../api';
import { DoseLogo } from '../components/DoseLogo';

/* The operator console. Its own login and token (never mixed with a company session). */

const KEY = 'cipher.platform';
const store = {
  get: () => { try { return localStorage.getItem(KEY); } catch { return null; } },
  set: (t: string) => { try { localStorage.setItem(KEY, t); } catch { /* ignore */ } },
  clear: () => { try { localStorage.removeItem(KEY); } catch { /* ignore */ } },
};

async function papi<T = any>(path: string, opts: { method?: string; json?: unknown } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  const t = store.get();
  if (t) headers.Authorization = `Bearer ${t}`;
  if (opts.json !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`/api/platform${path}`, { method: opts.method || (opts.json !== undefined ? 'POST' : 'GET'), headers, body: opts.json !== undefined ? JSON.stringify(opts.json) : undefined });
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (!res.ok) {
    if (res.status === 401 && t && !path.startsWith('/login')) { store.clear(); window.dispatchEvent(new Event('platform-signout')); }
    throw new Error(data?.error || `Request failed (${res.status})`);
  }
  return data as T;
}

const when = (s: string | null) => (s ? new Date(s.replace(' ', 'T') + '+05:30').toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '–');
const day = (s: string | null) => (s ? new Date(s.replace(' ', 'T') + '+05:30').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '–');
const inr = (paise: number) => '₹' + (paise / 100).toLocaleString('en-IN');
const mb = (b: number | null) => (b == null ? '–' : b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

function Login({ onIn }: { onIn: () => void }) {
  const [f, setF] = useState({ email: '', password: '', code: '' });
  const [step, setStep] = useState<'password' | 'code' | 'enroll'>('password');
  const [enroll, setEnroll] = useState<{ token: string; secret: string; uri: string } | null>(null);
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try {
      if (step === 'enroll' && enroll) {
        const r = await fetch('/api/platform/2fa/confirm', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${enroll.token}` }, body: JSON.stringify({ code: f.code }) });
        const d = await r.json(); if (!r.ok) throw new Error(d.error);
        store.set(d.token); onIn(); return;
      }
      const res = await fetch('/api/platform/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: f.email, password: f.password, ...(step === 'code' ? { code: f.code } : {}) }) });
      const d = await res.json();
      if (res.status === 401 && d.code === 'TOTP_REQUIRED') { if (step === 'code') throw new Error(d.error); setStep('code'); return; }
      if (!res.ok) throw new Error(d.error || 'Sign-in failed');
      if (d.enroll) {
        const s = await fetch('/api/platform/2fa/start', { method: 'POST', headers: { Authorization: `Bearer ${d.enrollToken}` } });
        const sd = await s.json(); if (!s.ok) throw new Error(sd.error);
        setEnroll({ token: d.enrollToken, secret: sd.secret, uri: sd.uri }); setStep('enroll'); return;
      }
      store.set(d.token); onIn();
    } catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  }
  const codeInput = <Field label="6-digit code"><input className="input num" inputMode="numeric" autoComplete="one-time-code" maxLength={6} autoFocus value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.replace(/\D/g, '') })} required /></Field>;
  return (
    <div className="auth-form op-login" style={{ minHeight: '100vh' }}><form onSubmit={submit}>
      <DoseLogo tone="onLight" className="form-logo" />
      <h2>Superadmin console</h2>
      {step === 'password' && <>
        <p className="muted">For the people who run DOSE. Company staff sign in <Link to="/login">here</Link>.</p>
        <Field label="Email"><input className="input" type="email" autoComplete="username" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required /></Field>
        <Field label="Password"><input className="input" type="password" autoComplete="current-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required /></Field>
      </>}
      {step === 'code' && <><p className="muted">Open your authenticator app and enter the code for DOSE Operator ({f.email}).</p>{codeInput}</>}
      {step === 'enroll' && enroll && <>
        <p><strong>Set up two-factor sign-in.</strong> This is required for the superadmin console.</p>
        <ol className="muted" style={{ paddingLeft: 18, fontSize: 14 }}>
          <li>Open Google Authenticator, Microsoft Authenticator, 1Password or Authy.</li>
          <li>Add an account by entering a setup key (on this phone you can also <a href={enroll.uri}>tap here</a>).</li>
          <li>Enter the 6-digit code it shows.</li>
        </ol>
        <Field label="Setup key (time based)"><input className="input num" readOnly value={enroll.secret.replace(/(.{4})/g, '$1 ').trim()} onFocus={(e) => e.target.select()} /></Field>
        {codeInput}
      </>}
      {error && <p className="error-text" role="alert">{error}</p>}
      <button className="btn primary" style={{ width: '100%' }} disabled={busy}>{step === 'enroll' ? 'Turn on and sign in' : step === 'code' ? 'Verify' : 'Sign in'}</button>
      {step !== 'password' && <button type="button" className="btn quiet" style={{ width: '100%', marginTop: 8 }} onClick={() => { setStep('password'); setEnroll(null); setF({ ...f, code: '' }); setError(''); }}>Start again</button>}
    </form></div>
  );
}

function Layout({ onOut }: { onOut: () => void }) {
  return (
    <div className="shell"><aside className="rail">
      <div className="brand op-brand"><DoseLogo /><small>Superadmin</small></div>
      <nav aria-label="Operator">
        <NavLink end to="/platform">Dashboard</NavLink>
        <NavLink to="/platform/companies">Companies</NavLink>
        <NavLink to="/platform/users">Users</NavLink>
        <NavLink to="/platform/payments">Payments</NavLink>
        <NavLink to="/platform/pricing">Pricing</NavLink>
        <NavLink to="/platform/audit">Activity log</NavLink>
        <NavLink to="/platform/operators">Operators</NavLink>
        <NavLink to="/platform/incidents">Incidents</NavLink>
      </nav>
      <div className="who"><button className="btn quiet" onClick={onOut}>Sign out</button></div>
    </aside><main className="main"><Outlet /></main></div>
  );
}

type Overview = { companies: Record<string, number>; paying: number; trialing: number; pastDue: number; monthlyRecurringPaise: number; trialsEndingIn7Days: number; lastBackupAt: string | null; backupFailures24h: number; companiesWithoutRecentBackup: number };
type OrgRow = { id: number; slug: string; name: string; status: string; created_at: string; sub_status: string | null; seats: number | null; trial_ends_at: string | null; users: number; last_backup: string | null; addons: string | null };

function Stat({ label, value, warn }: { label: string; value: string | number; warn?: boolean }) {
  return <div className={`stat${warn ? ' warn' : ''}`}><span className="muted">{label}</span><strong>{value}</strong></div>;
}

function Companies() {
  const toast = useToast();
  const [o, setO] = useState<Overview | null>(null);
  const [rows, setRows] = useState<OrgRow[] | null>(null);
  const [q, setQ] = useState('');
  useEffect(() => { papi<Overview>('/overview').then(setO).catch((e) => toast(errMsg(e), true)); }, [toast]);
  useEffect(() => { const t = setTimeout(() => papi<OrgRow[]>(`/orgs?q=${encodeURIComponent(q)}`).then(setRows).catch((e) => toast(errMsg(e), true)), 200); return () => clearTimeout(t); }, [q, toast]);
  return (
    <>
      <div className="page-head"><div><h1>Companies</h1><p className="muted">Everyone using DOSE, their plan, and the health of their data.</p></div></div>
      {o && <div className="stats">
        <Stat label="Active companies" value={o.companies.active ?? 0} />
        <Stat label="Paying" value={o.paying} />
        <Stat label="On trial" value={o.trialing} />
        <Stat label="Monthly recurring" value={inr(o.monthlyRecurringPaise)} />
        <Stat label="Trials ending in 7 days" value={o.trialsEndingIn7Days} />
        <Stat label="Payment overdue" value={o.pastDue} warn={o.pastDue > 0} />
        <Stat label="No backup in 2 days" value={o.companiesWithoutRecentBackup} warn={o.companiesWithoutRecentBackup > 0} />
        <Stat label="Backup failures (24h)" value={o.backupFailures24h} warn={o.backupFailures24h > 0} />
      </div>}
      <section className="panel">
        <div className="toolbar"><input className="input" type="search" placeholder="Search by name or company code" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search companies" /></div>
        <div className="table-wrap"><table className="grid"><thead><tr><th>Company</th><th>Status</th><th>Plan</th><th className="r">Users</th><th>Last backup</th><th>Joined</th></tr></thead>
          <tbody>{(rows ?? []).map((r) => (
            <tr key={r.id}><td><Link to={`/platform/orgs/${r.id}`}><strong>{r.name}</strong></Link><div className="muted" style={{ fontSize: 13 }}>{r.slug}</div></td>
              <td><span className={`tag${r.status === 'active' ? '' : ' off'}`}>{r.status}</span></td>
              <td>{r.sub_status ?? '–'}{r.sub_status === 'trialing' && <span className="muted"> · ends {day(r.trial_ends_at)}</span>}{r.addons && <div className="muted" style={{ fontSize: 12.5 }}>+ {r.addons.split(',').join(', ')}</div>}</td>
              <td className="num r">{r.users}{r.seats ? <span className="muted"> / {r.seats}</span> : null}</td>
              <td>{when(r.last_backup)}</td><td>{day(r.created_at)}</td></tr>))}</tbody></table></div>
        {rows && !rows.length && <div className="empty"><h2>No companies found</h2></div>}
      </section>
    </>
  );
}

type Detail = {
  org: { id: number; slug: string; name: string; status: string; created_at: string };
  subscription: { status: string; tier: string | null; plan_addons: string | null; billing_cycle: string | null; seats: number; unit_paise: number | null; trial_ends_at: string | null; current_period_end: string | null; plan: string } | null;
  addons: { code: string; name: string; enabled: boolean }[];
  users: { username: string; email: string | null; email_verified_at: string | null }[];
  backups: { id: number; kind: string; file_name: string | null; bytes: number | null; status: string; error: string | null; created_at: string }[];
  audit: { admin_email: string; action: string; detail: string | null; created_at: string }[];
  payments: { invoice_number: string; amount_paise: number; seats: number; paid_at: string }[];
};

function Confirm({ title, text, word, label, danger, onGo, onClose }: { title: string; text: string; word: string; label: string; danger?: boolean; onGo: () => Promise<void>; onClose: () => void }) {
  const [typed, setTyped] = useState(''); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  async function go() { setBusy(true); setError(''); try { await onGo(); } catch (e) { setError(errMsg(e)); setBusy(false); } }
  return (
    <Modal title={title} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className={`btn ${danger ? 'danger' : 'primary'}`} disabled={busy || typed !== word} onClick={go}>{busy ? 'Working…' : label}</button></>}>
      <p>{text}</p>
      <Field label={`Type ${word} to confirm`}><input className="input" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" /></Field>
      {error && <p className="error-text" role="alert">{error}</p>}
    </Modal>
  );
}

function CompanyPage() {
  const { id } = useParams();
  const toast = useToast();
  const [d, setD] = useState<Detail | null>(null);
  const [busy, setBusy] = useState('');
  const [ask, setAsk] = useState<null | { kind: 'restore'; backupId: number } | { kind: 'close' } | { kind: 'sub' }>(null);
  const load = useCallback(() => { papi<Detail>(`/orgs/${id}`).then(setD).catch((e) => toast(errMsg(e), true)); }, [id, toast]);
  useEffect(() => { load(); }, [load]);
  if (!d) return null;
  const { org } = d;
  const run = async (name: string, fn: () => Promise<unknown>, done: string) => {
    setBusy(name);
    try { await fn(); toast(done); load(); } catch (e) { toast(errMsg(e), true); } finally { setBusy(''); }
  };
  async function download(b: Detail['backups'][number]) {
    const res = await fetch(`/api/platform/orgs/${org.id}/backups/${b.id}/download`, { headers: { Authorization: `Bearer ${store.get()}` } });
    if (!res.ok) { toast('Could not download that backup', true); return; }
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a'); a.href = url; a.download = b.file_name || 'backup'; a.click(); URL.revokeObjectURL(url);
  }
  async function enter() {
    try {
      const r = await papi<{ token: string }>(`/orgs/${org.id}/impersonate`, { method: 'POST', json: {} });
      tokenStore.set(r.token); window.location.assign('/');
    } catch (e) { toast(errMsg(e), true); }
  }
  const active = org.status === 'active';
  return (
    <>
      <p><Link to="/platform/companies">← All companies</Link></p>
      <div className="page-head"><div><h1>{org.name}</h1><p className="muted">Code <strong>{org.slug}</strong> · joined {day(org.created_at)} · <span className={`tag${active ? '' : ' off'}`}>{org.status}</span></p></div>
        <div className="actions">
          {active && <button className="btn" onClick={enter}>Enter as admin</button>}
          <button className="btn" disabled={!!busy || org.status === 'deleted'} onClick={() => run('backup', () => papi(`/orgs/${org.id}/backup`, { method: 'POST', json: {} }), 'Backup taken')}>{busy === 'backup' ? 'Backing up…' : 'Back up now'}</button>
        </div></div>

      <section className="panel"><div className="pad">
        <h2>Plan</h2>
        {d.subscription ? <p>{d.subscription.plan}{d.subscription.plan_addons && <> + {d.subscription.plan_addons.split(',').join(' + ')}</>}{d.subscription.tier && d.subscription.billing_cycle && <> ({d.subscription.billing_cycle})</>} · <strong>{d.subscription.status}</strong> · {d.subscription.seats} users{d.subscription.status === 'trialing' && <> · trial ends {day(d.subscription.trial_ends_at)}</>}{d.subscription.current_period_end && <> · paid until {day(d.subscription.current_period_end)}</>}{d.subscription.unit_paise && <> · charged {inr(d.subscription.unit_paise)} per billing period</>}</p> : <p className="muted">No subscription record.</p>}
        <div className="actions" style={{ marginBottom: 10 }}>
          {d.addons.map((a) => (
            <label key={a.code} className="switch-line"><span className="switch"><input type="checkbox" role="switch" checked={a.enabled} disabled={!!busy}
              onChange={() => run('addon', () => papi(`/orgs/${org.id}/addons`, { json: { code: a.code, enabled: !a.enabled } }), `${a.name} ${a.enabled ? 'switched off' : 'switched on'}`)} /><span aria-hidden /></span>{a.name} add-on</label>
          ))}
          <span className="muted" style={{ fontSize: 12.5 }}>Switching here changes access only, not their Razorpay plan.</span>
        </div>
        <div className="actions" style={{ marginBottom: 10 }}>
          <span className="muted" style={{ fontSize: 13 }}>Set plan by hand (Enterprise, or manual billing). Uses the add-on switches above for Starter and Growth:</span>
          {(['starter', 'growth', 'enterprise'] as const).map((tier) => (
            <button key={tier} className="btn" disabled={!!busy} onClick={() => {
              const users = Number(prompt(`Number of billed users for ${tier}?`, tier === 'enterprise' ? '50' : '5'));
              if (!Number.isInteger(users) || users < 1) return;
              const addons = tier === 'enterprise' ? [] : d.addons.filter((a) => a.enabled && (a.code === 'billing' || a.code === 'payslips')).map((a) => a.code);
              run('plan', () => papi(`/orgs/${org.id}/plan`, { json: { tier, users, addons } }), `Plan set to ${tier}, ${users} users${addons.length ? ` + ${addons.join(' + ')}` : ''}`);
            }}>{tier[0].toUpperCase() + tier.slice(1)}</button>
          ))}
        </div>
        <div className="actions">
          <button className="btn" disabled={!!busy || !d.subscription} onClick={() => setAsk({ kind: 'sub' })}>Edit subscription…</button>
          {[7, 14, 30].map((n) => <button key={n} className="btn" disabled={!!busy} onClick={() => run('trial', () => papi(`/orgs/${org.id}/extend-trial`, { json: { days: n } }), `Trial extended by ${n} days`)}>Extend trial {n} days</button>)}
          {active && <button className="btn" disabled={!!busy} onClick={() => run('suspend', () => papi(`/orgs/${org.id}/suspend`, { json: {} }), 'Company suspended')}>Suspend</button>}
          {org.status === 'suspended' && <button className="btn primary" disabled={!!busy} onClick={() => run('activate', () => papi(`/orgs/${org.id}/activate`, { json: {} }), 'Company reactivated')}>Reactivate</button>}
          {org.status !== 'deleted' && <button className="btn danger" onClick={() => setAsk({ kind: 'close' })}>Close company…</button>}
        </div>
      </div></section>

      <section className="panel"><div className="pad"><h2>Backups</h2></div>
        <div className="table-wrap"><table className="grid"><thead><tr><th>Taken</th><th>Kind</th><th className="r">Size</th><th>Result</th><th /></tr></thead>
          <tbody>{d.backups.map((b) => (
            <tr key={b.id}><td>{when(b.created_at)}</td><td>{b.kind.replace('_', ' ')}</td><td className="num r">{mb(b.bytes)}</td>
              <td>{b.status === 'ok' ? <span className="tag approved">ok</span> : <span className="tag rejected" title={b.error ?? ''}>failed</span>}</td>
              <td className="r">{b.status === 'ok' && <><button className="btn quiet" onClick={() => download(b)}>Download</button>{org.status !== 'deleted' && <button className="btn quiet" onClick={() => setAsk({ kind: 'restore', backupId: b.id })}>Restore…</button>}</>}</td></tr>))}
            {!d.backups.length && <tr><td colSpan={5} className="muted">No backups yet.</td></tr>}</tbody></table></div>
      </section>

      <CompanyUsers orgId={org.id} active={active} />

      {d.payments.length > 0 && <section className="panel"><div className="pad"><h2>Payments</h2></div>
        <div className="table-wrap"><table className="grid"><thead><tr><th>Invoice</th><th>Paid</th><th className="r">Seats</th><th className="r">Amount</th></tr></thead>
          <tbody>{d.payments.map((p) => <tr key={p.invoice_number}><td>{p.invoice_number}</td><td>{day(p.paid_at)}</td><td className="num r">{p.seats}</td><td className="num r">{inr(p.amount_paise)}</td></tr>)}</tbody></table></div></section>}

      <section className="panel"><div className="pad"><h2>Activity on this company</h2></div>
        <div className="table-wrap"><table className="grid"><tbody>{d.audit.map((a, i) => <tr key={i}><td>{when(a.created_at)}</td><td>{a.admin_email}</td><td>{a.action.replace('_', ' ')}</td><td className="muted">{a.detail}</td></tr>)}
          {!d.audit.length && <tr><td className="muted">Nothing yet.</td></tr>}</tbody></table></div></section>

      {ask?.kind === 'restore' && <Confirm title="Restore from backup" word={org.slug} label="Restore this backup" danger onClose={() => setAsk(null)}
        text="This replaces ALL of the company's current data (records, files and logins) with the backup. A safety copy of the current data is taken first, and put back automatically if the restore fails."
        onGo={async () => { await papi(`/orgs/${org.id}/restore`, { json: { backupId: ask.backupId, confirm: org.slug } }); setAsk(null); toast('Restored'); load(); }} />}
      {ask?.kind === 'sub' && d.subscription && <SubscriptionEdit orgId={org.id} sub={d.subscription} onClose={() => setAsk(null)} onSaved={() => { setAsk(null); toast('Subscription saved'); load(); }} />}
      {ask?.kind === 'close' && <Confirm title="Close company" word={org.slug} label="Close company" danger onClose={() => setAsk(null)}
        text="Everyone in the company is signed out and can no longer sign in. A final backup is kept for 90 days and payment records are kept. Use Suspend instead if this might be temporary."
        onGo={async () => { await papi(`/orgs/${org.id}/close`, { json: { confirm: org.slug } }); setAsk(null); toast('Company closed'); load(); }} />}
    </>
  );
}

const dateIn = (s: string | null) => (s ? s.slice(0, 10) : '');
type Sub = NonNullable<Detail['subscription']>;
function SubscriptionEdit({ orgId, sub, onClose, onSaved }: { orgId: number; sub: Sub; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ status: sub.status, seats: String(sub.seats), trialEndsAt: dateIn(sub.trial_ends_at), currentPeriodEnd: dateIn(sub.current_period_end) });
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  async function save() {
    setBusy(true); setError('');
    try {
      await papi(`/orgs/${orgId}/subscription`, { method: 'PUT', json: { status: f.status, seats: Number(f.seats), trialEndsAt: f.trialEndsAt || null, currentPeriodEnd: f.currentPeriodEnd || null } });
      onSaved();
    } catch (e) { setError(errMsg(e)); setBusy(false); }
  }
  return (
    <Modal title="Edit subscription" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button></>}>
      <p className="muted" style={{ fontSize: 13.5 }}>Changes access in DOSE only. It does not create, change or cancel anything in Razorpay. Every change is logged.</p>
      <Field label="Status"><select className="input" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
        {['setup', 'trialing', 'active', 'past_due', 'canceled', 'expired'].map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}</select></Field>
      <Field label="User limit (active users allowed)"><input className="input num" type="number" min={1} value={f.seats} onChange={(e) => setF({ ...f, seats: e.target.value })} /></Field>
      <Field label="Trial ends"><input className="input" type="date" value={f.trialEndsAt} onChange={(e) => setF({ ...f, trialEndsAt: e.target.value })} /></Field>
      <Field label="Paid until"><input className="input" type="date" value={f.currentPeriodEnd} onChange={(e) => setF({ ...f, currentPeriodEnd: e.target.value })} /></Field>
      {error && <p className="error-text" role="alert">{error}</p>}
    </Modal>
  );
}

type TUser = { id: number; username: string; full_name: string; designation: string | null; role: 'admin' | 'L3' | 'L2' | 'L1'; email: string | null; phone: string | null; status: string; created_at: string; two_factor?: number | boolean };
const ROLE: Record<string, string> = { admin: 'Admin', L3: 'L3 (senior manager)', L2: 'L2 (manager)', L1: 'L1 (field)' };

function CompanyUsers({ orgId, active }: { orgId: number; active: boolean }) {
  const toast = useToast();
  const [rows, setRows] = useState<TUser[] | null>(null);
  const [err, setErr] = useState('');
  const [edit, setEdit] = useState<TUser | null>(null);
  const [temp, setTemp] = useState<{ username: string; password: string } | null>(null);
  const [q, setQ] = useState('');
  const load = useCallback(() => { papi<TUser[]>(`/orgs/${orgId}/users`).then(setRows).catch((e) => setErr(errMsg(e))); }, [orgId]);
  useEffect(() => { load(); }, [load]);
  async function reset(u: TUser) {
    if (!confirm(`Reset the password for ${u.full_name} (${u.username})? They are signed out everywhere and you get a one-time password to give them.`)) return;
    try { const r = await papi<{ temporaryPassword: string }>(`/orgs/${orgId}/users/${u.id}/reset-password`, { method: 'POST', json: {} }); setTemp({ username: u.username, password: r.temporaryPassword }); }
    catch (e) { toast(errMsg(e), true); }
  }
  async function reset2fa(u: TUser) {
    if (!confirm(`Remove two-step sign-in for ${u.full_name} (${u.username})? Only after you have checked by phone that it is really them. They are signed out everywhere.`)) return;
    try { await papi(`/orgs/${orgId}/users/${u.id}/reset-2fa`, { method: 'POST', json: {} }); toast('Two-step sign-in removed'); load(); } catch (e) { toast(errMsg(e), true); }
  }
  async function enterAs(u: TUser) {
    try { const r = await papi<{ token: string }>(`/orgs/${orgId}/impersonate`, { method: 'POST', json: { userId: u.id } }); tokenStore.set(r.token); window.location.assign('/'); }
    catch (e) { toast(errMsg(e), true); }
  }
  async function setStatus(u: TUser, status: string) {
    try { await papi(`/orgs/${orgId}/users/${u.id}`, { method: 'PUT', json: { status } }); toast(status === 'active' ? 'User reactivated' : 'User deactivated'); load(); }
    catch (e) { toast(errMsg(e), true); }
  }
  const shown = (rows ?? []).filter((u) => !q || `${u.full_name} ${u.username} ${u.email ?? ''} ${u.phone ?? ''}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <section className="panel"><div className="pad"><h2>Users ({rows?.length ?? '…'})</h2>
      {err && <p className="muted">{err}</p>}</div>
      {rows && <div className="toolbar"><input className="input" type="search" placeholder="Filter by name, username, email or phone" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter users" /></div>}
      {rows && <div className="table-wrap"><table className="grid"><thead><tr><th>Name</th><th>Role</th><th>Contact</th><th>Status</th><th /></tr></thead>
        <tbody>{shown.map((u) => (
          <tr key={u.id}><td><strong>{u.full_name}</strong><div className="muted" style={{ fontSize: 13 }}>{u.username}{u.designation ? ` · ${u.designation}` : ''}</div></td>
            <td>{ROLE[u.role] ?? u.role}</td><td className="muted" style={{ fontSize: 13 }}>{u.email ?? '–'}{u.phone && <div>{u.phone}</div>}</td>
            <td><span className={`tag${u.status === 'active' ? '' : ' off'}`}>{u.status}</span></td>
            <td className="r" style={{ whiteSpace: 'nowrap' }}>
              <button className="btn quiet" onClick={() => setEdit(u)}>Edit</button>
              <button className="btn quiet" onClick={() => reset(u)}>Reset password</button>
              {!!u.two_factor && <button className="btn quiet" onClick={() => reset2fa(u)}>Reset two-step</button>}
              {u.status === 'active' ? <button className="btn quiet" onClick={() => setStatus(u, 'inactive')}>Deactivate</button> : <button className="btn quiet" onClick={() => setStatus(u, 'active')}>Reactivate</button>}
              {active && u.status === 'active' && <button className="btn quiet" onClick={() => enterAs(u)}>Enter as</button>}
            </td></tr>))}</tbody></table></div>}
      {edit && <UserEdit orgId={orgId} u={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); toast('User saved'); load(); }} />}
      {temp && <Modal title="One-time password" onClose={() => setTemp(null)} footer={<button className="btn primary" onClick={() => setTemp(null)}>Done</button>}>
        <p>Give this to <strong>{temp.username}</strong> privately. It is shown only now and is not stored anywhere. Ask them to change it from their Account page after signing in.</p>
        <Field label="Temporary password"><input className="input num" readOnly value={temp.password} onFocus={(e) => e.target.select()} /></Field>
      </Modal>}
    </section>
  );
}

function UserEdit({ orgId, u, onClose, onSaved }: { orgId: number; u: TUser; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ fullName: u.full_name, designation: u.designation ?? '', role: u.role, email: u.email ?? '', phone: u.phone ?? '', status: u.status });
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  async function save() {
    setBusy(true); setError('');
    try { await papi(`/orgs/${orgId}/users/${u.id}`, { method: 'PUT', json: { ...f, designation: f.designation || null, email: f.email || null, phone: f.phone || null } }); onSaved(); }
    catch (e) { setError(errMsg(e)); setBusy(false); }
  }
  return (
    <Modal title={`Edit ${u.username}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button></>}>
      <Field label="Full name"><input className="input" value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} /></Field>
      <Field label="Designation"><input className="input" value={f.designation} onChange={(e) => setF({ ...f, designation: e.target.value })} /></Field>
      <Field label="Role"><select className="input" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as TUser['role'] })}>{Object.entries(ROLE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
      <Field label="Email"><input className="input" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
      <Field label="Phone"><input className="input" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
      <Field label="Status"><select className="input" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>{['active', 'inactive', 'resigned'].map((s) => <option key={s}>{s}</option>)}</select></Field>
      <p className="muted" style={{ fontSize: 13 }}>Managers and territories are edited inside the company (Enter as an admin, then Team).</p>
      {error && <p className="error-text" role="alert">{error}</p>}
    </Modal>
  );
}

type Dash = {
  totalUsers: number; subscriptions: Record<string, number>; payingByTier: Record<string, number>;
  signupsByMonth: { month: string; n: number }[]; revenueByMonth: { month: string; paise: number; n: number }[];
  revenue30dPaise: number; payments30d: number;
  recentCompanies: { id: number; slug: string; name: string; status: string; created_at: string; sub_status: string | null; users: number }[];
  needsAttention: { id: number; slug: string; name: string; sub_status: string; trial_ends_at: string | null; grace_ends_at: string | null }[];
  recentPayments: { invoice_number: string; amount_paise: number; paid_at: string; org_id: number; slug: string; name: string }[];
  recentActivity: { admin_email: string | null; action: string; detail: string | null; created_at: string; slug: string | null }[];
};
const monthName = (m: string) => new Date(`${m}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'short', year: '2-digit' });
/** The last six months, oldest first, with zero for months that had nothing. */
function sixMonths<T extends { month: string }>(rows: T[], pick: (r: T | undefined) => number) {
  const out: { month: string; v: number }[] = [];
  const d = new Date(); d.setDate(1);
  for (let i = 5; i >= 0; i--) {
    const x = new Date(d.getFullYear(), d.getMonth() - i, 1);
    const m = `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}`;
    out.push({ month: m, v: pick(rows.find((r) => r.month === m)) });
  }
  return out;
}
function Bars({ title, data, fmt }: { title: string; data: { month: string; v: number }[]; fmt: (v: number) => string }) {
  const max = Math.max(1, ...data.map((d) => d.v));
  return (
    <div className="pad"><h2 style={{ fontSize: 16 }}>{title}</h2>
      <div style={{ display: 'grid', gridTemplateColumns: `repeat(${data.length}, 1fr)`, gap: 10, alignItems: 'end', height: 150, marginTop: 8 }}>
        {data.map((d) => <div key={d.month} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'flex-end', height: '100%', gap: 4 }}>
          <span className="num" style={{ fontSize: 12 }}>{d.v ? fmt(d.v) : ''}</span>
          <div title={`${monthName(d.month)}: ${fmt(d.v)}`} style={{ width: '70%', height: `${Math.max(d.v ? 4 : 1, (d.v / max) * 100)}%`, background: 'var(--brand)', borderRadius: '4px 4px 0 0', opacity: d.v ? 1 : 0.2 }} />
          <span className="muted" style={{ fontSize: 12 }}>{monthName(d.month)}</span></div>)}
      </div></div>
  );
}

function Dashboard() {
  const toast = useToast();
  const [o, setO] = useState<Overview | null>(null);
  const [d, setD] = useState<Dash | null>(null);
  useEffect(() => {
    papi<Overview>('/overview').then(setO).catch((e) => toast(errMsg(e), true));
    papi<Dash>('/dashboard').then(setD).catch((e) => toast(errMsg(e), true));
  }, [toast]);
  if (!o || !d) return null;
  const sub = d.subscriptions;
  return (
    <>
      <div className="page-head"><div><h1>Dashboard</h1><p className="muted">All of DOSE at a glance: companies, people, money and anything that needs you.</p></div>
        <div className="actions"><Link className="btn" to="/platform/companies">All companies</Link><Link className="btn" to="/platform/payments">Payments</Link></div></div>
      <div className="stats">
        <Stat label="Active companies" value={o.companies.active ?? 0} />
        <Stat label="Users in active companies" value={d.totalUsers} />
        <Stat label="Monthly recurring" value={inr(o.monthlyRecurringPaise)} />
        <Stat label="Collected, last 30 days" value={`${inr(d.revenue30dPaise)} · ${d.payments30d} payments`} />
        <Stat label="Paying" value={`${o.paying}${Object.keys(d.payingByTier).length ? ` (${Object.entries(d.payingByTier).map(([k, v]) => `${v} ${k}`).join(', ')})` : ''}`} />
        <Stat label="On trial" value={o.trialing} />
        <Stat label="In setup" value={sub.setup ?? 0} />
        <Stat label="Suspended / closed" value={`${o.companies.suspended ?? 0} / ${o.companies.deleted ?? 0}`} />
        <Stat label="Payment overdue" value={o.pastDue} warn={o.pastDue > 0} />
        <Stat label="Expired or cancelled" value={(sub.expired ?? 0) + (sub.canceled ?? 0)} warn={(sub.expired ?? 0) > 0} />
        <Stat label="No backup in 2 days" value={o.companiesWithoutRecentBackup} warn={o.companiesWithoutRecentBackup > 0} />
        <Stat label="Backup failures (24h)" value={o.backupFailures24h} warn={o.backupFailures24h > 0} />
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16 }}>
        <section className="panel"><Bars title="Revenue collected by month" data={sixMonths(d.revenueByMonth, (r) => r?.paise ?? 0)} fmt={(v) => inr(Math.round(v / 100) * 100)} /></section>
        <section className="panel"><Bars title="New companies by month" data={sixMonths(d.signupsByMonth, (r) => r?.n ?? 0)} fmt={(v) => String(v)} /></section>
      </div>
      <section className="panel"><div className="pad"><h2>Needs attention</h2></div>
        <div className="table-wrap"><table className="grid"><thead><tr><th>Company</th><th>Status</th><th>Date</th></tr></thead>
          <tbody>{d.needsAttention.map((a) => <tr key={a.id}><td><Link to={`/platform/orgs/${a.id}`}><strong>{a.name}</strong></Link> <span className="muted">{a.slug}</span></td>
            <td><span className={`tag${a.sub_status === 'trialing' ? '' : ' off'}`}>{a.sub_status === 'trialing' ? 'trial ending' : a.sub_status.replace('_', ' ')}</span></td>
            <td>{a.sub_status === 'past_due' ? `grace ends ${day(a.grace_ends_at)}` : day(a.trial_ends_at)}</td></tr>)}
            {!d.needsAttention.length && <tr><td colSpan={3} className="muted">Nothing needs you right now.</td></tr>}</tbody></table></div></section>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16 }}>
        <section className="panel"><div className="pad"><h2>Newest companies</h2></div>
          <div className="table-wrap"><table className="grid"><tbody>{d.recentCompanies.map((c) => <tr key={c.id}><td><Link to={`/platform/orgs/${c.id}`}><strong>{c.name}</strong></Link><div className="muted" style={{ fontSize: 12.5 }}>{c.slug} · {c.users} users</div></td><td>{c.sub_status ?? c.status}</td><td>{day(c.created_at)}</td></tr>)}</tbody></table></div></section>
        <section className="panel"><div className="pad"><h2>Latest payments</h2></div>
          <div className="table-wrap"><table className="grid"><tbody>{d.recentPayments.map((p) => <tr key={p.invoice_number}><td><Link to={`/platform/orgs/${p.org_id}`}>{p.name}</Link><div className="muted" style={{ fontSize: 12.5 }}>{p.invoice_number}</div></td><td>{day(p.paid_at)}</td><td className="num r">{inr(p.amount_paise)}</td></tr>)}
            {!d.recentPayments.length && <tr><td className="muted">No payments yet.</td></tr>}</tbody></table></div></section>
      </div>
      <section className="panel"><div className="pad"><h2>Recent superadmin activity</h2></div>
        <div className="table-wrap"><table className="grid"><tbody>{d.recentActivity.map((a, i) => <tr key={i}><td>{when(a.created_at)}</td><td>{a.admin_email ?? '–'}</td><td>{a.action.replace(/[_.]/g, ' ')}</td><td>{a.slug ?? ''}</td><td className="muted">{a.detail}</td></tr>)}</tbody></table></div>
        <p className="pad"><Link to="/platform/audit">Full activity log →</Link></p></section>
    </>
  );
}

function UserSearch() {
  const toast = useToast();
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<{ username: string; email: string | null; phone: string | null; org_id: number; slug: string; company: string; company_status: string }[]>([]);
  useEffect(() => { const t = setTimeout(() => { if (q.trim().length < 2) { setRows([]); return; } papi(`/users?q=${encodeURIComponent(q)}`).then(setRows).catch((e) => toast(errMsg(e), true)); }, 250); return () => clearTimeout(t); }, [q, toast]);
  return (
    <>
      <div className="page-head"><div><h1>Users</h1><p className="muted">Find anyone in any company by username, email or phone. Open their company to edit them, reset their password or enter as them.</p></div></div>
      <section className="panel">
        <div className="toolbar"><input className="input" type="search" autoFocus placeholder="Type at least 2 characters" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search users" /></div>
        <div className="table-wrap"><table className="grid"><thead><tr><th>Username</th><th>Email</th><th>Phone</th><th>Company</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={`${r.org_id}-${r.username}`}><td><strong>{r.username}</strong></td><td>{r.email ?? '–'}</td><td>{r.phone ?? '–'}</td>
            <td><Link to={`/platform/orgs/${r.org_id}`}>{r.company}</Link> <span className="muted">{r.slug}</span>{r.company_status !== 'active' && <span className="tag off" style={{ marginLeft: 6 }}>{r.company_status}</span>}</td></tr>)}</tbody></table></div>
        {q.trim().length >= 2 && !rows.length && <div className="empty"><h2>No one found</h2></div>}
      </section>
    </>
  );
}

function Payments() {
  const toast = useToast();
  const [q, setQ] = useState('');
  const [d, setD] = useState<{ payments: { id: number; invoice_number: string; razorpay_payment_id: string; amount_paise: number; gst_paise: number; seats: number; period_start: string | null; period_end: string | null; paid_at: string; org_id: number; slug: string; name: string }[];
    overdue: { org_id: number; slug: string; name: string; status: string; rz_status: string | null; grace_ends_at: string | null; current_period_end: string | null; razorpay_subscription_id: string | null }[] } | null>(null);
  useEffect(() => { const t = setTimeout(() => papi(`/payments?q=${encodeURIComponent(q)}`).then(setD).catch((e) => toast(errMsg(e), true)), 200); return () => clearTimeout(t); }, [q, toast]);
  const total = (d?.payments ?? []).reduce((a, p) => a + p.amount_paise, 0);
  return (
    <>
      <div className="page-head"><div><h1>Payments</h1><p className="muted">Every payment received through Razorpay, and companies whose payment is overdue, expired or cancelled. Refunds and retries are done in the Razorpay dashboard.</p></div></div>
      {d && d.overdue.length > 0 && <section className="panel"><div className="pad"><h2>Not paid up ({d.overdue.length})</h2></div>
        <div className="table-wrap"><table className="grid"><thead><tr><th>Company</th><th>Status</th><th>Grace ends</th><th>Paid until</th><th>Razorpay subscription</th></tr></thead>
          <tbody>{d.overdue.map((o) => <tr key={o.org_id}><td><Link to={`/platform/orgs/${o.org_id}`}><strong>{o.name}</strong></Link> <span className="muted">{o.slug}</span></td><td><span className="tag off">{o.status.replace('_', ' ')}</span>{o.rz_status && <span className="muted"> · {o.rz_status}</span>}</td><td>{day(o.grace_ends_at)}</td><td>{day(o.current_period_end)}</td><td className="muted">{o.razorpay_subscription_id ?? '–'}</td></tr>)}</tbody></table></div></section>}
      <section className="panel">
        <div className="toolbar"><input className="input" type="search" placeholder="Search by invoice, Razorpay payment id or company" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search payments" />
          {d && <span className="muted">{d.payments.length} payments · {inr(total)}</span>}</div>
        <div className="table-wrap"><table className="grid"><thead><tr><th>Paid</th><th>Company</th><th>Invoice</th><th>Razorpay payment</th><th className="r">Users</th><th className="r">GST</th><th className="r">Amount</th></tr></thead>
          <tbody>{(d?.payments ?? []).map((p) => <tr key={p.id}><td>{day(p.paid_at)}</td><td><Link to={`/platform/orgs/${p.org_id}`}>{p.name}</Link></td><td>{p.invoice_number}</td><td className="muted">{p.razorpay_payment_id}</td><td className="num r">{p.seats}</td><td className="num r">{inr(p.gst_paise)}</td><td className="num r">{inr(p.amount_paise)}</td></tr>)}</tbody></table></div>
        {d && !d.payments.length && <div className="empty"><h2>No payments yet</h2></div>}
      </section>
    </>
  );
}

function Operators() {
  const toast = useToast();
  const [rows, setRows] = useState<{ id: number; email: string; two_factor: boolean; disabled_at: string | null; last_login_at: string | null; created_at: string; me: boolean }[] | null>(null);
  const load = useCallback(() => { papi('/admins').then(setRows).catch((e) => toast(errMsg(e), true)); }, [toast]);
  useEffect(() => { load(); }, [load]);
  const set = async (id: number, action: 'disable' | 'enable') => { try { await papi(`/admins/${id}/${action}`, { method: 'POST', json: {} }); toast(action === 'disable' ? 'Login disabled' : 'Login enabled'); load(); } catch (e) { toast(errMsg(e), true); } };
  return (
    <>
      <div className="page-head"><div><h1>Operators</h1><p className="muted">People who can sign in to this console. New operators, password resets and two-factor resets are done on the server with <code>npm run create-platform-admin -- email</code> (add <code>--reset-2fa</code> for a lost phone).</p></div></div>
      <section className="panel"><div className="table-wrap"><table className="grid"><thead><tr><th>Email</th><th>Two-factor</th><th>Last sign-in</th><th>Status</th><th /></tr></thead>
        <tbody>{(rows ?? []).map((a) => <tr key={a.id}><td><strong>{a.email}</strong>{a.me && <span className="muted"> (you)</span>}</td><td>{a.two_factor ? 'On' : <span className="tag off">not set up</span>}</td><td>{when(a.last_login_at)}</td>
          <td><span className={`tag${a.disabled_at ? ' off' : ''}`}>{a.disabled_at ? 'disabled' : 'active'}</span></td>
          <td className="r">{!a.me && (a.disabled_at ? <button className="btn quiet" onClick={() => set(a.id, 'enable')}>Enable</button> : <button className="btn quiet" onClick={() => set(a.id, 'disable')}>Disable</button>)}</td></tr>)}</tbody></table></div></section>
    </>
  );
}

type PriceList = {
  tiers: { code: string; name: string; userListPaise: number; annualUserListPaise: number; minUsers: number; maxUsers: number | null; features: string[]; planned: string[]; cycles: string[] }[];
  annualDiscountPercent: number; minBilledUsers: number; trialDays: number; priceIncludesGst: boolean;
  addons: { code: string; name: string; description: string; price_per_user_paise: number; per: 'user' | 'company'; is_active: boolean; companies: number }[];
};
function Pricing() {
  const toast = useToast();
  const [p, setP] = useState<PriceList | null>(null);
  const [edit, setEdit] = useState<Record<string, string>>({});
  const load = useCallback(() => { papi<PriceList>('/addons').then((r) => { setP(r); setEdit(Object.fromEntries(r.addons.map((a) => [a.code, String(a.price_per_user_paise / 100)]))); }).catch((e) => toast(errMsg(e), true)); }, [toast]);
  useEffect(() => { load(); }, [load]);
  if (!p) return null;
  async function save(code: string) {
    const rupees = Number(edit[code]);
    if (!Number.isFinite(rupees) || rupees < 0) { toast('Enter a price in rupees', true); return; }
    try { await papi(`/addons/${code}`, { method: 'PUT', json: { pricePaise: Math.round(rupees * 100) } }); toast('Price saved'); load(); } catch (e) { toast(errMsg(e), true); }
  }
  const paid = (code: string) => code === 'billing' || code === 'payslips';
  return (
    <>
      <div className="page-head"><div><h1>Pricing</h1><p className="muted">Per user per month{p.priceIncludesGst ? ', GST included' : ', plus GST'}{p.minBilledUsers > 1 ? `, at least ${p.minBilledUsers} users billed` : ''}. Annual is {p.annualDiscountPercent}% off. Free trial: {p.trialDays} days with everything. Plan prices are set by PRICE_STARTER_PAISE, PRICE_GROWTH_PAISE and PRICE_ENTERPRISE_PAISE in the server settings; add-on prices here.</p></div></div>
      <div className="stats">{p.tiers.map((t) => <Stat key={t.code} label={`${t.name} (${t.maxUsers ? `${t.minUsers} to ${t.maxUsers}` : `${t.minUsers}+`} users${t.cycles.length === 1 ? ', annual' : ''})`} value={`${inr(t.userListPaise)} / user · ${inr(t.annualUserListPaise)} / year`} />)}</div>
      <section className="panel"><div className="table-wrap"><table className="grid"><thead><tr><th>Feature</th><th>Price per user / month</th><th>Companies with it</th></tr></thead>
        <tbody>{p.addons.map((a) => (
          <tr key={a.code}><td><strong>{a.name}</strong><div className="muted" style={{ fontSize: 13 }}>{a.description}</div></td>
            <td>{paid(a.code)
              ? <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>₹<input className="input num" style={{ width: 90 }} value={edit[a.code] ?? ''} onChange={(e) => setEdit({ ...edit, [a.code]: e.target.value })} /><button className="btn" onClick={() => save(a.code)}>Save</button></span>
              : <span className="muted">Included in Growth and Enterprise</span>}</td>
            <td className="num">{a.companies}</td></tr>))}</tbody></table></div>
        <p className="muted pad" style={{ fontSize: 13 }}>Billing and Payslips are per-user add-ons on Starter and Growth and are included in Enterprise. Growth features come with Growth and Enterprise. The free trial has everything.{p.tiers.some((t) => t.planned.length) && <> Listed as coming soon: {p.tiers.flatMap((t) => t.planned).join(', ')}.</>}</p>
      </section>
    </>
  );
}

function Activity() {
  const toast = useToast();
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<{ id: number; admin_email: string | null; action: string; detail: string | null; target_user: string | null; ip: string | null; created_at: string; slug: string | null; org_id: number | null }[] | null>(null);
  useEffect(() => { const t = setTimeout(() => papi(`/audit?q=${encodeURIComponent(q)}`).then(setRows).catch((e) => toast(errMsg(e), true)), 200); return () => clearTimeout(t); }, [q, toast]);
  return (
    <>
      <div className="page-head"><div><h1>Activity log</h1><p className="muted">Every superadmin action, newest first: sign-ins, plan and subscription changes, user edits and password resets, and every change made while entered into a company.</p></div></div>
      <section className="panel">
        <div className="toolbar"><input className="input" type="search" placeholder="Search by action, operator, company, user or detail" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search activity" /></div>
        <div className="table-wrap"><table className="grid"><thead><tr><th>When</th><th>Who</th><th>Action</th><th>Company</th><th>User</th><th>Detail</th><th>IP</th></tr></thead>
          <tbody>{(rows ?? []).map((a) => <tr key={a.id}><td style={{ whiteSpace: 'nowrap' }}>{when(a.created_at)}</td><td>{a.admin_email ?? '–'}</td><td>{a.action.replace(/[_.]/g, ' ')}</td>
            <td>{a.org_id ? <Link to={`/platform/orgs/${a.org_id}`}>{a.slug}</Link> : '–'}</td><td>{a.target_user ?? ''}</td><td className="muted">{a.detail}</td><td className="muted" style={{ fontSize: 12 }}>{a.ip}</td></tr>)}</tbody></table></div></section>
    </>
  );
}

type Duty = { key: 'certin' | 'customers' | 'board'; label: string; hours: number; state: 'pending' | 'done' | 'not_needed'; at: number | null; dueAt: number };
type Incident = { id: number; title: string; severity: string; whatHappened: string; affected: string | null; reference: string | null; rootCause: string | null; actions: string | null; createdBy: string; noticedAt: number; containedAt: number | null; closedAt: number | null; duties: Duty[] };
const at = (ms: number) => new Date(ms).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const istInput = (ms: number) => new Date(ms + 330 * 60_000).toISOString().slice(0, 16);
const SEVERITY = ['low', 'medium', 'high', 'critical'];

function DutyTag({ d }: { d: Duty }) {
  if (d.state === 'done') return <span className="tag">{d.label}: told {d.at ? at(d.at) : ''}</span>;
  if (d.state === 'not_needed') return <span className="muted">{d.label}: not needed</span>;
  const late = d.dueAt < Date.now();
  return <span className={late ? 'tag off' : ''}>{d.label}: {late ? 'overdue since' : 'by'} {at(d.dueAt)}</span>;
}

function Incidents() {
  const toast = useToast();
  const [rows, setRows] = useState<Incident[] | null>(null);
  const [open, setOpen] = useState<Incident | 'new' | null>(null);
  const load = useCallback(() => { papi<Incident[]>('/incidents').then(setRows).catch((e) => toast(errMsg(e), true)); }, [toast]);
  useEffect(() => { load(); }, [load]);
  return (
    <>
      <div className="page-head"><div><h1>Incidents</h1><p className="muted">Every break-in, data leak or serious failure, with who must be told and by when. The times count from when it was noticed. Alerts remind you before a time runs out.</p></div>
        <button className="btn primary" onClick={() => setOpen('new')}>Record an incident</button></div>
      <section className="panel"><div className="table-wrap"><table className="grid"><thead><tr><th>Incident</th><th>Noticed</th><th>Who to tell</th><th>Status</th><th /></tr></thead>
        <tbody>{(rows ?? []).map((r) => <tr key={r.id}><td><strong>#{r.id} {r.title}</strong><div className="muted">{r.severity}</div></td><td style={{ whiteSpace: 'nowrap' }}>{at(r.noticedAt)}</td>
          <td>{r.duties.map((d) => <div key={d.key}><DutyTag d={d} /></div>)}</td><td>{r.closedAt ? `Closed ${at(r.closedAt)}` : r.containedAt ? 'Contained' : <span className="tag off">open</span>}</td>
          <td className="r"><button className="btn quiet" onClick={() => setOpen(r)}>Open</button></td></tr>)}
          {rows && !rows.length && <tr><td colSpan={5} className="muted">No incidents recorded. For a practice run, record one with “Practice” in the title.</td></tr>}</tbody></table></div></section>
      {open && <IncidentForm incident={open === 'new' ? null : open} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); load(); }} />}
    </>
  );
}

function IncidentForm({ incident: i, onClose, onSaved }: { incident: Incident | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({ title: i?.title ?? '', severity: i?.severity ?? 'medium', noticedAt: istInput(i?.noticedAt ?? Date.now()), whatHappened: i?.whatHappened ?? '', affected: i?.affected ?? '',
    reference: i?.reference ?? '', rootCause: i?.rootCause ?? '', actions: i?.actions ?? '', contained: !!i?.containedAt, closed: !!i?.closedAt });
  const [duties, setDuties] = useState<Record<string, string>>(Object.fromEntries((i?.duties ?? []).map((d) => [d.key, d.state])));
  const set = (k: string, v: unknown) => setF({ ...f, [k]: v });
  async function save(e: FormEvent) {
    e.preventDefault(); setBusy(true);
    const { reference, rootCause, actions, contained, closed, ...base } = f;
    const json = { ...base, noticedAt: `${f.noticedAt}:00+05:30`, ...(i && { reference, rootCause, actions, contained, closed, ...duties }) };
    try { await papi(i ? `/incidents/${i.id}` : '/incidents', { method: i ? 'PUT' : 'POST', json }); toast('Saved'); onSaved(); } catch (x) { toast(errMsg(x), true); } finally { setBusy(false); }
  }
  return (
    <Modal title={i ? `Incident #${i.id}` : 'Record an incident'} onClose={onClose}>
      <form onSubmit={save}>
        <Field label="Title"><input className="input" value={f.title} onChange={(e) => set('title', e.target.value)} required maxLength={200} /></Field>
        <Field label="Severity"><select className="input" value={f.severity} onChange={(e) => set('severity', e.target.value)}>{SEVERITY.map((s) => <option key={s}>{s}</option>)}</select></Field>
        <Field label="Noticed at (India time)"><input className="input" type="datetime-local" value={f.noticedAt} onChange={(e) => set('noticedAt', e.target.value)} required /></Field>
        <Field label="What happened"><textarea className="input" rows={3} value={f.whatHappened} onChange={(e) => set('whatHappened', e.target.value)} required /></Field>
        <Field label="Who and what was affected"><textarea className="input" rows={2} value={f.affected} onChange={(e) => set('affected', e.target.value)} placeholder="Companies, how many people, which kinds of data" /></Field>
        {i && <>
          {i.duties.map((d) => <Field key={d.key} label={`Tell ${d.label} (${d.hours} hours, by ${at(d.dueAt)})`}><select className="input" value={duties[d.key]} onChange={(e) => setDuties({ ...duties, [d.key]: e.target.value })}>
            <option value="pending">Not told yet</option><option value="done">Told</option><option value="not_needed">Not needed</option></select></Field>)}
          <Field label="Reference numbers"><input className="input" value={f.reference} onChange={(e) => set('reference', e.target.value)} maxLength={200} /></Field>
          <Field label="Cause"><textarea className="input" rows={2} value={f.rootCause} onChange={(e) => set('rootCause', e.target.value)} /></Field>
          <Field label="What was changed so it cannot happen again"><textarea className="input" rows={2} value={f.actions} onChange={(e) => set('actions', e.target.value)} /></Field>
          <label className="check-line"><input type="checkbox" checked={f.contained} onChange={(e) => set('contained', e.target.checked)} /> Contained: it cannot get worse</label>
          <label className="check-line"><input type="checkbox" checked={f.closed} onChange={(e) => set('closed', e.target.checked)} /> Closed</label>
        </>}
        <p className="muted" style={{ fontSize: 13 }}>Saving records it here only. DOSE does not send anything to CERT-In, customers or the Board.</p>
        <button className="btn primary" disabled={busy}>Save</button>
      </form>
    </Modal>
  );
}

const IDLE_MINUTES = 30; // the console reaches every company, so an unattended screen signs itself out

export function PlatformApp() {
  const [authed, setAuthed] = useState(!!store.get());
  const nav = useNavigate();
  useEffect(() => { const f = () => setAuthed(false); window.addEventListener('platform-signout', f); return () => window.removeEventListener('platform-signout', f); }, []);
  const signOut = useCallback(() => {
    const t = store.get();
    if (t) void fetch('/api/platform/logout', { method: 'POST', headers: { Authorization: `Bearer ${t}` }, keepalive: true }).catch(() => {});
    store.clear(); setAuthed(false);
  }, []);
  useEffect(() => {
    if (!authed) return;
    let last = Date.now();
    const seen = () => { last = Date.now(); };
    const t = setInterval(() => { if (Date.now() - last > IDLE_MINUTES * 60_000) signOut(); }, 15_000);
    const on = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;
    on.forEach((e) => window.addEventListener(e, seen, { passive: true }));
    return () => { clearInterval(t); on.forEach((e) => window.removeEventListener(e, seen)); };
  }, [authed, signOut]);
  if (!authed) return <Login onIn={() => { setAuthed(true); nav('/platform'); }} />;
  return (
    <Routes>
      <Route element={<Layout onOut={signOut} />}>
        <Route index element={<Dashboard />} />
        <Route path="companies" element={<Companies />} />
        <Route path="users" element={<UserSearch />} />
        <Route path="payments" element={<Payments />} />
        <Route path="operators" element={<Operators />} />
        <Route path="orgs/:id" element={<CompanyPage />} />
        <Route path="pricing" element={<Pricing />} />
        <Route path="audit" element={<Activity />} />
        <Route path="incidents" element={<Incidents />} />
      </Route>
    </Routes>
  );
}
