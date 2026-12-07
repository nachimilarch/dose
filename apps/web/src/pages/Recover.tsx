import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { applyBrand, DEFAULT_BRAND } from '../brand';
import { Field, errMsg } from '../components/ui';
import { Stage } from './Auth';

function Shellless({ children }: { children: React.ReactNode }) {
  useEffect(() => applyBrand(DEFAULT_BRAND), []);
  return <div className="auth"><Stage brand={DEFAULT_BRAND} /><div className="auth-form"><div className="card-form">{children}</div></div></div>;
}

export function Forgot() {
  const [company, setCompany] = useState(() => { try { return localStorage.getItem('cipher.company') || ''; } catch { return ''; } });
  const [identifier, setIdentifier] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try { await api('/auth/forgot', { json: { company, identifier } }); setSent(true); }
    catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  }
  if (sent) return (
    <Shellless>
      <h2>Check your email</h2>
      <p className="muted sub">If that account has an email address on file, a reset link is on its way. It works for one hour.</p>
      <p className="switch muted"><Link to="/login">Back to sign in</Link></p>
    </Shellless>
  );
  return (
    <Shellless>
      <form onSubmit={submit}>
        <h2>Reset your password</h2>
        <p className="muted sub">Enter your company code and your username or email. We will send a link.</p>
        <Field label="Company code"><input className="input" value={company} onChange={(e) => setCompany(e.target.value)} autoCapitalize="none" required /></Field>
        <Field label="Username or email"><input className="input" value={identifier} onChange={(e) => setIdentifier(e.target.value)} autoCapitalize="none" required /></Field>
        {error && <p className="error-text" role="alert">{error}</p>}
        <button className="btn primary" disabled={busy}>{busy ? 'Sending…' : 'Send reset link'}</button>
        <p className="switch muted"><Link to="/login">Back to sign in</Link></p>
      </form>
    </Shellless>
  );
}

export function Reset() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (password !== again) { setError('The two passwords do not match.'); return; }
    setBusy(true); setError('');
    try { await api('/auth/reset', { json: { token, password } }); setDone(true); }
    catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  }
  if (done) return (
    <Shellless>
      <h2>Password updated</h2>
      <p className="muted sub">You can sign in with your new password. Any other signed-in devices were signed out.</p>
      <Link className="btn primary" to="/login">Go to sign in</Link>
    </Shellless>
  );
  if (!token) return <Shellless><h2>Link not valid</h2><p className="muted sub">This reset link is incomplete. <Link to="/forgot">Request a new one</Link>.</p></Shellless>;
  return (
    <Shellless>
      <form onSubmit={submit}>
        <h2>Choose a new password</h2>
        <p className="muted sub">At least 10 characters.</p>
        <Field label="New password"><input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} minLength={10} autoComplete="new-password" required /></Field>
        <Field label="Repeat new password"><input className="input" type="password" value={again} onChange={(e) => setAgain(e.target.value)} minLength={10} autoComplete="new-password" required /></Field>
        {error && <p className="error-text" role="alert">{error} {error.includes('expired') && <Link to="/forgot">Request a new link</Link>}</p>}
        <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Update password'}</button>
      </form>
    </Shellless>
  );
}

export function VerifyEmail() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [state, setState] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    if (!token) { setState({ ok: false, text: 'This verification link is incomplete.' }); return; }
    api<{ message: string }>('/auth/verify-email', { json: { token } }).then((r) => setState({ ok: true, text: r.message })).catch((e) => setState({ ok: false, text: errMsg(e) }));
  }, [token]);
  return (
    <Shellless>
      <h2>{state === null ? 'Verifying…' : state.ok ? 'Email verified' : 'Could not verify'}</h2>
      {state && <p className="muted sub" role="status">{state.text}</p>}
      <Link className="btn primary" to="/">Continue to DOSE</Link>
    </Shellless>
  );
}
