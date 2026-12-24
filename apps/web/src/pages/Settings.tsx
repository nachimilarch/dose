import { downloadWithAuth } from '../components/ImportDialog';
import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';
import { applyBrand } from '../brand';
import { useAuth } from '../auth';
import { CompanyMark, Field, errMsg, useToast } from '../components/ui';

type S = { company_name?: string; tagline?: string; primary_color?: string; accent_color?: string; address?: string; phone?: string; email?: string; website?: string; gst_number?: string; bank_details?: string; invoice_terms?: string; invoice_prefix?: string; dl_number?: string; sample_limit_mode?: string; professional_tax?: string; leave_entitlement?: string; geofence_radius_m?: string; tour_deadline_day?: string; logo_url?: string | null };

export function Settings() {
  const { brand, refreshBrand } = useAuth();
  const toast = useToast();
  const [s, setS] = useState<S | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api<S>('/settings').then(setS).catch((e) => toast(errMsg(e), true)); }, [toast]);
  if (!s) return null;
  const set = (k: keyof S) => (e: { target: { value: string } }) => {
    const next = { ...s, [k]: e.target.value };
    setS(next);
    if (k === 'primary_color' || k === 'accent_color') applyBrand({ primaryColor: next.primary_color ?? '', accentColor: next.accent_color ?? '' }); // live preview
  };

  async function save(e: FormEvent) {
    e.preventDefault(); setBusy(true);
    const { logo_url: _omit, ...body } = s!;
    try { await api('/settings', { method: 'PUT', json: body }); await refreshBrand(); toast('Settings saved'); } catch (err) { toast(errMsg(err), true); } finally { setBusy(false); }
  }
  async function uploadLogo(file: File) {
    const form = new FormData(); form.append('logo', file);
    try { const r = await api<{ logo_url: string }>('/settings/logo', { form }); setS({ ...s!, logo_url: `${r.logo_url}?v=${Date.now()}` }); await refreshBrand(); toast('Logo updated'); } catch (err) { toast(errMsg(err), true); }
  }

  return (
    <>
      <div className="page-head"><div><h1>Company settings</h1><p className="muted">How your company appears to your team and on documents.</p></div></div>
      <form onSubmit={save}>
        <section className="panel pad" style={{ display: 'grid', gap: 20 }}>
          <div style={{ display: 'flex', gap: 18, alignItems: 'center', flexWrap: 'wrap' }}>
            <div className="logo-preview"><CompanyMark name={s.company_name || brand.name} logoUrl={s.logo_url ?? null} /></div>
            <div>
              <label className="btn">Upload logo<input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadLogo(f); e.target.value = ''; }} /></label>
              <p className="muted" style={{ marginTop: 6, fontSize: 13 }}>Square works best. PNG, JPEG or WebP, up to 2 MB.</p>
            </div>
          </div>
          <div className="row">
            <Field label="Company name"><input className="input" value={s.company_name ?? ''} onChange={set('company_name')} required minLength={2} /></Field>
            <Field label="Tagline" hint="Shown on your sign-in page"><input className="input" value={s.tagline ?? ''} onChange={set('tagline')} maxLength={150} /></Field>
          </div>
          <div className="row">
            <Field label="Main colour"><div className="swatch-row"><input type="color" aria-label="Main colour" value={s.primary_color ?? '#5B52A3'} onChange={set('primary_color')} /><span className="num muted">{s.primary_color}</span></div></Field>
            <Field label="Accent colour"><div className="swatch-row"><input type="color" aria-label="Accent colour" value={s.accent_color ?? '#E81858'} onChange={set('accent_color')} /><span className="num muted">{s.accent_color}</span></div></Field>
          </div>
        </section>
        <section className="panel pad">
          <h2 style={{ marginBottom: 14 }}>Business details</h2>
          <Field label="Address"><input className="input" value={s.address ?? ''} onChange={set('address')} maxLength={300} /></Field>
          <div className="row">
            <Field label="Phone"><input className="input" value={s.phone ?? ''} onChange={set('phone')} maxLength={30} /></Field>
            <Field label="Email"><input className="input" type="email" value={s.email ?? ''} onChange={set('email')} /></Field>
            <Field label="Website"><input className="input" value={s.website ?? ''} onChange={set('website')} maxLength={190} /></Field>
            <Field label="GST number"><input className="input" value={s.gst_number ?? ''} onChange={set('gst_number')} maxLength={20} /></Field>
            <Field label="Drug licence number" hint="Printed on your invoices"><input className="input" value={s.dl_number ?? ''} onChange={set('dl_number')} maxLength={120} /></Field>
          </div>
        </section>
        <section className="panel pad">
          <h2 style={{ marginBottom: 14 }}>Doctor calls</h2>
          <div className="row">
            <Field label="Reporting radius (metres)" hint="A call can only be reported this close to the doctor's clinic pin. Cipher2.0 uses 100 m. Between 25 and 1000.">
              <input className="input" inputMode="numeric" value={s.geofence_radius_m ?? '100'} onChange={set('geofence_radius_m')} />
            </Field>
            <Field label="Tour plan deadline (day of the month before)" hint="Next month's tour plan should be submitted by this day. Later ones are marked late. 0 means no deadline.">
              <input className="input" inputMode="numeric" value={s.tour_deadline_day ?? '0'} onChange={set('tour_deadline_day')} />
            </Field>
            <Field label="Sample limit per doctor" hint="UCPMP 2024 allows 12 packs of a drug per doctor each April to March.">
              <select className="input" value={s.sample_limit_mode ?? 'warn'} onChange={set('sample_limit_mode')}><option value="warn">Warn the rep when it goes over</option><option value="block">Do not allow more than 12</option><option value="off">Do not check</option></select>
            </Field>
          </div>
        </section>
        <section className="panel pad">
          <h2 style={{ marginBottom: 14 }}>Invoices &amp; payroll</h2>
          <div className="row">
            <Field label="Invoice prefix" hint="Numbers look like PREFIX2026-27/1. Up to 4 letters, digits, / or -, because GST allows 16 characters in the whole number."><input className="input" value={s.invoice_prefix ?? ''} onChange={set('invoice_prefix')} maxLength={4} /></Field>
            <Field label="Professional tax (₹ per month)" hint="Deducted on every payslip. Leave empty for none."><input className="input" inputMode="decimal" value={s.professional_tax ?? ''} onChange={set('professional_tax')} /></Field>
            <Field label="Leave days per year" hint="Used for the leave balance. Default 18."><input className="input" inputMode="numeric" value={s.leave_entitlement ?? ''} onChange={set('leave_entitlement')} /></Field>
          </div>
          <Field label="Bank details on invoices"><input className="input" value={s.bank_details ?? ''} onChange={set('bank_details')} maxLength={300} placeholder="Bank, account number, IFSC" /></Field>
          <Field label="Terms printed on invoices"><input className="input" value={s.invoice_terms ?? ''} onChange={set('invoice_terms')} maxLength={500} placeholder="e.g. Goods once sold will not be taken back. Subject to Bengaluru jurisdiction." /></Field>
        </section>
        <div style={{ marginTop: 18 }}><button className="btn primary" disabled={busy}>Save changes</button></div>
      </form>
      <section className="panel pad" style={{ marginTop: 18 }}>
        <h2>Your data</h2>
        <p className="muted" style={{ margin: '6px 0 12px' }}>Download everything your company has stored in DOSE (all records as readable files, plus your uploads). Passwords are never included.</p>
        <button className="btn" onClick={() => downloadWithAuth('/export', `${brand.name || 'company'}-data-export.tgz`).catch((e) => toast(errMsg(e), true))}>Download all my data</button>
      </section>
    </>
  );
}
