import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, ApiError } from '../api';
import { useAuth, fetchBrand } from '../auth';
import { applyBrand, DEFAULT_BRAND, type Brand } from '../brand';
import { CompanyMark, Field, errMsg } from '../components/ui';
import { DoseLogo, PoweredBy } from '../components/DoseLogo';

const slugify = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

/** Left panel: shows the company being signed in to, and re-themes the page as the code is typed. */
export function Stage({ brand, headline, sub }: { brand: Brand; headline?: string; sub?: string }) {
  const isDose = !brand.logoUrl && brand.name === 'DOSE';
  return (
    <aside className={`stage${isDose ? ' is-dose' : ''}`}>
      <div>
        {isDose ? <DoseLogo className="stage-logo" /> : <div className="mark"><CompanyMark name={brand.name} logoUrl={brand.logoUrl} /></div>}
        <h1>{headline ?? (isDose ? 'Every doctor call, planned and proven.' : brand.name)}</h1>
        <p>{sub ?? brand.tagline ?? (isDose ? 'Data-centric Operations for Sales Executives.' : 'Field force, products and detailing in one place.')}</p>
      </div>
      <span className="by">{isDose ? 'A Milarch Pharmacy Private Limited product' : <PoweredBy suffix="· a Milarch Pharmacy Private Limited product" />}</span>
    </aside>
  );
}

function useCompanyBrand(code: string) {
  const [brand, setBrand] = useState<Brand>(DEFAULT_BRAND);
  const [found, setFound] = useState<boolean | null>(null);
  useEffect(() => {
    const slug = code.trim().toLowerCase();
    if (slug.length < 3) { setBrand(DEFAULT_BRAND); applyBrand(DEFAULT_BRAND); setFound(null); return; }
    const t = setTimeout(async () => {
      try { const b = await fetchBrand(slug); setBrand(b); applyBrand(b); setFound(true); }
      catch { setBrand(DEFAULT_BRAND); applyBrand(DEFAULT_BRAND); setFound(false); }
    }, 350);
    return () => clearTimeout(t);
  }, [code]);
  return { brand, found };
}

export function Login() {
  const { signIn } = useAuth();
  const nav = useNavigate();
  const [company, setCompany] = useState(() => { try { return localStorage.getItem('cipher.company') || ''; } catch { return ''; } });
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [askCode, setAskCode] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { brand, found } = useCompanyBrand(company);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const r = await api<{ token?: string; totpRequired?: boolean }>('/auth/login', { json: { company, username, password, ...(askCode ? { code: code.trim() } : {}) } });
      if (!r.token) { setAskCode(true); return; }
      try { localStorage.setItem('cipher.company', company.trim().toLowerCase()); } catch { /* ignore */ }
      await signIn(r.token);
      nav('/');
    } catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  }

  return (
    <div className="auth">
      <Stage brand={brand} />
      <div className="auth-form">
        <form onSubmit={submit}>
          <h2>{askCode ? 'Enter your code' : 'Sign in'}</h2>
          <p className="muted sub">{askCode ? 'Open your authenticator app and type the code it shows for DOSE.' : 'Use your company code, then your own username.'}</p>
          {askCode ? (
            <Field label="Code" hint="Lost your phone? Type one of your recovery codes, or ask another admin to reset two-step sign-in.">
              <input className="input num" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" autoCapitalize="none" maxLength={20} autoFocus required />
            </Field>
          ) : <>
          <Field label="Company code" hint={found === false ? 'No company with this code. Check the spelling.' : undefined}>
            <input className="input" value={company} onChange={(e) => setCompany(e.target.value)} autoCapitalize="none" autoComplete="organization" required />
          </Field>
          <Field label="Username"><input className="input" value={username} onChange={(e) => setUsername(e.target.value)} autoCapitalize="none" autoComplete="username" required /></Field>
          <Field label="Password"><input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required /></Field>
          </>}
          {error && <p className="error-text" role="alert">{error}</p>}
          <button className="btn primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
          {askCode && <p className="switch muted"><button type="button" className="linklike" onClick={() => { setAskCode(false); setCode(''); setPassword(''); setError(''); }}>Back</button></p>}
          <p className="switch muted"><Link to="/forgot">Forgot your password?</Link></p>
          <p className="switch muted">New company? <Link to="/signup">Create your workspace</Link></p>
        </form>
      </div>
    </div>
  );
}

export function Signup() {
  const { signIn } = useAuth();
  const nav = useNavigate();
  const [f, setF] = useState({ companyName: '', companyCode: '', adminName: '', adminUsername: '', adminEmail: '', password: '' });
  const [agreed, setAgreed] = useState(false);
  const [codeTouched, setCodeTouched] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  const code = codeTouched ? f.companyCode : slugify(f.companyName);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      await api('/signup', { json: { ...f, companyCode: code, acceptTerms: agreed } });
      const r = await api<{ token: string }>('/auth/login', { json: { company: code, username: f.adminUsername, password: f.password } });
      try { localStorage.setItem('cipher.company', code); } catch { /* ignore */ }
      await signIn(r.token);
      nav('/setup');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : errMsg(err));
    } finally { setBusy(false); }
  }

  return (
    <div className="auth">
      <Stage brand={{ ...DEFAULT_BRAND, name: f.companyName.trim() || 'Your company' }} headline={f.companyName.trim() || 'Your company, set up in minutes'} sub="Next: your products, detailing slides, team and doctor lists. Your 30-day free trial starts when setup is done. No card needed." />
      <div className="auth-form">
        <form onSubmit={submit}>
          <h2>Create your workspace</h2>
          <p className="muted sub">Your data lives in its own private database.</p>
          <Field label="Company name"><input className="input" value={f.companyName} onChange={set('companyName')} required minLength={2} /></Field>
          <Field label="Company code" hint="Your team types this to sign in. Letters, digits and hyphens.">
            <input className="input" value={code} onChange={(e) => { setCodeTouched(true); setF((s) => ({ ...s, companyCode: slugify(e.target.value) })); }} required minLength={3} />
          </Field>
          <div className="row">
            <Field label="Your name"><input className="input" value={f.adminName} onChange={set('adminName')} required minLength={2} /></Field>
            <Field label="Username"><input className="input" value={f.adminUsername} onChange={set('adminUsername')} autoCapitalize="none" required minLength={3} /></Field>
          </div>
          <Field label="Email"><input className="input" type="email" value={f.adminEmail} onChange={set('adminEmail')} required /></Field>
          <Field label="Password" hint="At least 10 characters."><input className="input" type="password" value={f.password} onChange={set('password')} required minLength={10} autoComplete="new-password" /></Field>
          <label className="check-line">
            <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} required />
            <span>I agree, for my company, to the <Link to="/terms" target="_blank">Terms of Service</Link>, the <Link to="/privacy" target="_blank">Privacy Policy</Link> and the <Link to="/dpa" target="_blank">Data Processing Addendum</Link>.</span>
          </label>
          {error && <p className="error-text" role="alert">{error}</p>}
          <button className="btn primary" disabled={busy || !agreed}>{busy ? 'Creating workspace…' : 'Create workspace'}</button>
          <p className="switch muted">Already have a workspace? <Link to="/login">Sign in</Link></p>
        </form>
      </div>
    </div>
  );
}
