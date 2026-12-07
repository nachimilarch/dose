import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';

type Summary = {
  users: number; products: number; productsWithDetailing: number; doctors: number; hasLogo: boolean;
  subscription: { status: string; plan: string; seats: number; trialDaysLeft: number | null } | null;
};

export function Dashboard() {
  const { me, brand } = useAuth();
  const [s, setS] = useState<Summary | null>(null);
  useEffect(() => { api<Summary>('/summary').then(setS).catch(() => {}); }, []);
  const isAdmin = me?.user.role === 'admin';

  const steps = s ? [
    { done: s.hasLogo, title: 'Add your logo and colours', detail: s.hasLogo ? 'Your team sees your brand across the app.' : 'Shown on your sign-in page and in the sidebar.', to: '/settings', cta: s.hasLogo ? 'Edit' : 'Add logo' },
    { done: s.products > 0, title: 'Add your products', detail: s.products ? `${s.products} product${s.products === 1 ? '' : 's'} in your list.` : 'Upload a spreadsheet or add them one by one.', to: '/products', cta: s.products ? 'View' : 'Add products' },
    { done: s.products > 0 && s.productsWithDetailing >= s.products, title: 'Upload detailing images', detail: s.products ? `${s.productsWithDetailing} of ${s.products} products have images.` : 'Add products first, then attach their detailing slides.', to: '/products', cta: 'Open products' },
    { done: s.users > 1, title: 'Invite your team', detail: s.subscription ? `${s.users} of ${s.subscription.seats} seats used.` : `${s.users} active user${s.users === 1 ? '' : 's'}.`, to: '/team', cta: 'Manage team' },
  ] : [];
  const remaining = steps.filter((x) => !x.done).length;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{remaining ? `Set up ${brand.name}` : `${brand.name} is ready`}</h1>
          <p className="muted">{s ? (remaining ? `${remaining} step${remaining === 1 ? '' : 's'} left before your field team can start.` : 'Everything is in place. Your team can sign in on their phones.') : 'Loading…'}</p>
        </div>
      </div>
      {s?.subscription?.status === 'trialing' && (
        <div className="banner">Free trial: {s.subscription.trialDaysLeft} day{s.subscription.trialDaysLeft === 1 ? '' : 's'} left. Your data stays yours if the trial ends. {isAdmin && <Link to="/billing">Choose seats and subscribe</Link>}</div>
      )}
      {steps.length > 0 && (
        <section className="panel" aria-label="Setup progress">
          <ul className="checklist">
            {steps.map((st) => (
              <li key={st.title} className={st.done ? 'done' : ''}>
                <span className="tick" aria-hidden="true">{st.done ? '✓' : ''}</span>
                <div><div className="t">{st.title}<span className="sr"> {st.done ? '(done)' : '(to do)'}</span></div><div className="d">{st.detail}</div></div>
                {(isAdmin || st.to === '/products') && <Link className={`btn${st.done ? '' : ' primary'}`} to={st.to}>{st.cta}</Link>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
