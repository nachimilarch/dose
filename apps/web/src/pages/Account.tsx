import { useState, type FormEvent } from 'react';
import { api, tokenStore } from '../api';
import { useAuth } from '../auth';
import { Field, errMsg, useToast } from '../components/ui';
import { downloadWithAuth } from '../components/ImportDialog';
import { TwoStepSection } from '../components/TwoStep';
import { MyPrivacyRequests } from '../components/MyPrivacyRequests';

const ROLE = { admin: 'Administrator', L3: 'Regional manager', L2: 'Area manager', L1: 'Field executive' } as const;

export function Account() {
  const { me, reload } = useAuth();
  const toast = useToast();
  const [f, setF] = useState({ current: '', password: '', again: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (!me) return null;
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (f.password !== f.again) { setError('The two new passwords do not match.'); return; }
    setBusy(true); setError('');
    try {
      const r = await api<{ token: string }>('/auth/change-password', { json: { current: f.current, password: f.password } });
      tokenStore.set(r.token); // keeps this device signed in; others are signed out
      setF({ current: '', password: '', again: '' });
      toast('Password changed. Other devices were signed out.');
      await reload();
    } catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  }

  return (
    <>
      <div className="page-head"><div><h1>Your account</h1><p className="muted">Your sign-in details.</p></div></div>
      <section className="panel pad">
        <dl className="facts">
          <div><dt>Name</dt><dd>{me.user.full_name}</dd></div>
          <div><dt>Username</dt><dd>{me.user.username}</dd></div>
          <div><dt>Role</dt><dd>{ROLE[me.user.role]}</dd></div>
          <div><dt>Email</dt><dd>{me.email ? <>{me.email} <span className={`tag ${me.emailVerified ? 'approved' : 'pending'}`}>{me.emailVerified ? 'Verified' : 'Not verified'}</span></> : 'None on file. Ask your administrator to add one so you can reset your password.'}</dd></div>
        </dl>
      </section>
      <section className="panel pad">
        <h2>Change password</h2>
        <form onSubmit={submit} style={{ maxWidth: 420, marginTop: 12 }}>
          <Field label="Current password"><input className="input" type="password" value={f.current} onChange={set('current')} autoComplete="current-password" required /></Field>
          <Field label="New password" hint="At least 10 characters"><input className="input" type="password" value={f.password} onChange={set('password')} minLength={10} autoComplete="new-password" required /></Field>
          <Field label="Repeat new password"><input className="input" type="password" value={f.again} onChange={set('again')} minLength={10} autoComplete="new-password" required /></Field>
          {error && <p className="error-text" role="alert">{error}</p>}
          <button className="btn primary" disabled={busy}>Change password</button>
        </form>
      </section>
      <TwoStepSection />
      <section className="panel pad">
        <h2>Your personal data</h2>
        <p className="muted" style={{ margin: '6px 0 12px' }}>Download a copy of what DOSE holds about you: your profile, attendance, location records, call reports, claims and payslips. <a href="/privacy" target="_blank" rel="noreferrer">Privacy Policy</a></p>
        <button className="btn" onClick={() => downloadWithAuth('/privacy/me/export', `my-dose-data-${me.user.username}.json`).catch((e) => toast(errMsg(e), true))}>Download my data</button>
        {!me.impersonating && <MyPrivacyRequests />}
      </section>
    </>
  );
}
