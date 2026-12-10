import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { IoBusinessOutline, IoCubeOutline, IoImagesOutline, IoPeopleOutline, IoMedkitOutline, IoRocketOutline, IoCheckmark, IoCloudUploadOutline, IoArrowForward, IoArrowBack, IoWarningOutline } from 'react-icons/io5';
import { api, tokenStore } from '../api';
import { useAuth } from '../auth';
import { Field, errMsg, useToast } from '../components/ui';
import { ImportDialog, downloadText, type ImportResult } from '../components/ImportDialog';

type Step = 'company' | 'products' | 'detailing' | 'team' | 'doctors' | 'start';
type Progress = {
  status: string; inSetup: boolean; seats: number; trialDays: number; trialEndsAt: number | null; ready: boolean;
  pricing: { tiers: { code: string; name: string; features: string[]; planned: string[]; userListPaise: number; minUsers: number; maxUsers: number | null }[]; addons: { code: string; name: string; userListPaise: number }[]; annualDiscountPercent: number; minBilledUsers: number; priceIncludesGst: boolean; gstPercent: number; trialSeats: number };
  steps: {
    company: { done: boolean; hasLogo: boolean }; products: { done: boolean; count: number };
    detailing: { done: boolean; productsWithSlides: number; slides: number; productsWithout: string[] };
    team: { done: boolean; count: number; reps: number }; doctors: { done: boolean; count: number; assigned: number; repsWithout: string[] };
  };
};
type Product = { id: number; code: string; name: string; packaging: string | null; mrp: string | null };
type Person = { id: number; username: string; full_name: string; role: string; status: string; manager_ids: number[] };
type Doc = { id: number; name: string; category: string | null; speciality: string | null; area: string | null };

const STEPS: { id: Step; title: string; blurb: string; icon: typeof IoCubeOutline }[] = [
  { id: 'company', title: 'Your company', blurb: 'Logo, colours and business details', icon: IoBusinessOutline },
  { id: 'products', title: 'Products', blurb: 'What your team promotes', icon: IoCubeOutline },
  { id: 'detailing', title: 'Detailing slides', blurb: 'What reps show doctors', icon: IoImagesOutline },
  { id: 'team', title: 'Team', blurb: 'Field executives and managers', icon: IoPeopleOutline },
  { id: 'doctors', title: 'Doctor lists', blurb: 'Who each rep visits', icon: IoMedkitOutline },
  { id: 'start', title: 'Start free trial', blurb: '30 days, no card needed', icon: IoRocketOutline },
];
const rupees = (p: number) => '₹' + (p / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const codeFrom = (name: string) => name.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 20) || 'P';
const ROLE: Record<string, string> = { L1: 'Field executive', L2: 'Area manager', L3: 'Regional manager', admin: 'Administrator' };
const tempPassword = () => { const a = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let s = ''; const r = new Uint32Array(12); crypto.getRandomValues(r); r.forEach((x) => (s += a[x % a.length])); return s; };

/** The one guided setup a new company goes through; the 30-day free trial starts at the end. */
export function Setup() {
  const { me, brand, reload, refreshBrand } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const [p, setP] = useState<Progress | null>(null);
  const [step, setStep] = useState<Step>('company');
  const load = useCallback(() => api<Progress>('/onboarding').then((x) => { setP(x); return x; }).catch((e) => { toast(errMsg(e), true); return null; }), [toast]);
  useEffect(() => {
    load().then((x) => {
      if (!x) return;
      if (!x.inSetup) { nav('/', { replace: true }); return; }
      const first = (['products', 'detailing', 'team', 'doctors'] as Step[]).find((s) => !x.steps[s as keyof Progress['steps']].done);
      setStep(x.steps.company.hasLogo || first !== 'products' ? (first ?? 'start') : 'company');
    });
  }, [load, nav]);
  if (!me || !p) return <div className="setup-loading">Loading…</div>;
  const idx = STEPS.findIndex((s) => s.id === step);
  const done = (s: Step) => (s === 'start' ? false : p.steps[s].done);
  const go = (d: number) => { setStep(STEPS[Math.min(STEPS.length - 1, Math.max(0, idx + d))].id); window.scrollTo(0, 0); };
  const refresh = () => { load(); };
  const doneCount = (['company', 'products', 'detailing', 'team', 'doctors'] as Step[]).filter(done).length;

  return (
    <div className="setup">
      <aside className="setup-rail">
        <div className="org"><div className="mark">{brand.logoUrl ? <img src={brand.logoUrl} alt="" /> : brand.name.charAt(0).toUpperCase()}</div><div><strong>{brand.name}</strong><small>Setting up DOSE</small></div></div>
        <div className="setup-meter" aria-label={`${doneCount} of 5 steps done`}><i style={{ width: `${(doneCount / 5) * 100}%` }} /></div>
        <ol>
          {STEPS.map((s, i) => (
            <li key={s.id} className={`${s.id === step ? 'on' : ''}${done(s.id) ? ' done' : ''}`}>
              <button onClick={() => setStep(s.id)} aria-current={s.id === step ? 'step' : undefined}>
                <span className="dot">{done(s.id) ? <IoCheckmark /> : i + 1}</span>
                <span><strong>{s.title}</strong><small>{s.blurb}</small></span>
              </button>
            </li>
          ))}
        </ol>
        <p className="rail-foot">Your free trial clock starts only when setup is finished.</p>
      </aside>
      <main className="setup-main">
        <div className="setup-head">
          <span className="eyebrow">Step {idx + 1} of {STEPS.length}</span>
          <h1>{STEPS[idx].title}</h1>
        </div>
        {step === 'company' && <CompanyStep onSaved={() => { refreshBrand(); refresh(); go(1); }} />}
        {step === 'products' && <ProductsStep progress={p} onChange={refresh} />}
        {step === 'detailing' && <DetailingStep progress={p} onChange={refresh} />}
        {step === 'team' && <TeamStep progress={p} onChange={refresh} />}
        {step === 'doctors' && <DoctorsStep progress={p} onChange={refresh} />}
        {step === 'start' && <StartStep progress={p} onStarted={async () => { await reload(); nav('/', { replace: true }); }} jump={setStep} />}
        {step !== 'start' && step !== 'company' && (
          <div className="setup-nav">
            <button className="btn" onClick={() => go(-1)}><IoArrowBack /> Back</button>
            <button className="btn primary big" disabled={!done(step)} onClick={() => go(1)}>Continue <IoArrowForward /></button>
          </div>
        )}
        <p className="setup-exit muted">Need a break? Everything is saved as you go. <Link to="/account">Account</Link> · <button className="linklike" onClick={() => { tokenStore.clear(); window.location.assign('/login'); }}>Sign out</button></p>
      </main>
    </div>
  );
}

// ---------- 1. company ----------
function CompanyStep({ onSaved }: { onSaved: () => void }) {
  const toast = useToast();
  const [s, setS] = useState<Record<string, string> | null>(null);
  const [logo, setLogo] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api<Record<string, string>>('/settings').then(setS).catch((e) => toast(errMsg(e), true)); }, [toast]);
  if (!s) return null;
  const set = (k: string) => (e: { target: { value: string } }) => setS({ ...s, [k]: e.target.value });
  async function save(e: FormEvent) {
    e.preventDefault(); setBusy(true);
    try {
      const keys = ['company_name', 'primary_color', 'accent_color', 'address', 'phone', 'gst_number'];
      await api('/settings', { method: 'PUT', json: Object.fromEntries(keys.filter((k) => s![k] != null).map((k) => [k, s![k]])) });
      if (logo) { const f = new FormData(); f.append('logo', logo); await api('/settings/logo', { form: f }); }
      toast('Saved'); onSaved();
    } catch (err) { toast(errMsg(err), true); } finally { setBusy(false); }
  }
  return (
    <form className="setup-card" onSubmit={save}>
      <p className="lead">This is how your team sees DOSE: your name, your logo and your colours on every screen and on the sign-in page.</p>
      <div className="row">
        <Field label="Company name"><input className="input" value={s.company_name ?? ''} onChange={set('company_name')} required minLength={2} /></Field>
        <Field label="Logo" hint="PNG, JPEG or WebP, up to 2 MB. Optional."><input className="input" type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => setLogo(e.target.files?.[0] ?? null)} /></Field>
      </div>
      <div className="row">
        <Field label="Main colour"><div className="swatch-row"><input type="color" value={s.primary_color ?? '#5B52A3'} onChange={set('primary_color')} aria-label="Main colour" /><span className="num muted">{s.primary_color}</span></div></Field>
        <Field label="Accent colour"><div className="swatch-row"><input type="color" value={s.accent_color ?? '#E81858'} onChange={set('accent_color')} aria-label="Accent colour" /><span className="num muted">{s.accent_color}</span></div></Field>
        <Field label="GST number" hint="Optional"><input className="input" value={s.gst_number ?? ''} onChange={set('gst_number')} maxLength={20} /></Field>
      </div>
      <div className="row">
        <Field label="Phone" hint="Optional"><input className="input" value={s.phone ?? ''} onChange={set('phone')} maxLength={30} /></Field>
        <Field label="Address" hint="Optional"><input className="input" value={s.address ?? ''} onChange={set('address')} maxLength={300} /></Field>
      </div>
      <div className="setup-nav"><span /><button className="btn primary big" disabled={busy}>{busy ? 'Saving…' : <>Save and continue <IoArrowForward /></>}</button></div>
    </form>
  );
}

// ---------- 2. products ----------
function ProductsStep({ progress, onChange }: { progress: Progress; onChange: () => void }) {
  const toast = useToast();
  const [rows, setRows] = useState<Product[] | null>(null);
  const [f, setF] = useState({ name: '', code: '', packaging: '', mrp: '', gst_percent: '12' });
  const [busy, setBusy] = useState(false);
  const [importing, setImporting] = useState(false);
  const load = useCallback(() => { api<Product[]>('/products').then(setRows).catch((e) => toast(errMsg(e), true)); }, [toast]);
  useEffect(() => { load(); }, [load]);
  async function add(e: FormEvent) {
    e.preventDefault(); setBusy(true);
    try {
      await api('/products', { json: { name: f.name.trim(), code: (f.code.trim() || codeFrom(f.name)).toUpperCase(), packaging: f.packaging || null, mrp: f.mrp ? Number(f.mrp) : null, gst_percent: f.gst_percent ? Number(f.gst_percent) : null } });
      setF({ ...f, name: '', code: '', packaging: '', mrp: '' }); load(); onChange();
    } catch (err) { toast(errMsg(err), true); } finally { setBusy(false); }
  }
  return (
    <div className="setup-card">
      <p className="lead">Add the products your team promotes. Prices and GST are used later for targets and invoices; you can fill them in now or later.</p>
      <form className="quick-add" onSubmit={add}>
        <Field label="Product name"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required placeholder="e.g. Folicare 5mg" /></Field>
        <Field label="Code" hint="Optional"><input className="input" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} placeholder={f.name ? codeFrom(f.name) : 'Auto'} maxLength={40} /></Field>
        <Field label="Pack"><input className="input" value={f.packaging} onChange={(e) => setF({ ...f, packaging: e.target.value })} placeholder="10 x 10" maxLength={40} /></Field>
        <Field label="MRP (₹)"><input className="input num" inputMode="decimal" value={f.mrp} onChange={(e) => setF({ ...f, mrp: e.target.value })} /></Field>
        <Field label="GST %"><select className="input" value={f.gst_percent} onChange={(e) => setF({ ...f, gst_percent: e.target.value })}>{['0', '5', '12', '18', '28'].map((g) => <option key={g}>{g}</option>)}</select></Field>
        <button className="btn primary" disabled={busy}>Add</button>
      </form>
      <div className="or-import"><span>or</span><button className="btn" onClick={() => setImporting(true)}><IoCloudUploadOutline /> Import a spreadsheet</button></div>
      <ListBox empty="No products yet." count={progress.steps.products.count} noun="product">
        {rows?.map((r) => <li key={r.id}><strong>{r.name}</strong><span className="muted">{[r.code, r.packaging, r.mrp && `MRP ₹${Number(r.mrp)}`].filter(Boolean).join(' · ')}</span></li>)}
      </ListBox>
      {importing && <ImportDialog path="products" noun="product" intro="Upload a .csv or .xlsx file with columns such as code, name, packaging, hsn_code, gst_percent, pts, ptr, mrp. Products with a code that already exists are updated." onClose={() => setImporting(false)} onDone={() => { load(); onChange(); }} />}
    </div>
  );
}

function ListBox({ empty, count, noun, children }: { empty: string; count: number; noun: string; children: ReactNode }) {
  return (
    <div className="listbox">
      <div className="listbox-head"><strong>{count} {noun}{count === 1 ? '' : 's'}</strong></div>
      {count ? <ul>{children}</ul> : <p className="muted pad">{empty}</p>}
    </div>
  );
}

// ---------- 3. detailing ----------
function DetailingStep({ progress, onChange }: { progress: Progress; onChange: () => void }) {
  const toast = useToast();
  const [rows, setRows] = useState<(Product & { slides: number })[] | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const load = useCallback(async () => {
    try {
      const prods = await api<Product[]>('/products');
      const counts = await Promise.all(prods.map((x) => api<unknown[]>(`/products/${x.id}/detailing`).then((a) => a.length).catch(() => 0)));
      setRows(prods.map((x, i) => ({ ...x, slides: counts[i] })));
    } catch (e) { toast(errMsg(e), true); }
  }, [toast]);
  useEffect(() => { load(); }, [load]);
  async function upload(id: number, files: FileList) {
    if (!files.length) return;
    setBusy(id);
    const form = new FormData(); Array.from(files).forEach((f) => form.append('images', f));
    try {
      const r = await api<{ saved: unknown[]; rejected: { name: string }[] }>(`/products/${id}/detailing`, { form });
      toast(`${r.saved.length} slide${r.saved.length === 1 ? '' : 's'} added`);
      if (r.rejected.length) toast(`${r.rejected.length} skipped: use PNG, JPEG or WebP images up to 5 MB`, true);
      load(); onChange();
    } catch (e) { toast(errMsg(e), true); } finally { setBusy(null); }
  }
  const missing = progress.steps.detailing.productsWithout;
  return (
    <div className="setup-card">
      <p className="lead">Upload the slides reps show doctors during a call, in the order they should appear. Each product can have up to 60 slides.</p>
      {missing.length > 0 && progress.steps.detailing.done && <p className="banner warn"><IoWarningOutline /> {missing.length} product{missing.length === 1 ? ' has' : 's have'} no slides yet: {missing.slice(0, 6).join(', ')}{missing.length > 6 ? '…' : ''}. You can add them later from Products.</p>}
      <ul className="slide-list">
        {rows?.map((r) => (
          <li key={r.id}>
            <div><strong>{r.name}</strong><span className={`tag ${r.slides ? 'approved' : 'off'}`}>{r.slides ? `${r.slides} slide${r.slides === 1 ? '' : 's'}` : 'No slides'}</span></div>
            <label className={`btn ${r.slides ? '' : 'primary'}`}>{busy === r.id ? 'Uploading…' : <><IoCloudUploadOutline /> {r.slides ? 'Add more' : 'Upload slides'}</>}
              <input type="file" hidden multiple accept="image/png,image/jpeg,image/webp" disabled={busy !== null} onChange={(e) => { if (e.target.files) upload(r.id, e.target.files); e.target.value = ''; }} />
            </label>
          </li>
        ))}
      </ul>
      <p className="muted" style={{ fontSize: 13 }}>Tip: export your detailing deck as images (PowerPoint: File → Export → PNG) and select all of a product's slides at once.</p>
    </div>
  );
}

// ---------- 4. team ----------
function TeamStep({ progress, onChange }: { progress: Progress; onChange: () => void }) {
  const toast = useToast();
  const { me } = useAuth();
  const [rows, setRows] = useState<Person[] | null>(null);
  const [f, setF] = useState({ fullName: '', username: '', role: 'L1', managerId: '' });
  const [made, setMade] = useState<{ username: string; password: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [importing, setImporting] = useState(false);
  const load = useCallback(() => { api<Person[]>('/users').then(setRows).catch((e) => toast(errMsg(e), true)); }, [toast]);
  useEffect(() => { load(); }, [load]);
  const managers = (rows ?? []).filter((u) => u.status === 'active' && u.role !== 'L1');
  async function add(e: FormEvent) {
    e.preventDefault(); setBusy(true);
    const password = tempPassword();
    const username = f.username.trim().toLowerCase();
    try {
      await api('/users', { json: { fullName: f.fullName.trim(), username, password, role: f.role, managerIds: f.managerId ? [Number(f.managerId)] : [] } });
      setMade((m) => [...m, { username, password }]);
      setF({ ...f, fullName: '', username: '' }); load(); onChange();
    } catch (err) { toast(errMsg(err), true); } finally { setBusy(false); }
  }
  const auto = (name: string) => name.trim().toLowerCase().split(/\s+/).filter(Boolean).slice(0, 2).join('.').replace(/[^a-z0-9.]/g, '');
  return (
    <div className="setup-card">
      <p className="lead">Add your field executives and their managers. Each person signs in with your company code <strong>{me?.company.slug}</strong>, their username and a password. Add managers first so you can pick them for the reps.</p>
      <form className="quick-add" onSubmit={add}>
        <Field label="Full name"><input className="input" value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value, username: f.username && f.username !== auto(f.fullName) ? f.username : auto(e.target.value) })} required minLength={2} /></Field>
        <Field label="Username"><input className="input" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} required minLength={3} autoCapitalize="none" /></Field>
        <Field label="Role"><select className="input" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}><option value="L1">Field executive</option><option value="L2">Area manager</option><option value="L3">Regional manager</option></select></Field>
        <Field label="Reports to"><select className="input" value={f.managerId} onChange={(e) => setF({ ...f, managerId: e.target.value })}><option value="">Nobody</option>{managers.map((m) => <option key={m.id} value={m.id}>{m.full_name}</option>)}</select></Field>
        <button className="btn primary" disabled={busy}>Add</button>
      </form>
      <div className="or-import"><span>or</span><button className="btn" onClick={() => setImporting(true)}><IoCloudUploadOutline /> Import a spreadsheet</button></div>
      {made.length > 0 && (
        <div className="creds" role="status">
          <h3>Temporary passwords</h3>
          <p className="muted">Shown only here. Share each one privately; people can change theirs from Account.</p>
          <table className="grid"><tbody>{made.map((m) => <tr key={m.username}><td>{m.username}</td><td className="num"><code>{m.password}</code></td></tr>)}</tbody></table>
          <button className="btn" onClick={() => downloadText('temporary-passwords.csv', 'username,temporary_password\n' + made.map((m) => `${m.username},${m.password}`).join('\n') + '\n')}>Download as .csv</button>
        </div>
      )}
      <ListBox empty="Only you so far." count={progress.steps.team.count} noun="team member">
        {rows?.filter((u) => u.role !== 'admin').map((u) => <li key={u.id}><strong>{u.full_name}</strong><span className="muted">{u.username} · {ROLE[u.role]}{u.manager_ids.length ? ` · reports to ${u.manager_ids.map((id) => rows.find((x) => x.id === id)?.full_name).filter(Boolean).join(', ')}` : ''}</span></li>)}
      </ListBox>
      <p className="muted" style={{ fontSize: 13 }}>Your free trial includes up to {progress.seats} people, including you.</p>
      {importing && <ImportDialog path="users" noun="team member" onClose={() => setImporting(false)} onDone={() => { load(); onChange(); }}
        intro="Upload a .csv or .xlsx file (up to 100 people) with full_name, username, role (L1, L2 or L3) and manager (their manager's username). Leave password blank to generate one."
        afterCommit={(r: ImportResult) => r.extra?.generatedPasswords?.length ? (
          <div className="creds" role="alert"><h3>Save these temporary passwords now</h3><p className="muted">They are shown only once.</p>
            <button className="btn" onClick={() => downloadText('temporary-passwords.csv', 'username,temporary_password\n' + r.extra!.generatedPasswords!.map((g) => `${g.username},${g.password}`).join('\n') + '\n')}>Download passwords (.csv)</button></div>) : null} />}
    </div>
  );
}

// ---------- 5. doctors ----------
function DoctorsStep({ progress, onChange }: { progress: Progress; onChange: () => void }) {
  const toast = useToast();
  const [people, setPeople] = useState<Person[]>([]);
  const [docs, setDocs] = useState<Doc[] | null>(null);
  const [counts, setCounts] = useState<Record<number, number>>({});
  const [f, setF] = useState({ name: '', category: '', speciality: '', area: '', assign: '' });
  const [busy, setBusy] = useState(false);
  const [importing, setImporting] = useState(false);
  const reps = useMemo(() => people.filter((u) => u.status === 'active' && u.role !== 'admin'), [people]);
  const load = useCallback(async () => {
    try {
      const [ppl, all] = await Promise.all([api<Person[]>('/users'), api<Doc[]>('/doctors')]);
      setPeople(ppl); setDocs(all);
      const fieldPeople = ppl.filter((u) => u.status === 'active' && u.role !== 'admin');
      const c = await Promise.all(fieldPeople.map((u) => api<Doc[]>(`/doctors?userId=${u.id}`).then((l) => l.length).catch(() => 0)));
      setCounts(Object.fromEntries(fieldPeople.map((u, i) => [u.id, c[i]])));
    } catch (e) { toast(errMsg(e), true); }
  }, [toast]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (!f.assign && reps[0]) setF((s) => ({ ...s, assign: String(reps.find((r) => r.role === 'L1')?.id ?? reps[0].id) })); }, [reps, f.assign]);
  async function add(e: FormEvent) {
    e.preventDefault(); setBusy(true);
    try {
      await api('/doctors', { json: { name: f.name.trim(), category: f.category || undefined, speciality: f.speciality || undefined, area: f.area || undefined, assignTo: [Number(f.assign)] } });
      setF({ ...f, name: '' }); load(); onChange();
    } catch (err) { toast(errMsg(err), true); } finally { setBusy(false); }
  }
  const without = progress.steps.doctors.repsWithout;
  return (
    <div className="setup-card">
      <p className="lead">Give each field executive the doctors they visit. Reps can add doctors themselves later too, and clinic locations are pinned on the first visit.</p>
      <form className="quick-add" onSubmit={add}>
        <Field label="Doctor's name"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required minLength={2} placeholder="Dr ..." /></Field>
        <Field label="Category" hint="e.g. Gyn, GP"><input className="input" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} maxLength={40} /></Field>
        <Field label="Area"><input className="input" value={f.area} onChange={(e) => setF({ ...f, area: e.target.value })} maxLength={80} /></Field>
        <Field label="Assign to"><select className="input" value={f.assign} onChange={(e) => setF({ ...f, assign: e.target.value })} required>{reps.map((r) => <option key={r.id} value={r.id}>{r.full_name}</option>)}</select></Field>
        <button className="btn primary" disabled={busy || !reps.length}>Add</button>
      </form>
      <div className="or-import"><span>or</span><button className="btn" onClick={() => setImporting(true)}><IoCloudUploadOutline /> Import a spreadsheet</button></div>
      {without.length > 0 && <p className="banner warn"><IoWarningOutline /> No doctors yet for: {without.join(', ')}.</p>}
      <div className="listbox">
        <div className="listbox-head"><strong>{docs?.length ?? 0} doctors · {progress.steps.doctors.assigned} assigned</strong></div>
        <ul>{reps.map((r) => <li key={r.id}><strong>{r.full_name}</strong><span className={counts[r.id] ? 'muted' : 'tag pending'}>{counts[r.id] ?? 0} doctor{counts[r.id] === 1 ? '' : 's'}</span></li>)}</ul>
      </div>
      {importing && <ImportDialog path="doctors" noun="doctor" onClose={() => setImporting(false)} onDone={() => { load(); onChange(); }}
        intro="Upload a .csv or .xlsx file with name, category, speciality, area, hq, phone and assigned_to (the rep's username; several separated by ;). Uploading again updates instead of duplicating." />}
    </div>
  );
}

// ---------- 6. start ----------
function StartStep({ progress, onStarted, jump }: { progress: Progress; onStarted: () => void; jump: (s: Step) => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const gst = progress.pricing.priceIncludesGst ? 'GST included' : '+ GST';
  const todo = (Object.entries(progress.steps) as [Step, { done: boolean }][]).filter(([, s]) => !s.done);
  async function start() {
    setBusy(true);
    try { await api('/onboarding/complete', { json: {} }); toast(`Your ${progress.trialDays}-day free trial has started`); onStarted(); }
    catch (e) { toast(errMsg(e), true); } finally { setBusy(false); }
  }
  return (
    <div className="setup-card">
      {todo.length > 0 ? (
        <div className="banner warn"><IoWarningOutline /> A few steps are left before the trial can start:{' '}
          {todo.map(([k], i) => <span key={k}>{i ? ', ' : ''}<button className="linklike" onClick={() => jump(k)}>{STEPS.find((s) => s.id === k)!.title}</button></span>)}.</div>
      ) : <p className="lead">Everything is in place. Start your {progress.trialDays}-day free trial and your team can sign in right away.</p>}
      <div className="price-box">
        <div className="price-row base"><div><strong>Free trial</strong><span className="muted">{progress.trialDays} days with every feature, add-ons included, for up to {progress.pricing.trialSeats} users. No card needed.</span></div><div className="num">₹0</div><span className="tag approved">Now</span></div>
        {progress.pricing.tiers.map((t) => (
          <div className="price-row" key={t.code}>
            <div><strong>{t.name}</strong><span className="muted">{t.maxUsers ? `${t.minUsers} to ${t.maxUsers} users` : `${t.minUsers}+ users`} · {t.features.join(' · ')}</span></div>
            <div className="num">{rupees(t.userListPaise)}<small className="muted per">per user / month {gst}</small></div><span />
          </div>
        ))}
        <div className="price-row total"><div><strong>After the trial</strong><span className="muted">Every active user is billed, including you. {progress.pricing.minBilledUsers > 1 ? `At least ${progress.pricing.minBilledUsers} users are billed. ` : ''}Billing and Payslips add-ons are {progress.pricing.addons.map((a) => rupees(a.userListPaise)).join(' and ')} per user / month each. Nothing to pay for {progress.trialDays} days; choose a plan in Billing whenever you're ready. Annual billing saves {progress.pricing.annualDiscountPercent}%.</span></div><span /><span /></div>
      </div>
      <div className="setup-nav"><button className="btn" onClick={() => jump('doctors')}><IoArrowBack /> Back</button>
        <button className="btn accent big" disabled={busy || todo.length > 0} onClick={start}><IoRocketOutline /> {busy ? 'Starting…' : `Start my ${progress.trialDays}-day free trial`}</button></div>
    </div>
  );
}

/** Shown to team members who sign in before their admin has finished setup. */
export function SetupPending() {
  const { me, brand, signOut } = useAuth();
  return (
    <div className="setup-wait">
      <div className="mark">{brand.logoUrl ? <img src={brand.logoUrl} alt="" /> : brand.name.charAt(0).toUpperCase()}</div>
      <h1>{brand.name} is getting DOSE ready</h1>
      <p className="muted">Hi {me?.user.full_name.split(' ')[0]}. Your admin is still setting up products, detailing and doctor lists. You'll be able to start once they finish; check back soon.</p>
      <button className="btn" onClick={signOut}>Sign out</button>
    </div>
  );
}
