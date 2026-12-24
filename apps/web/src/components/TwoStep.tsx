import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, tokenStore } from '../api';
import { useAuth } from '../auth';
import { Field, Modal, errMsg, useToast } from './ui';
import { DoseLogo } from './DoseLogo';

type State = { enabled: boolean; enabledAt: string | null; recoveryLeft: number; requiredForAdmins: boolean; admins?: { id: number; name: string; enabled: boolean }[] };
type Setup = { secret: string; otpauth: string; qr: string };

/** Turns two-step sign-in on: password, then the key for the authenticator app, then a code from it. Hands back the recovery codes. */
function TurnOn({ onDone }: { onDone: (codes: string[]) => void }) {
  const [password, setPassword] = useState('');
  const [setup, setSetup] = useState<Setup | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function start(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try {
      const r = await api<{ secret: string; otpauth: string }>('/auth/2fa/start', { json: { password } });
      const { toDataURL } = await import('qrcode'); // drawn on this device: the key is never sent to a QR service
      setSetup({ ...r, qr: await toDataURL(r.otpauth, { margin: 1, width: 200 }) });
      setPassword('');
    } catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  }
  async function confirm(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try {
      const r = await api<{ recoveryCodes: string[]; token: string }>('/auth/2fa/confirm', { json: { code: code.replace(/\s/g, '') } });
      tokenStore.set(r.token); // this device stays signed in; the others are signed out
      onDone(r.recoveryCodes);
    } catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  }
  if (!setup) return (
    <form onSubmit={start} style={{ maxWidth: 420 }}>
      <Field label="Your password" hint="So nobody else can set this up on an open screen"><input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required /></Field>
      {error && <p className="error-text" role="alert">{error}</p>}
      <button className="btn primary" disabled={busy}>Set up two-step sign-in</button>
    </form>
  );
  return (
    <form onSubmit={confirm} style={{ maxWidth: 420 }}>
      <p>1. Scan this with an authenticator app, such as Google Authenticator or Microsoft Authenticator.</p>
      <p><img src={setup.qr} width={200} height={200} alt="QR code for your authenticator app" style={{ borderRadius: 8, background: '#fff' }} /></p>
      <p className="muted small">On this phone? <a href={setup.otpauth}>Open it in your authenticator app</a>, or type this key: <code style={{ overflowWrap: 'anywhere' }}>{setup.secret}</code></p>
      <Field label="2. Enter the 6-digit code it shows"><input className="input num" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} maxLength={7} required /></Field>
      {error && <p className="error-text" role="alert">{error}</p>}
      <button className="btn primary" disabled={busy}>Turn on</button>
    </form>
  );
}

function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const toast = useToast();
  const [saved, setSaved] = useState(false);
  const text = codes.join('\n');
  function download() {
    const url = URL.createObjectURL(new Blob([`DOSE recovery codes. Each one works once.\n\n${text}\n`], { type: 'text/plain' }));
    const a = document.createElement('a'); a.href = url; a.download = 'dose-recovery-codes.txt'; a.click(); URL.revokeObjectURL(url);
  }
  return (
    <div style={{ maxWidth: 480 }}>
      <p><strong>Save these recovery codes now.</strong> If you lose your phone, one of them signs you in. Each works once, and they are not shown again.</p>
      <pre className="panel pad num" aria-label="Recovery codes" style={{ columns: 2, margin: '12px 0' }}>{text}</pre>
      <div className="actions"><button type="button" className="btn" onClick={() => navigator.clipboard?.writeText(text).then(() => toast('Copied'), () => toast('Copy did not work. Write them down or download them.', true))}>Copy</button><button type="button" className="btn" onClick={download}>Download</button></div>
      <label style={{ display: 'flex', gap: 8, margin: '14px 0' }}><input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} /> I have saved them somewhere safe</label>
      <button type="button" className="btn primary" disabled={!saved} onClick={onDone}>Done</button>
    </div>
  );
}

/** Password plus a current code, for turning it off or making new recovery codes. */
function ProveDialog({ title, text, action, path, onClose, onDone }: { title: string; text: string; action: string; path: string; onClose: () => void; onDone: (codes?: string[]) => void }) {
  const [f, setF] = useState({ password: '', code: '' });
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try { const r = await api<{ recoveryCodes?: string[] }>(path, { json: { password: f.password, code: f.code.trim() } }); onDone(r.recoveryCodes); }
    catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  }
  return (
    <Modal title={title} onClose={onClose} footer={<><button className="btn" type="button" onClick={onClose}>Cancel</button><button className="btn primary" form="prove-form" disabled={busy}>{action}</button></>}>
      <form id="prove-form" onSubmit={submit}>
        <p>{text}</p>
        <Field label="Your password"><input className="input" type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete="current-password" required /></Field>
        <Field label="Code" hint="From your authenticator app, or a recovery code"><input className="input num" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} autoComplete="one-time-code" required /></Field>
        {error && <p className="error-text" role="alert">{error}</p>}
      </form>
    </Modal>
  );
}

/** The two-step sign-in section of Your account, with the company rule for admins. */
export function TwoStepSection() {
  const { me, reload } = useAuth();
  const toast = useToast();
  const [s, setS] = useState<State | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [dialog, setDialog] = useState<'off' | 'codes' | null>(null);
  const load = useCallback(() => { api<State>('/auth/2fa').then(setS).catch((e) => toast(errMsg(e), true)); }, [toast]);
  useEffect(() => { load(); }, [load]);
  if (!s || !me || me.impersonating) return null;
  async function policy(on: boolean) {
    try { await api('/auth/2fa/policy', { method: 'PUT', json: { requireForAdmins: on } }); toast(on ? 'Every admin must now use two-step sign-in' : 'Two-step sign-in is optional for admins again'); load(); } catch (e) { toast(errMsg(e), true); }
  }
  async function reset(a: { id: number; name: string }) {
    if (!window.confirm(`Remove two-step sign-in for ${a.name}? Only do this if they lost their phone and their recovery codes, and you have checked it is really them. They are signed out everywhere.`)) return;
    try { await api(`/auth/2fa/reset/${a.id}`, { method: 'POST', json: {} }); toast(`${a.name} can now sign in with their password and set it up again`); load(); } catch (e) { toast(errMsg(e), true); }
  }
  return (
    <section className="panel pad" id="two-step">
      <h2>Two-step sign-in {s.enabled && <span className="tag approved">On</span>}</h2>
      {codes ? <RecoveryCodes codes={codes} onDone={() => { setCodes(null); load(); reload().catch(() => {}); }} /> : s.enabled ? (
        <>
          <p className="muted" style={{ margin: '6px 0 12px' }}>You need your password and a code from your authenticator app to sign in. {s.recoveryLeft} recovery code{s.recoveryLeft === 1 ? '' : 's'} left.{s.recoveryLeft < 3 && ' Make new ones soon.'}</p>
          <div className="actions"><button className="btn" onClick={() => setDialog('codes')}>New recovery codes</button><button className="btn quiet danger" onClick={() => setDialog('off')}>Turn off</button></div>
        </>
      ) : (
        <>
          <p className="muted" style={{ margin: '6px 0 12px' }}>Adds a code from your phone after your password, so a stolen password is not enough to get in.{me.user.role === 'admin' && ' As an admin you can see everyone’s data, so please turn this on.'}</p>
          <TurnOn onDone={setCodes} />
        </>
      )}
      {!codes && s.admins && (
        <div style={{ marginTop: 18 }}>
          <h3>Admins in your company</h3>
          <div className="table-wrap"><table className="grid"><thead><tr><th>Admin</th><th>Two-step sign-in</th><th /></tr></thead><tbody>{s.admins.map((a) => (
            <tr key={a.id}><td>{a.name}</td><td><span className={`tag ${a.enabled ? 'approved' : 'pending'}`}>{a.enabled ? 'On' : 'Off'}</span></td>
              <td className="r">{a.enabled && a.id !== me.user.id && <button className="btn quiet" onClick={() => reset(a)}>Lost phone: reset</button>}</td></tr>))}</tbody></table></div>
          <label style={{ display: 'flex', gap: 8, marginTop: 12 }}><input type="checkbox" checked={s.requiredForAdmins} disabled={!s.enabled} onChange={(e) => policy(e.target.checked)} /> <span>Require it for every admin{!s.enabled && <span className="muted"> (turn it on for yourself first)</span>}</span></label>
        </div>
      )}
      {dialog === 'off' && <ProveDialog title="Turn off two-step sign-in" text="After this, your password alone signs you in." action="Turn off" path="/auth/2fa/disable" onClose={() => setDialog(null)} onDone={() => { setDialog(null); toast('Two-step sign-in is off'); load(); reload().catch(() => {}); }} />}
      {dialog === 'codes' && <ProveDialog title="New recovery codes" text="Your old recovery codes stop working." action="Make new codes" path="/auth/2fa/recovery" onClose={() => setDialog(null)} onDone={(c) => { setDialog(null); setCodes(c ?? null); }} />}
    </section>
  );
}

/** Full page for an admin whose company requires two-step sign-in and who has not set it up: nothing else opens until it is on. */
export function TwoStepRequired() {
  const { me, reload, signOut } = useAuth();
  const toast = useToast();
  const [codes, setCodes] = useState<string[] | null>(null);
  return (
    <main className="main" style={{ maxWidth: 560, margin: '0 auto', padding: '32px 16px' }}>
      <DoseLogo tone="onLight" title={null} />
      <section className="panel pad" style={{ marginTop: 18 }}>
        <h1>Set up two-step sign-in</h1>
        <p className="muted" style={{ margin: '6px 0 14px' }}>{me?.company.name} requires this of every admin. It takes about a minute.</p>
        {codes ? <RecoveryCodes codes={codes} onDone={() => { reload().catch((e) => toast(errMsg(e), true)); }} /> : <TurnOn onDone={setCodes} />}
      </section>
      <p style={{ marginTop: 14 }}><button className="linklike" onClick={signOut}>Sign out</button></p>
    </main>
  );
}
