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
  const [f, setF] = useState({ email: '', password: '' });
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try { const r = await papi<{ token: string }>('/login', { json: f }); store.set(r.token); onIn(); }
    catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  }
  return (
    <div className="auth-form op-login" style={{ minHeight: '100vh' }}><form onSubmit={submit}>
      <DoseLogo tone="onLight" className="form-logo" />
      <h2>Operator console</h2><p className="muted">For the people who run DOSE. Company staff sign in <Link to="/login">here</Link>.</p>
      <Field label="Email"><input className="input" type="email" autoComplete="username" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required /></Field>
      <Field label="Password"><input className="input" type="password" autoComplete="current-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required /></Field>
      {error && <p className="error-text" role="alert">{error}</p>}
      <button className="btn primary" style={{ width: '100%' }} disabled={busy}>Sign in</button>
    </form></div>
  );
}

function Layout({ onOut }: { onOut: () => void }) {
  return (
    <div className="shell"><aside className="rail">
      <div className="brand op-brand"><DoseLogo /><small>Operator</small></div>
      <nav aria-label="Operator">
        <NavLink end to="/platform">Companies</NavLink>
        <NavLink to="/platform/pricing">Pricing</NavLink>
        <NavLink to="/platform/audit">Activity log</NavLink>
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
  const [ask, setAsk] = useState<null | { kind: 'restore'; backupId: number } | { kind: 'close' }>(null);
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
      <p><Link to="/platform">← All companies</Link></p>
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
              const users = Number(prompt(`Number of billed users for ${tier}?`, tier === 'enterprise' ? '50' : tier === 'growth' ? '10' : '5'));
              if (!Number.isInteger(users) || users < 1) return;
              const addons = tier === 'enterprise' ? [] : d.addons.filter((a) => a.enabled && (a.code === 'billing' || a.code === 'payslips')).map((a) => a.code);
              run('plan', () => papi(`/orgs/${org.id}/plan`, { json: { tier, users, addons } }), `Plan set to ${tier}, ${users} users${addons.length ? ` + ${addons.join(' + ')}` : ''}`);
            }}>{tier[0].toUpperCase() + tier.slice(1)}</button>
          ))}
        </div>
        <div className="actions">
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

      <section className="panel"><div className="pad"><h2>People ({d.users.length})</h2></div>
        <div className="table-wrap"><table className="grid"><thead><tr><th>Username</th><th>Email</th><th>Verified</th></tr></thead>
          <tbody>{d.users.map((u) => <tr key={u.username}><td>{u.username}</td><td>{u.email ?? '–'}</td><td>{u.email ? (u.email_verified_at ? 'Yes' : 'No') : '–'}</td></tr>)}</tbody></table></div>
      </section>

      {d.payments.length > 0 && <section className="panel"><div className="pad"><h2>Payments</h2></div>
        <div className="table-wrap"><table className="grid"><thead><tr><th>Invoice</th><th>Paid</th><th className="r">Seats</th><th className="r">Amount</th></tr></thead>
          <tbody>{d.payments.map((p) => <tr key={p.invoice_number}><td>{p.invoice_number}</td><td>{day(p.paid_at)}</td><td className="num r">{p.seats}</td><td className="num r">{inr(p.amount_paise)}</td></tr>)}</tbody></table></div></section>}

      <section className="panel"><div className="pad"><h2>Activity on this company</h2></div>
        <div className="table-wrap"><table className="grid"><tbody>{d.audit.map((a, i) => <tr key={i}><td>{when(a.created_at)}</td><td>{a.admin_email}</td><td>{a.action.replace('_', ' ')}</td><td className="muted">{a.detail}</td></tr>)}
          {!d.audit.length && <tr><td className="muted">Nothing yet.</td></tr>}</tbody></table></div></section>

      {ask?.kind === 'restore' && <Confirm title="Restore from backup" word={org.slug} label="Restore this backup" danger onClose={() => setAsk(null)}
        text="This replaces ALL of the company's current data (records, files and logins) with the backup. A safety copy of the current data is taken first, and put back automatically if the restore fails."
        onGo={async () => { await papi(`/orgs/${org.id}/restore`, { json: { backupId: ask.backupId, confirm: org.slug } }); setAsk(null); toast('Restored'); load(); }} />}
      {ask?.kind === 'close' && <Confirm title="Close company" word={org.slug} label="Close company" danger onClose={() => setAsk(null)}
        text="Everyone in the company is signed out and can no longer sign in. A final backup is kept for 90 days and payment records are kept. Use Suspend instead if this might be temporary."
        onGo={async () => { await papi(`/orgs/${org.id}/close`, { json: { confirm: org.slug } }); setAsk(null); toast('Company closed'); load(); }} />}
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
  const [rows, setRows] = useState<{ id: number; admin_email: string; action: string; detail: string | null; created_at: string; slug: string | null }[] | null>(null);
  useEffect(() => { papi('/audit').then(setRows).catch((e) => toast(errMsg(e), true)); }, [toast]);
  return (
    <>
      <div className="page-head"><div><h1>Activity log</h1><p className="muted">Every operator action, newest first.</p></div></div>
      <section className="panel"><div className="table-wrap"><table className="grid"><thead><tr><th>When</th><th>Who</th><th>Action</th><th>Company</th><th>Detail</th></tr></thead>
        <tbody>{(rows ?? []).map((a) => <tr key={a.id}><td>{when(a.created_at)}</td><td>{a.admin_email}</td><td>{a.action.replace('_', ' ')}</td><td>{a.slug ?? '–'}</td><td className="muted">{a.detail}</td></tr>)}</tbody></table></div></section>
    </>
  );
}

export function PlatformApp() {
  const [authed, setAuthed] = useState(!!store.get());
  const nav = useNavigate();
  useEffect(() => { const f = () => setAuthed(false); window.addEventListener('platform-signout', f); return () => window.removeEventListener('platform-signout', f); }, []);
  if (!authed) return <Login onIn={() => { setAuthed(true); nav('/platform'); }} />;
  return (
    <Routes>
      <Route element={<Layout onOut={() => { store.clear(); setAuthed(false); }} />}>
        <Route index element={<Companies />} />
        <Route path="orgs/:id" element={<CompanyPage />} />
        <Route path="pricing" element={<Pricing />} />
        <Route path="audit" element={<Activity />} />
      </Route>
    </Routes>
  );
}
