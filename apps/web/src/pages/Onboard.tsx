import { useEffect, useRef, useState, type ReactNode, type KeyboardEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { IoAttach, IoSend, IoCheckmarkCircle, IoWarningOutline, IoDownloadOutline, IoLogOutOutline } from 'react-icons/io5';
import { api, ApiError, tokenStore } from '../api';
import { useAuth } from '../auth';
import { CompanyMark, errMsg } from '../components/ui';
import { DoseLogo, PoweredBy } from '../components/DoseLogo';
import { downloadText, downloadWithAuth, type ImportResult } from '../components/ImportDialog';
import { SetupPending } from './Setup';

/**
 * Chat-style registration and setup. One screen replaces the sign-up form and the setup wizard:
 * DOSE asks one question at a time, the admin answers by typing, tapping a quick reply or attaching a file.
 * Lists (products, team, doctors) can be attached as .csv/.xlsx or typed one per line; typed rows are turned
 * into a CSV in the browser and sent through the same import endpoints (preview, then commit) as file uploads.
 * Nothing here is new on the server: sign-up, branding, imports, slides and "start trial" are the existing APIs.
 */

type Progress = {
  status: string; inSetup: boolean; seats: number; trialDays: number; ready: boolean;
  pricing: { tiers: { code: string; name: string; features: string[]; planned: string[]; userListPaise: number; minUsers: number; maxUsers: number | null }[]; addons: { code: string; name: string; userListPaise: number }[]; annualDiscountPercent: number; minBilledUsers: number; priceIncludesGst: boolean; gstPercent: number; trialSeats: number };
  steps: {
    company: { done: boolean; hasLogo: boolean }; products: { done: boolean; count: number };
    detailing: { done: boolean; productsWithSlides: number; slides: number; productsWithout: string[] };
    team: { done: boolean; count: number; reps: number }; doctors: { done: boolean; count: number; assigned: number; repsWithout: string[] };
  };
};
type Product = { id: number; code: string; name: string };
type Person = { id: number; username: string; full_name: string; role: string; status: string };
type Msg = { id: number; from: 'bot' | 'me'; body: ReactNode };
type Chip = { label: string; primary?: boolean; quiet?: boolean; onPick: () => void };
type Prompt = {
  input?: 'text' | 'password' | 'email' | 'list';
  placeholder?: string;
  accept?: string; multiple?: boolean;
  chips?: Chip[];
  onText?: (t: string) => void;
  onFiles?: (f: File[]) => void;
};
type Milestone = 'account' | 'company' | 'products' | 'slides' | 'team' | 'doctors' | 'start';
const MILESTONES: { id: Milestone; label: string }[] = [
  { id: 'account', label: 'Account' }, { id: 'company', label: 'Company' }, { id: 'products', label: 'Products' },
  { id: 'slides', label: 'Slides' }, { id: 'team', label: 'Team' }, { id: 'doctors', label: 'Doctors' }, { id: 'start', label: 'Start' },
];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const slugify = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
const codeFrom = (name: string) => name.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 20) || 'P';
const rupees = (p: number) => '₹' + (p / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const first = (name: string) => name.trim().split(/\s+/)[0] || name;
const norm = (s: string) => s.toLowerCase().replace(/^dr\.?\s+/, '').replace(/[^a-z0-9]+/g, ' ').trim();
const ROLE_LABEL: Record<string, string> = { L1: 'Rep', L2: 'Area manager', L3: 'Regional manager', admin: 'Admin' };
/** Finds a person by what the admin typed: full name, username, first name, or the start of the name. */
function findPerson<T extends { name: string; username: string }>(typed: string, people: T[]): T | undefined {
  const n = norm(typed); if (!n) return undefined;
  return people.find((u) => norm(u.name) === n || u.username === typed.toLowerCase())
    ?? people.find((u) => norm(first(u.name)) === n)
    ?? people.find((u) => norm(u.name).startsWith(n));
}
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SLUG = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/;
const USERNAME = /^[a-z0-9._-]{3,50}$/;

/** "1. Folicare, 10x10, 120" → ["Folicare", "10x10", "120"]. Commas, tabs (pasted from Excel) or | separate columns. */
function splitLines(text: string): string[][] {
  return text.split(/\r?\n/).map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim()).filter(Boolean)
    .map((l) => l.split(/\t|\||,/).map((c) => c.trim()));
}
const csvCell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
const toCsvFile = (name: string, rows: string[][]) => new File([rows.map((r) => r.map(csvCell).join(',')).join('\n') + '\n'], name, { type: 'text/csv' });

function roleOf(s: string): string | null {
  const r = s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').trim();
  if (!r) return 'L1';
  if (/^(l1|rep|mr|be|bde|pso|tso|field|executive|medical rep|field executive|sales executive|business executive)\b/.test(r) || /\b(rep|executive|mr)$/.test(r)) return 'L1';
  if (/^(l2|am|abm|asm|area|first line|flm)\b/.test(r) || /\barea\b/.test(r)) return 'L2';
  if (/^(l3|rm|rbm|zm|zbm|regional|zonal|sm|slm|national|nsm)\b/.test(r) || /\b(regional|zonal)\b/.test(r)) return 'L3';
  if (/manager/.test(r)) return 'L2';
  return null;
}
function usernameFor(name: string, taken: Set<string>): string {
  const parts = name.toLowerCase().replace(/^dr\.?\s+/, '').split(/\s+/).map((p) => p.replace(/[^a-z0-9]/g, '')).filter(Boolean);
  let base = parts.slice(0, 2).join('.') || 'user';
  if (base.length < 3) base = (base + 'user').slice(0, 6);
  let u = base.slice(0, 46); let n = 2;
  while (taken.has(u)) u = `${base.slice(0, 44)}${n++}`;
  taken.add(u);
  return u;
}

export function Onboard() {
  const { me, brand, loading, signIn, reload } = useAuth();
  const nav = useNavigate();
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const [typing, setTyping] = useState(false);
  const [text, setText] = useState('');
  const [stage, setStage] = useState<Milestone>('account');
  const started = useRef(false);
  const idRef = useRef(0);
  const endRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const inputRef = useRef<HTMLTextAreaElement & HTMLInputElement>(null);
  // Everything the chat collects. A ref, so handlers created in earlier renders always see current values.
  const d = useRef({ company: '', code: '', adminName: '', email: '', username: '', password: '', addons: null as string[] | null, teamSize: 0 });

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [msgs, typing, prompt]);
  useEffect(() => { if (prompt?.input) inputRef.current?.focus(); }, [prompt]);

  // ---------- chat plumbing ----------
  const push = (from: Msg['from'], body: ReactNode) => setMsgs((m) => [...m, { id: ++idRef.current, from, body }]);
  async function say(...bodies: ReactNode[]) {
    for (const b of bodies) { setTyping(true); await sleep(380); setTyping(false); push('bot', b); }
  }
  async function ask(bodies: ReactNode | ReactNode[], p: Prompt) {
    setPrompt(null);
    await say(...(Array.isArray(bodies) ? bodies : [bodies]));
    setPrompt(p);
  }
  function sendText() {
    const t = text.trim();
    if (!t || !prompt?.onText) return;
    push('me', prompt.input === 'password' ? '•'.repeat(Math.min(t.length, 16)) : <span className="ob-pre">{t}</span>);
    const h = prompt.onText; setPrompt(null); setText(''); h(t);
  }
  function pickChip(c: Chip) {
    push('me', c.label);
    setPrompt(null); c.onPick();
  }
  function sendFiles(list: FileList | null) {
    if (!list?.length || !prompt?.onFiles) return;
    const files = Array.from(list);
    push('me', <span className="ob-files"><IoAttach /> {files.length === 1 ? files[0].name : `${files.length} files: ${files.slice(0, 3).map((f) => f.name).join(', ')}${files.length > 3 ? '…' : ''}`}</span>);
    const h = prompt.onFiles; setPrompt(null); h(files);
  }
  const onKey = (e: KeyboardEvent) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendText(); } };

  // ---------- start or resume ----------
  useEffect(() => {
    if (loading || started.current) return;
    if (me && (!me.setupPending || me.user.role !== 'admin')) return;
    started.current = true;
    if (!me) void askCompany(true);
    else void resume();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, me]);

  if (!loading && me && !me.setupPending && !started.current) return <Navigate to="/" replace />;
  if (!loading && me && me.setupPending && me.user.role !== 'admin') return <SetupPending />;

  const progress = () => api<Progress>('/onboarding');
  async function resume() {
    let p: Progress;
    try { p = await progress(); } catch (e) { await say(<Err>{errMsg(e)}</Err>); return; }
    try { const a = localStorage.getItem(`dose.onboard.addons.${me!.company.slug}`); if (a) d.current.addons = JSON.parse(a); } catch { /* ignore */ }
    d.current.code = me!.company.slug;
    await say(<>Welcome back, {first(me!.user.full_name)}. Everything you added so far is saved, so let's pick up where you left off.</>);
    await nextFrom(p);
  }
  async function nextFrom(p: Progress) {
    if (!p.steps.products.done) return askProducts();
    if (!p.steps.detailing.done) return askSlides();
    if (!p.steps.team.done) return askTeam();
    if (!p.steps.doctors.done) return askDoctors();
    return finish();
  }

  // ---------- 1. account (before sign-in) ----------
  async function askCompany(greet = false, problem?: string) {
    setStage('account');
    await ask([
      ...(greet ? [<>Hi 👋 I'm going to set up <strong>DOSE</strong> for your company. It takes a few minutes: just answer as we go, and you can attach files whenever I ask for a list.</>,
        <span className="muted">Already registered? <Link to="/login">Sign in</Link> and I'll continue from where you stopped.</span>] : []),
      ...(problem ? [<Err>{problem}</Err>] : []),
      <>What's your company called?</>,
    ], { input: 'text', placeholder: 'e.g. Syv Biotech Pvt Ltd', onText: (t) => {
      if (t.length < 2 || t.length > 150) return void askCompany(false, 'That name looks too short. Please type the full company name.');
      d.current.company = t; d.current.code = slugify(t);
      void askCode();
    } });
  }
  async function askCode(problem?: string) {
    const c = d.current.code;
    const ok = SLUG.test(c);
    await ask([
      ...(problem ? [<Err>{problem}</Err>] : []),
      problem ? <>Please type a different company code (letters, digits and hyphens), for example <code className="ob-code">{(c + '-hq').slice(0, 40)}</code>.</>
        : ok ? <>Your team will sign in with the company code <code className="ob-code">{c}</code>. Keep it, or type a different one.</>
        : <>Pick a short company code your team will type to sign in (letters, digits and hyphens).</>,
    ], {
      input: 'text', placeholder: 'company code',
      chips: ok && !problem ? [{ label: `Keep “${c}”`, primary: true, onPick: () => void askName() }] : [],
      onText: (t) => {
        const s = slugify(t);
        if (!SLUG.test(s)) return void askCode('A company code needs 3 to 40 letters, digits or hyphens.');
        d.current.code = s; void askName();
      },
    });
  }
  async function askName(problem?: string) {
    await ask([...(problem ? [<Err>{problem}</Err>] : []), <>Great. And what's your name?</>], {
      input: 'text', placeholder: 'Your full name', onText: (t) => {
        if (t.length < 2) return void askName('Please type your full name.');
        d.current.adminName = t; void askEmail();
      },
    });
  }
  async function askEmail(problem?: string) {
    await ask([...(problem ? [<Err>{problem}</Err>] : []), <>Thanks, {first(d.current.adminName)}. What's your work email? I'll send a link there to verify it.</>], {
      input: 'email', placeholder: 'you@company.com', onText: (t) => {
        if (!EMAIL.test(t)) return void askEmail("That doesn't look like an email address.");
        d.current.email = t.toLowerCase(); void askUsername();
      },
    });
  }
  async function askUsername(problem?: string) {
    const suggestion = usernameFor(d.current.adminName, new Set());
    await ask([...(problem ? [<Err>{problem}</Err>] : []), <>Choose a username for signing in.</>], {
      input: 'text', placeholder: 'username',
      chips: USERNAME.test(suggestion) ? [{ label: `Use “${suggestion}”`, primary: true, onPick: () => { d.current.username = suggestion; void askPassword(); } }] : [],
      onText: (t) => {
        const u = t.toLowerCase();
        if (!USERNAME.test(u)) return void askUsername('Usernames are 3 to 50 letters, digits, dots, dashes or underscores, with no spaces.');
        d.current.username = u; void askPassword();
      },
    });
  }
  async function askPassword(problem?: string) {
    await ask([...(problem ? [<Err>{problem}</Err>] : []), <>Last one for your account: choose a password with at least 10 characters.</>], {
      input: 'password', placeholder: 'Password', onText: (t) => {
        if (t.length < 10) return void askPassword('That password is too short. Use at least 10 characters.');
        if (t.length > 128) return void askPassword('That password is too long.');
        d.current.password = t; void askTerms();
      },
    });
  }
  async function askTerms() {
    await ask([<>Before I create it: please read the <Link to="/terms" target="_blank">Terms of Service</Link>, the <Link to="/privacy" target="_blank">Privacy Policy</Link> and the <Link to="/dpa" target="_blank">Data Processing Addendum</Link>. You accept them for your company.</>], {
      chips: [{ label: 'I agree, create my workspace', primary: true, onPick: () => void createWorkspace() }, { label: 'Change my details', onPick: () => void askCompany() }],
    });
  }
  async function createWorkspace() {
    const x = d.current;
    await say(<>Creating a private workspace for <strong>{x.company}</strong>…</>);
    setTyping(true);
    try {
      await api('/signup', { json: { companyName: x.company, companyCode: x.code, adminName: x.adminName, adminUsername: x.username, adminEmail: x.email, password: x.password, acceptTerms: true } });
      const r = await api<{ token: string }>('/auth/login', { json: { company: x.code, username: x.username, password: x.password } });
      try { localStorage.setItem('cipher.company', x.code); } catch { /* ignore */ }
      x.password = '';
      await signIn(r.token);
      setTyping(false);
    } catch (e) {
      setTyping(false);
      const m = errMsg(e);
      if (e instanceof ApiError && e.status === 409 || /company code/i.test(m)) return void askCode(m);
      if (/password/i.test(m)) return void askPassword(m);
      if (/username/i.test(m)) return void askUsername(m);
      if (/email/i.test(m)) return void askEmail(m);
      if (/name/i.test(m)) return void askCompany(false, m);
      const serverSide = e instanceof ApiError && e.status >= 500;
      return void ask(<Err>{serverSide ? "I couldn't create your workspace because of a problem on our server. Nothing was saved. Please try again in a few minutes, or call us on +91 86869 03927." : m}</Err>, {
        chips: [{ label: 'Try again', primary: true, onPick: () => void createWorkspace() }, { label: 'Change my details', onPick: () => void askCompany() }],
      });
    }
    await say(
      <span className="ob-ok"><IoCheckmarkCircle /> Your workspace is ready, with its own private database.</span>,
      <>Your team will sign in with company code <code className="ob-code">{x.code}</code>. I've also emailed {x.email} a link to verify your address.</>,
    );
    void askLogo();
  }

  // ---------- 2. company ----------
  async function askLogo(problem?: string) {
    setStage('company');
    await ask([...(problem ? [<Err>{problem}</Err>] : []), <>Let's make it yours. 📎 Attach your company logo (PNG, JPEG or WebP, up to 2 MB). It appears on every screen and on your team's sign-in page.</>], {
      accept: 'image/png,image/jpeg,image/webp',
      chips: [{ label: 'Skip for now', quiet: true, onPick: () => void askGst() }],
      onFiles: async ([f]) => {
        setTyping(true);
        try {
          const form = new FormData(); form.append('logo', f);
          await api('/settings/logo', { form });
          await reload().catch(() => {});
          setTyping(false);
          await say(<>Looks great. You can change colours any time in Company settings.</>);
          void askGst();
        } catch (e) { setTyping(false); void askLogo(errMsg(e)); }
      },
    });
  }
  async function askGst() {
    await ask(<>Do you have a GST number? It's printed on your invoices.</>, {
      input: 'text', placeholder: 'GSTIN',
      chips: [{ label: 'Skip', quiet: true, onPick: () => void askTeamSize() }],
      onText: async (t) => {
        try { await api('/settings', { method: 'PUT', json: { gst_number: t.toUpperCase().slice(0, 20) } }); } catch (e) { await say(<Err>{errMsg(e)}</Err>); }
        void askTeamSize();
      },
    });
  }
  async function askTeamSize() {
    const pick = (n: number) => async () => {
      d.current.teamSize = n;
      let seats = 0;
      try { seats = (await progress()).seats; } catch { /* ignore */ }
      if (seats && n > seats) await say(<>Your free trial covers up to <strong>{seats}</strong> people, including you. Add your key people now; everyone else can be added once you choose a plan in Billing.</>);
      else if (seats) await say(<>Perfect. Your free trial covers up to {seats} people, so your whole team fits.</>);
      void askAddons(() => askProducts());
    };
    await ask(<>Roughly how many people will use DOSE, including managers and you?</>, {
      input: 'text', placeholder: 'e.g. 12',
      chips: [{ label: 'Up to 10', onPick: pick(10) }, { label: '11 to 25', onPick: pick(25) }, { label: '26 to 50', onPick: pick(50) }, { label: 'More than 50', onPick: pick(51) }],
      onText: (t) => { const n = parseInt(t.replace(/[^0-9]/g, ''), 10); if (!n) return void askTeamSize(); void pick(n)(); },
    });
  }
  async function askAddons(next: () => void) {
    let p: Progress | null = null;
    try { p = await progress(); } catch { /* ignore */ }
    const tiers = p?.pricing.tiers ?? [];
    const gst = p?.pricing.priceIncludesGst ? 'GST included' : '+ GST';
    const save = () => {
      d.current.addons = [];
      try { if (d.current.code) localStorage.setItem(`dose.onboard.addons.${d.current.code}`, '[]'); } catch { /* ignore */ }
      next();
    };
    await ask([
      <>Your free trial includes <strong>everything</strong>, add-ons too, so you can try it all. After the trial you pick a plan, priced per user per month.</>,
      <div className="ob-card">
        {tiers.map((t) => <p key={t.code}><strong>{t.name}</strong> · {rupees(t.userListPaise)} per user / month {gst} · (t.maxUsers ? `${t.minUsers} to ${t.maxUsers} users` : `${t.minUsers}+ users`)<br /><span className="muted">{t.features.join(' · ')}{t.planned?.length ? ` · coming soon: ${t.planned.join(', ')}` : ''}</span></p>)}
        <p className="muted">Add-ons on Starter and Growth: {(p?.pricing.addons ?? []).map((a) => `${a.name} ${rupees(a.userListPaise)}`).join(', ')} per user / month (included in Enterprise). Annual billing saves {p?.pricing.annualDiscountPercent ?? 15}%.</p>
      </div>,
    ], { chips: [{ label: 'Sounds good', primary: true, onPick: save }] });
  }

  // ---------- shared: preview then save a list ----------
  async function importList(path: string, noun: string, file: File, cols: [string, string][], retry: () => void, after: (r: ImportResult) => Promise<void> | void) {
    setTyping(true);
    let r: ImportResult & { sample?: Record<string, unknown>[] };
    try {
      r = await api(`/${path}/import?mode=preview`, { form: formWith(file) });
    } catch (e) {
      setTyping(false);
      await say(<Err>{errMsg(e)}</Err>);
      return retry();
    }
    setTyping(false);
    if (!r.validRows) {
      await say(<><Err>None of those rows could be read.</Err><Problems r={r} /></>);
      return retry();
    }
    await ask(<Preview r={r} noun={noun} cols={cols} />, {
      chips: [
        { label: `Save ${r.validRows} ${plural(noun, r.validRows)}`, primary: true, onPick: async () => {
          setTyping(true);
          try {
            const c = await api<ImportResult>(`/${path}/import?mode=commit`, { form: formWith(file) });
            setTyping(false);
            await say(<span className="ob-ok"><IoCheckmarkCircle /> Saved: {c.inserted} added{c.updated ? `, ${c.updated} updated` : ''}.{r.errorRows ? ` ${r.errorRows} row${r.errorRows === 1 ? ' was' : 's were'} skipped.` : ''}</span>);
            await after(c);
          } catch (e) { setTyping(false); await say(<Err>{errMsg(e)}</Err>); retry(); }
        } },
        { label: 'Start again', quiet: true, onPick: () => retry() },
      ],
    });
  }

  // ---------- 3. products ----------
  async function askProducts(again = false) {
    setStage('products');
    await ask(again ? <>Attach another file or type more products, one per line.</> : [
      <>Now your products. 📎 Attach your product list (.csv or .xlsx), or type them here, one per line:</>,
      <div className="ob-card ob-example"><span className="muted">name, pack, MRP</span><code>Folicare 5mg, 10x10, 120<br />Dolo 650, 15 tabs, 32</code>
        <button className="linklike" onClick={() => downloadWithAuth('/products/import/template', 'products-template.csv').catch(() => {})}><IoDownloadOutline /> Spreadsheet template</button></div>,
    ], {
      input: 'list', placeholder: 'Type or paste products, one per line', accept: '.csv,.xlsx',
      onFiles: ([f]) => void importList('products', 'product', f, [['code', 'Code'], ['name', 'Name'], ['packaging', 'Pack'], ['mrp', 'MRP']], () => askProducts(true), productsSaved),
      onText: async (t) => {
        const lines = splitLines(t);
        let existing: Product[] = [];
        try { existing = await api<Product[]>('/products'); } catch { /* ignore */ }
        const codes = new Set(existing.map((p) => p.code));
        const rows = lines.map((c) => {
          const [name, pack = '', mrpRaw = ''] = c;
          const base = codeFrom(name); let code = base; let n = 2;
          while (codes.has(code)) code = `${base.slice(0, 17)}-${n++}`;
          codes.add(code);
          return [code, name, pack, mrpRaw.replace(/[^0-9.]/g, '')];
        });
        void importList('products', 'product', toCsvFile('typed-products.csv', [['code', 'name', 'packaging', 'mrp'], ...rows]),
          [['code', 'Code'], ['name', 'Name'], ['packaging', 'Pack'], ['mrp', 'MRP']], () => askProducts(true), productsSaved);
      },
    });
  }
  async function productsSaved() {
    await ask(<>Anything else to add, or shall we move on to detailing slides?</>, {
      chips: [{ label: 'Next: detailing slides', primary: true, onPick: () => void askSlides() }, { label: 'Add more products', onPick: () => void askProducts(true) }],
    });
  }

  // ---------- 4. detailing slides ----------
  async function askSlides() {
    setStage('slides');
    let products: Product[] = []; let p: Progress;
    try { [products, p] = await Promise.all([api<Product[]>('/products'), progress()]); } catch (e) { await say(<Err>{errMsg(e)}</Err>); return; }
    if (!products.length) { await say(<>You need at least one product before adding slides.</>); return askProducts(); }
    const without = new Set(p.steps.detailing.productsWithout);
    const queue = products.filter((x) => without.has(x.name));
    if (!queue.length) { await say(<>Every product already has detailing slides. 👍</>); return askTeam(); }
    await say(<>Next, the detailing slides reps show doctors during a call. I'll go product by product. Tip: in PowerPoint use File → Export → PNG, then select all of a product's slides at once.</>);
    await slideFor(queue, 0, p.steps.detailing.productsWithSlides);
  }
  async function slideFor(queue: Product[], i: number, withSlides: number, problem?: string) {
    if (i >= queue.length) return void askTeam();
    const prod = queue[i];
    const later = () => {
      if (withSlides > 0) return void askTeam();
      void ask(<>At least one product needs slides before the trial can start, because reps detail from them. Let's do <strong>{prod.name}</strong> now.</>, { chips: [{ label: 'OK', primary: true, onPick: () => void slideFor(queue, i, withSlides) }] });
    };
    await ask([...(problem ? [<Err>{problem}</Err>] : []), <>📎 Attach the slides for <strong>{prod.name}</strong>, in the order reps should show them. <span className="muted">({i + 1} of {queue.length})</span></>], {
      accept: 'image/png,image/jpeg,image/webp', multiple: true,
      chips: [{ label: 'Skip this product', quiet: true, onPick: () => void slideFor(queue, i + 1, withSlides) }, { label: 'Do the rest later', quiet: true, onPick: later }],
      onFiles: async (files) => {
        setTyping(true);
        try {
          const form = new FormData(); files.forEach((f) => form.append('images', f));
          const r = await api<{ saved: unknown[]; rejected: { name: string }[] }>(`/products/${prod.id}/detailing`, { form });
          setTyping(false);
          await say(<span className="ob-ok"><IoCheckmarkCircle /> Added {r.saved.length} slide{r.saved.length === 1 ? '' : 's'} to {prod.name}.{r.rejected.length ? ` ${r.rejected.length} skipped: use PNG, JPEG or WebP up to 5 MB.` : ''}</span>);
          void slideFor(queue, i + 1, withSlides + (r.saved.length ? 1 : 0));
        } catch (e) { setTyping(false); void slideFor(queue, i, withSlides, errMsg(e)); }
      },
    });
  }

  // ---------- 5. team ----------
  async function askTeam(again = false) {
    setStage('team');
    await ask(again ? <>Attach another file or type more people, one per line.</> : [
      <>Now your team. 📎 Attach your team list, or type one person per line: <strong>name, role, manager</strong>. Roles can be rep, area manager or regional manager. Add managers first.</>,
      <div className="ob-card ob-example"><code>Meera Nair, area manager<br />Ravi Kumar, rep, Meera Nair<br />Sanjay Patil, rep, Meera Nair</code>
        <button className="linklike" onClick={() => downloadWithAuth('/users/import/template', 'team-template.csv').catch(() => {})}><IoDownloadOutline /> Spreadsheet template</button></div>,
    ], {
      input: 'list', placeholder: 'Type or paste your team, one per line', accept: '.csv,.xlsx',
      onFiles: ([f]) => void importList('users', 'person', f, [['full_name', 'Name'], ['username', 'Username'], ['role', 'Role'], ['manager', 'Manager']], () => askTeam(true), teamSaved),
      onText: async (t) => {
        let people: Person[] = [];
        try { people = await api<Person[]>('/users'); } catch { /* ignore */ }
        const taken = new Set(people.map((u) => u.username));
        const known = people.filter((u) => u.status === 'active').map((u) => ({ name: u.full_name, username: u.username }));
        const lines = splitLines(t);
        const bad: string[] = [];
        const rows = lines.map((c) => {
          const [name, roleRaw = '', manager = ''] = c;
          const role = roleOf(roleRaw);
          if (!role) bad.push(`“${roleRaw}” for ${name}`);
          const u = usernameFor(name, taken);
          known.push({ name, username: u });
          return { name, role: role ?? 'L1', manager, u };
        });
        if (bad.length) await say(<span className="muted">I didn't recognise the role {bad.join(', ')}, so I've treated {bad.length === 1 ? 'it' : 'them'} as reps. Say “area manager” or “regional manager” for managers.</span>);
        const csv = [['username', 'full_name', 'role', 'manager'], ...rows.map((r) => [r.u, r.name, r.role, r.manager ? (findPerson(r.manager, known)?.username ?? r.manager.toLowerCase()) : ''])];
        void importList('users', 'person', toCsvFile('typed-team.csv', csv), [['full_name', 'Name'], ['username', 'Username'], ['role', 'Role'], ['manager', 'Manager']], () => askTeam(true), teamSaved);
      },
    });
  }
  async function teamSaved(r: ImportResult) {
    const pw = r.extra?.generatedPasswords ?? [];
    if (pw.length) {
      const csv = 'username,temporary_password\n' + pw.map((g) => `${g.username},${g.password}`).join('\n') + '\n';
      await say(<div className="ob-card">
        <p><strong>Temporary passwords</strong> <span className="muted">· shown only once. Share each privately; people can change theirs later.</span></p>
        <table className="ob-table"><tbody>{pw.map((g) => <tr key={g.username}><td>{g.username}</td><td><code>{g.password}</code></td></tr>)}</tbody></table>
        <button className="btn" onClick={() => downloadText('temporary-passwords.csv', csv)}><IoDownloadOutline /> Download as .csv</button>
      </div>);
    }
    await ask(<>Everyone signs in with company code <code className="ob-code">{d.current.code || ''}</code>, their username and password. Add more people, or move on to doctor lists?</>, {
      chips: [{ label: 'Next: doctor lists', primary: true, onPick: () => void askDoctors() }, { label: 'Add more people', onPick: () => void askTeam(true) }],
    });
  }

  // ---------- 6. doctors ----------
  async function askDoctors(again = false) {
    setStage('doctors');
    let people: Person[] = [];
    try { people = await api<Person[]>('/users'); } catch { /* ignore */ }
    const field = people.filter((u) => u.status === 'active' && u.role !== 'admin');
    if (!field.length) { await say(<>Doctors are assigned to people in your team, so let's add your team first.</>); return askTeam(); }
    const reps = field.filter((u) => u.role === 'L1');
    const only = (reps.length === 1 ? reps[0] : field.length === 1 ? field[0] : null);
    await ask(again ? <>Attach another file or type more doctors, one per line.</> : [
      <>Last list: doctors. 📎 Attach your doctor list, or type one per line: <strong>doctor, speciality, area, rep</strong>.{only ? <> If you leave out the rep, I'll give the doctor to {only.full_name}.</> : null}</>,
      <div className="ob-card ob-example"><code>Dr Anil Rao, Cardiologist, Indiranagar, {(reps[0] ?? field[0]).full_name}<br />Dr Priya Shah, Gynaecologist, Jayanagar, {(reps[1] ?? reps[0] ?? field[0]).full_name}</code>
        <button className="linklike" onClick={() => downloadWithAuth('/doctors/import/template', 'doctors-template.csv').catch(() => {})}><IoDownloadOutline /> Spreadsheet template</button></div>,
    ], {
      input: 'list', placeholder: 'Type or paste doctors, one per line', accept: '.csv,.xlsx',
      onFiles: ([f]) => void importList('doctors', 'doctor', f, [['name', 'Doctor'], ['speciality', 'Speciality'], ['area', 'Area']], () => askDoctors(true), doctorsSaved),
      onText: (t) => {
        const list = field.map((u) => ({ name: u.full_name, username: u.username }));
        const find = (s: string) => (norm(s) ? (findPerson(s, list)?.username ?? s.toLowerCase()) : (only?.username ?? ''));
        const rows = splitLines(t).map(([name, spec = '', area = '', rep = '']) => [name, spec, area, find(rep)]);
        void importList('doctors', 'doctor', toCsvFile('typed-doctors.csv', [['name', 'speciality', 'area', 'assigned_to'], ...rows]),
          [['name', 'Doctor'], ['speciality', 'Speciality'], ['area', 'Area']], () => askDoctors(true), doctorsSaved);
      },
    });
  }
  async function doctorsSaved() {
    let p: Progress | null = null;
    try { p = await progress(); } catch { /* ignore */ }
    const without = p?.steps.doctors.repsWithout ?? [];
    await ask(without.length ? <>These reps don't have any doctors yet: <strong>{without.join(', ')}</strong>. You can add theirs now or later.</> : <>Every rep has doctors. Add more, or finish setup?</>, {
      chips: [{ label: 'Finish setup', primary: true, onPick: () => void finish() }, { label: 'Add more doctors', onPick: () => void askDoctors(true) }],
    });
  }

  // ---------- 7. start the trial ----------
  async function finish() {
    setStage('start');
    if (d.current.addons === null) return void askAddons(() => void finish());
    let p: Progress;
    try { p = await progress(); } catch (e) { await say(<Err>{errMsg(e)}</Err>); return; }
    if (!p.ready) {
      const jumps: Chip[] = [];
      if (!p.steps.products.done) jumps.push({ label: 'Add products', primary: true, onPick: () => void askProducts() });
      if (!p.steps.detailing.done) jumps.push({ label: 'Add slides', primary: !jumps.length, onPick: () => void askSlides() });
      if (!p.steps.team.done) jumps.push({ label: 'Add team', primary: !jumps.length, onPick: () => void askTeam() });
      if (!p.steps.doctors.done) jumps.push({ label: 'Add doctors', primary: !jumps.length, onPick: () => void askDoctors() });
      return void ask(<>Almost there. A few things are still needed before the trial can start.</>, { chips: jumps });
    }
    const s = p.steps;
    await ask([
      <div className="ob-card ob-summary">
        <p><strong>Here's your setup</strong></p>
        <ul>
          <li><IoCheckmarkCircle /> {s.products.count} product{s.products.count === 1 ? '' : 's'}, {s.detailing.slides} detailing slide{s.detailing.slides === 1 ? '' : 's'}</li>
          <li><IoCheckmarkCircle /> {s.team.count} team member{s.team.count === 1 ? '' : 's'} ({s.team.reps} rep{s.team.reps === 1 ? '' : 's'})</li>
          <li><IoCheckmarkCircle /> {s.doctors.count} doctor{s.doctors.count === 1 ? '' : 's'}, {s.doctors.assigned} assigned</li>
          <li><IoCheckmarkCircle /> Free trial with every feature, for up to {p.pricing.trialSeats} users</li>
        </ul>
        <p className="ob-price">After the trial: from <strong>{rupees(Math.min(...p.pricing.tiers.map((t) => t.userListPaise)))}</strong> per user per month{p.pricing.priceIncludesGst ? ', GST included' : ' + GST'}.</p>
      </div>,
      <>Nothing to pay for {p.trialDays} days, and no card needed. Ready to start?</>,
    ], {
      chips: [
        { label: `Start my ${p.trialDays}-day free trial`, primary: true, onPick: () => void startTrial() },
        { label: 'See plans again', quiet: true, onPick: () => { d.current.addons = null; void finish(); } },
      ],
    });
  }
  async function startTrial() {
    setTyping(true);
    try {
      const r = await api<{ trialEndsAt: number; trialDays: number }>('/onboarding/complete', { json: {} });
      setTyping(false);
      try { localStorage.removeItem(`dose.onboard.addons.${d.current.code}`); } catch { /* ignore */ }
      await say(<span className="ob-ok">🎉 Your {r.trialDays}-day free trial has started. It runs until {new Date(r.trialEndsAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}.</span>,
        <>Your team can sign in right now. Choose Starter or Growth in Billing whenever you're ready.</>);
      setPrompt({ chips: [{ label: 'Open DOSE', primary: true, onPick: async () => { await reload().catch(() => {}); nav('/', { replace: true }); } }] });
    } catch (e) {
      setTyping(false);
      await ask(<Err>{errMsg(e)}</Err>, { chips: [{ label: 'Try again', primary: true, onPick: () => void finish() }] });
    }
  }

  // ---------- render ----------
  const at = MILESTONES.findIndex((m) => m.id === stage);
  const name = me ? brand.name : d.current.company || 'DOSE';
  return (
    <div className="ob">
      <header className="ob-head">
        <div className="ob-org">{!me && name === 'DOSE' ? <DoseLogo className="ob-dose" /> : <div className="mark"><CompanyMark name={name} logoUrl={me ? brand.logoUrl : null} /></div>}
          <div><strong>{name}</strong><small>{me ? <PoweredBy /> : 'Create your DOSE workspace'}</small></div></div>
        <ol className="ob-steps" aria-label="Setup progress">
          {MILESTONES.map((m, i) => <li key={m.id} className={i < at ? 'done' : i === at ? 'on' : ''}>{m.label}</li>)}
        </ol>
        {me ? <button className="btn quiet" onClick={() => { tokenStore.clear(); window.location.assign('/login'); }}><IoLogOutOutline /> <span className="hide-sm">Sign out</span></button>
          : <Link className="btn quiet" to="/login">Sign in</Link>}
      </header>
      <main className="ob-scroll">
        <div className="ob-thread" aria-live="polite">
          {msgs.map((m) => <div key={m.id} className={`ob-msg ${m.from}`}>{m.from === 'bot' && <span className="ob-av dose" aria-hidden><DoseLogo variant="mark" title={null} /></span>}<div className="ob-bubble">{m.body}</div></div>)}
          {typing && <div className="ob-msg bot"><span className="ob-av dose" aria-hidden><DoseLogo variant="mark" title={null} /></span><div className="ob-bubble ob-typing" aria-label="DOSE is typing"><i /><i /><i /></div></div>}
          <div ref={endRef} />
        </div>
      </main>
      <footer className="ob-composer">
        {prompt?.chips?.length ? (
          <div className="ob-chips">{prompt.chips.map((c) => <button key={c.label} className={`ob-chip${c.primary ? ' primary' : ''}${c.quiet ? ' quiet' : ''}`} onClick={() => pickChip(c)}>{c.label}</button>)}</div>
        ) : null}
        {(prompt?.input || prompt?.onFiles) && (
          <form className="ob-bar" onSubmit={(e) => { e.preventDefault(); sendText(); }}>
            {prompt.onFiles && <>
              <button type="button" className="ob-attach" onClick={() => fileRef.current?.click()} aria-label="Attach a file" title="Attach a file"><IoAttach /></button>
              <input ref={fileRef} type="file" hidden accept={prompt.accept} multiple={prompt.multiple} onChange={(e) => { sendFiles(e.target.files); e.target.value = ''; }} />
            </>}
            {prompt.input === 'list' ? (
              <textarea ref={inputRef} className="ob-input" rows={Math.min(6, Math.max(1, text.split('\n').length))} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKey} placeholder={prompt.placeholder} />
            ) : prompt.input ? (
              <input ref={inputRef} className="ob-input" type={prompt.input === 'password' ? 'password' : prompt.input === 'email' ? 'email' : 'text'} value={text} onChange={(e) => setText(e.target.value)} placeholder={prompt.placeholder}
                autoComplete={prompt.input === 'password' ? 'new-password' : prompt.input === 'email' ? 'email' : 'off'} autoCapitalize={prompt.input === 'text' ? 'sentences' : 'none'} />
            ) : <span className="ob-input ob-input-hint muted">Attach {prompt.multiple ? 'files' : 'a file'} with 📎, or pick an option above</span>}
            {prompt.input && <button className="ob-send" disabled={!text.trim()} aria-label="Send"><IoSend /></button>}
          </form>
        )}
        {prompt?.input === 'list' && <p className="ob-hint muted">Enter to send · Shift+Enter for a new line · you can paste straight from Excel</p>}
        {me && <p className="ob-hint muted">Prefer forms? <Link to="/setup/classic">Use the step-by-step setup</Link></p>}
      </footer>
    </div>
  );
}

const plural = (noun: string, n: number) => (n === 1 ? noun : noun === 'person' ? 'people' : `${noun}s`);
const formWith = (file: File) => { const f = new FormData(); f.append('file', file); return f; };
const Err = ({ children }: { children: ReactNode }) => <span className="ob-err"><IoWarningOutline /> {children}</span>;

function Problems({ r }: { r: ImportResult }) {
  if (!r.errors.length) return null;
  return <ul className="ob-problems">{r.errors.slice(0, 6).map((e) => <li key={e.row + e.message}>Row {e.row}: {e.message}</li>)}{r.errors.length > 6 && <li>…and {r.errorRows - 6} more</li>}</ul>;
}
function Preview({ r, noun, cols }: { r: ImportResult & { sample?: Record<string, unknown>[] }; noun: string; cols: [string, string][] }) {
  const sample = r.sample ?? [];
  return (
    <div className="ob-card">
      <p><strong>{r.validRows} {plural(noun, r.validRows)} ready to save</strong>{r.errorRows ? <span className="ob-warn"> · {r.errorRows} need fixing</span> : null}</p>
      {sample.length > 0 && (
        <div className="ob-tablewrap"><table className="ob-table">
          <thead><tr>{cols.map(([, h]) => <th key={h}>{h}</th>)}</tr></thead>
          <tbody>{sample.map((s, i) => <tr key={i}>{cols.map(([k]) => <td key={k}>{s[k] == null || s[k] === '' ? <span className="muted">–</span> : k === 'role' ? (ROLE_LABEL[String(s[k])] ?? String(s[k])) : String(s[k])}</td>)}</tr>)}</tbody>
        </table></div>
      )}
      {r.validRows > sample.length && <p className="muted">…and {r.validRows - sample.length} more</p>}
      <Problems r={r} />
      {r.errorRows > 0 && <p className="muted">Rows that need fixing are skipped. You can send them again after saving.</p>}
    </div>
  );
}
