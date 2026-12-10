import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AndroidAppButton } from '../components/AndroidApp';
import {
  IoCalendarOutline, IoImagesOutline, IoLocateOutline, IoDocumentTextOutline, IoTimeOutline, IoShieldCheckmarkOutline,
  IoClipboardOutline, IoTrendingUpOutline, IoWalletOutline, IoPeopleOutline, IoMapOutline, IoColorPaletteOutline,
  IoLockClosedOutline, IoCloudUploadOutline, IoCashOutline, IoCheckmarkCircle, IoArrowForward, IoCallOutline, IoMenu, IoClose, IoSparkles, IoConstructOutline, IoPeopleCircleOutline,
} from 'react-icons/io5';
import { applyBrand, DEFAULT_BRAND } from '../brand';
import { HeroFx } from '../components/HeroFx';
import { DoseLogo } from '../components/DoseLogo';

// Per-user plans (2026-12-10). Keep in step with apps/api/src/billing/pricing.js and the config defaults.
export const TRIAL_DAYS = 30, TRIAL_USERS = 5, ANNUAL_OFF = 15, ADDON = 99;
type Cycle = 'monthly' | 'annual';
type Tier = { id: string; name: string; price: number | null; fit: string; blurb: string; cta: string; to: string; popular?: boolean; lead?: string; items: string[]; soon?: string[]; annualOnly?: boolean };
export const TIERS: Tier[] = [
  { id: 'trial', name: 'Free trial', price: 0, fit: `${TRIAL_DAYS} days · up to ${TRIAL_USERS} users`, blurb: 'Every feature, add-ons included, so you can run real field days before you pay.', cta: 'Start free trial', to: '/signup',
    items: ['Everything in Growth', 'Billing and Payslips add-ons included', 'Starts after setup, so no days are lost', 'No card needed'] },
  { id: 'starter', name: 'Starter', price: 299, fit: 'For 1 to 15 users', blurb: 'Your reps’ daily field work, with their manager in the loop.', cta: 'Start free trial', to: '/signup',
    items: ['Doctor calls with e-detailing and geofenced call reports', 'Attendance with GPS', 'Tour and day planning', 'Expenses and leave with manager approval'] },
  { id: 'growth', name: 'Growth', price: 499, fit: 'For 10 or more users', blurb: 'For managers who run the field from data.', cta: 'Start free trial', to: '/signup', popular: true, lead: 'Everything in Starter, plus',
    items: ['RCPA', 'Campaigns', 'Targets and secondary sales', 'Reports and live map', 'Compliance grades', 'Excel and CSV imports', 'AI assistant'] },
  { id: 'enterprise', name: 'Enterprise', price: 799, fit: 'For 50 or more users', blurb: 'For large field forces that want us alongside.', cta: 'Contact us', to: '/contact', lead: 'Everything in Growth, plus', annualOnly: true,
    items: ['Billing included: GST invoices, stock, collections', 'Payslips included', 'Priority support', 'Annual contract'], soon: ['Two-factor sign-in for admins'] },
];
const inr = (n: number) => '₹' + n.toLocaleString('en-IN');

const FLOW = [
  { n: '01', icon: IoCalendarOutline, title: 'Plan the day', text: 'Reps pick today’s doctors from their list. Managers see every plan, and can add joint calls on a rep’s doctors.', img: '/marketing/phone-day.webp', alt: 'My day: planned doctors with Reported and Pending' },
  { n: '02', icon: IoImagesOutline, title: 'Detail full-screen', text: 'Your slides, shown by speciality. Tap or swipe through products in front of the doctor; DOSE records what was shown.', img: '/marketing/phone-detail.webp', alt: 'Full-screen detailing slide' },
  { n: '03', icon: IoLocateOutline, title: 'Check in at the clinic', text: 'The first visit pins the clinic. After that, a report only opens within 100 m of it, checked again on the server.', img: '/marketing/phone-check.webp', alt: 'Location check, 28 m from the clinic' },
  { n: '04', icon: IoDocumentTextOutline, title: 'Report in one tap', text: 'The call report carries the time, the distance from the clinic and the products detailed. No paper, no guesswork.', img: '/marketing/phone-home.webp', alt: 'Rep home with calls, days worked and call average' },
];

const FEATURES = [
  { icon: IoTimeOutline, title: 'Attendance with GPS', text: 'Clock in with the day’s work type, distance travelled from GPS, automatic clock-out at 11 PM.' },
  { icon: IoShieldCheckmarkOutline, title: 'Compliance, the way you count it', text: 'Calls, call average, days worked against working days, doctors met and never met, every month.' },
  { icon: IoClipboardOutline, title: 'RCPA with reminders', text: 'Chemist prescription audits per doctor and product, with a nudge when today’s RCPA is due.' },
  { icon: IoTrendingUpOutline, title: 'Targets and secondary sales', text: 'Monthly targets by product, achievement as reps update secondary sales.' },
  { icon: IoWalletOutline, title: 'Expenses and leave', text: 'Submitted from the phone, approved by the right manager, with leave balances.' },
  { icon: IoPeopleOutline, title: 'Team dashboards', text: 'Who is in today, calls against plan, sales and compliance for every rep in your team.' },
  { icon: IoMapOutline, title: 'Live map', text: 'Managers see where the team is during working hours, and the route each person took.' },
  { icon: IoColorPaletteOutline, title: 'Your brand, not ours', text: 'Your logo and colours on every screen and on your team’s sign-in page.' },
  { icon: IoCloudUploadOutline, title: 'Bring your data', text: 'Import products, team, doctor lists, chemists and targets from Excel or CSV.' },
  { icon: IoLockClosedOutline, title: 'A private database per company', text: 'Your data lives in its own database, never mixed with another company’s.' },
];

export const FAQ = [
  { q: 'When does the free trial start?', a: `After setup. Sign up, add your products, detailing slides, team and doctor lists, then start the ${TRIAL_DAYS}-day trial for up to ${TRIAL_USERS} users, with every feature. Until then your team cannot sign in, and no days are used up.` },
  { q: 'Do reps need to install anything?', a: 'No. DOSE works in the browser on any phone or computer. Location needs a secure (https) connection, which DOSE uses.' },
  { q: 'How is the price worked out?', a: `Per user per month, plus GST. Every active user counts, including your company admin. Starter is ${inr(299)} per user for 1 to 15 users: doctor calls with detailing, GPS attendance, tour planning, expenses and leave. Growth is ${inr(499)} per user for 10 or more users and adds RCPA, campaigns, targets, secondary sales, reports, compliance grades, imports and the AI assistant. Enterprise is ${inr(799)} per user for 50 or more users on an annual contract, with Billing, Payslips and priority support included. Pay yearly and save ${ANNUAL_OFF}%.` },
  { q: 'What are the add-ons?', a: `Billing (GST invoices, stock, collections) and Payslips (salary set-up and monthly payslips) are ${inr(ADDON)} per user per month each on Starter and Growth, plus GST. Both are included in Enterprise.` },
  { q: 'Is there a setup fee?', a: 'Only if you want us to set things up for you. Guided setup is a one-time ₹5,000 to ₹15,000 + GST depending on the size of your team and data. It is free on Growth and when you pay yearly. You can always set up yourself at no cost.' },
  { q: 'Can we change the 100 m rule?', a: 'Yes. The reporting radius is a company setting, from 25 m to 1 km. A wrong clinic pin can be reset by the rep or their manager, and is set again on the next visit.' },
  { q: 'Can we bring our existing doctor lists?', a: 'Yes. Upload a spreadsheet with each doctor and the username of the rep who visits them. Uploading again updates the list instead of duplicating it.' },
  { q: 'What happens if we stop paying?', a: 'Your data stays safe and readable; changes pause until you renew. You can also download a full export of your company’s data.' },
];

export function Landing() {
  const [users, setUsers] = useState(20);
  const [cycle, setCycle] = useState<Cycle>('monthly');
  const [calcPlan, setCalcPlan] = useState<'starter' | 'growth'>('growth');
  const [menu, setMenu] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [active, setActive] = useState('');
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll(); window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  useEffect(() => {
    if (!('IntersectionObserver' in window)) return;
    const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) setActive(e.target.id); }), { rootMargin: '-45% 0px -50% 0px' });
    ['top', 'how', 'managers', 'features', 'setup', 'pricing', 'faq'].forEach((id) => { const el = document.getElementById(id); if (el) io.observe(el); });
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(false); };
    const onResize = () => { if (window.innerWidth > 860) setMenu(false); };
    document.body.classList.add('mk-menu-lock');
    window.addEventListener('keydown', onKey); window.addEventListener('resize', onResize);
    return () => { document.body.classList.remove('mk-menu-lock'); window.removeEventListener('keydown', onKey); window.removeEventListener('resize', onResize); };
  }, [menu]);
  const navLink = (id: string, label: string) => (
    <a href={`#${id}`} className={active === id ? 'is-active' : undefined} aria-current={active === id ? 'true' : undefined} onClick={() => setMenu(false)}>{label}</a>
  );
  useEffect(() => { applyBrand(DEFAULT_BRAND); document.title = 'DOSE · Pharma field-force app for MR teams in India'; /* same as PUBLIC_ROUTES '/' in seo/site.ts */ }, []);
  useEffect(() => { const id = window.location.hash.slice(1); if (id) setTimeout(() => document.getElementById(id)?.scrollIntoView(), 50); }, []);
  const annual = cycle === 'annual';
  const perYear = (p: number) => Math.round(p * 12 * (100 - ANNUAL_OFF) / 100);     // annual = 15% off, to the rupee
  const perMonth = (p: number, yearly: boolean) => (yearly ? Math.round(perYear(p) / 12) : p);
  const calcPrice = calcPlan === 'growth' ? 499 : 299;
  const min = calcPlan === 'growth' ? 10 : 1;
  const billed = Math.max(users, min);
  const calcNote = calcPlan === 'starter' && users > 15 ? 'Starter is for up to 15 users. Choose Growth for a bigger team.'
    : users < min ? `${calcPlan === 'growth' ? 'Growth' : 'Starter'} is billed for at least ${min} users.` : `${users} people, including managers and your admin.`;

  return (
    <div className="mk">
      <header className={`mk-nav${scrolled ? ' is-scrolled' : ''}${menu ? ' is-open' : ''}`}>
        <div className="mk-wrap mk-nav-in">
          <a href="#top" className="mk-logo" aria-label="DOSE home" onClick={() => setMenu(false)}><DoseLogo title={null} /><small>by Milarch Tech</small></a>
          <nav id="mk-menu" className={menu ? 'open' : ''} aria-label="Site">
            <div className="mk-nav-links">
              {navLink('how', 'How it works')}
              {navLink('features', 'Features')}
              {navLink('pricing', 'Pricing')}
              {navLink('faq', 'FAQ')}
            </div>
            <div className="mk-nav-cta">
              <Link to="/login" className="mk-btn mk-btn-line mk-signin">Sign in</Link>
              <Link to="/signup" className="mk-btn mk-btn-accent">Start free trial <IoArrowForward aria-hidden /></Link>
            </div>
          </nav>
          <button className="mk-burger" onClick={() => setMenu(!menu)} aria-label={menu ? 'Close menu' : 'Open menu'} aria-expanded={menu} aria-controls="mk-menu">{menu ? <IoClose size={24} /> : <IoMenu size={24} />}</button>
        </div>
      </header>
      {menu && <div className="mk-nav-scrim" onClick={() => setMenu(false)} aria-hidden />}

      <section className="mk-hero" id="top">
        <HeroFx />
        <div className="mk-wrap mk-hero-in">
          <div className="mk-hero-copy">
            <span className="mk-eyebrow">Data-centric Operations for Sales Executives</span>
            <h1>Every doctor call, <em>planned</em>, <em>detailed</em> and <em>proven</em>.</h1>
            <p className="mk-lead">DOSE is the field-force app for pharma MR teams. Day plans, full-screen e-detailing and call reports that only open at the clinic, with attendance, RCPA, targets and team dashboards, in an app that carries your brand.</p>
            <div className="mk-cta">
              <Link to="/signup" className="mk-btn mk-btn-accent mk-btn-lg">Start your 30-day free trial <IoArrowForward /></Link>
              <a href="#how" className="mk-btn mk-btn-ghost mk-btn-lg">See how a call works</a>
              <AndroidAppButton />
            </div>
            <ul className="mk-ticks">
              <li><IoCheckmarkCircle /> Trial starts after setup</li>
              <li><IoCheckmarkCircle /> No card needed</li>
              <li><IoCheckmarkCircle /> Plans from {inr(299)} per user per month</li>
            </ul>
          </div>
          <div className="mk-hero-art" aria-hidden>
            <img className="mk-desk" src="/marketing/desk-manager.webp" alt="" width={900} height={562} />
            <img className="mk-phone" src="/marketing/phone-check.webp" alt="" width={260} height={563} />
          </div>
        </div>
      </section>

      <section className="mk-band">
        <div className="mk-wrap mk-band-in">
          <div><strong>100 m</strong><span>geofence on every call report</span></div>
          <div><strong>4 steps</strong><span>plan, detail, check in, report</span></div>
          <div><strong>1 database</strong><span>per company, never shared</span></div>
          <div><strong>30 days</strong><span>free, every feature, from the day setup is done</span></div>
        </div>
      </section>

      <section className="mk-section" id="how">
        <div className="mk-wrap">
          <div className="mk-head"><span className="mk-eyebrow">How a call works</span><h2>The doctor call, from plan to proof</h2>
            <p>The same flow pharma field teams already know, built so a manager never has to wonder whether a call really happened.</p></div>
          <ol className="mk-flow">
            {FLOW.map((f) => (
              <li key={f.n}>
                <div className="mk-flow-shot"><img src={f.img} alt={f.alt} loading="lazy" width={260} height={563} /></div>
                <div className="mk-flow-copy"><span className="mk-num">{f.n}</span><h3><f.icon aria-hidden /> {f.title}</h3><p>{f.text}</p></div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="mk-section mk-alt" id="managers">
        <div className="mk-wrap mk-split">
          <div>
            <span className="mk-eyebrow">For managers</span>
            <h2>Know your team’s day before you call them</h2>
            <p>Who clocked in, on what kind of day. Calls reported against the plan. Sales against target. Days worked against working days, and the doctors nobody has met this month.</p>
            <ul className="mk-list">
              <li><IoCheckmarkCircle /> Joint calls on a rep’s doctors, reported under your own name</li>
              <li><IoCheckmarkCircle /> Expense and leave approvals for your team only</li>
              <li><IoCheckmarkCircle /> Compliance report per rep, per month, with visit dates</li>
            </ul>
          </div>
          <img className="mk-shadow" src="/marketing/desk-compliance.webp" alt="Compliance report: calls, call average, days worked, doctors met and never met" loading="lazy" width={900} height={562} />
        </div>
      </section>

      <section className="mk-section" id="features">
        <div className="mk-wrap">
          <div className="mk-head"><span className="mk-eyebrow">Everything in reporting</span><h2>One app for the whole field day</h2></div>
          <div className="mk-grid">
            {FEATURES.map((f) => <div className="mk-card" key={f.title}><f.icon className="mk-ic" aria-hidden /><h3>{f.title}</h3><p>{f.text}</p></div>)}
          </div>
          <div className="mk-addons">
            <div className="mk-card mk-addon"><IoCashOutline className="mk-ic" aria-hidden /><div><h3>Payslips <span className="mk-pill">Add-on · included in Enterprise</span></h3><p>Salary set-up, monthly payslips from attendance with allowances, ex-station allowance and deductions, issued to each person’s app.</p></div></div>
            <div className="mk-card mk-addon"><IoDocumentTextOutline className="mk-ic" aria-hidden /><div><h3>Billing <span className="mk-pill">Add-on · included in Enterprise</span></h3><p>GST invoices, purchases, stock and batches, customer payments, outstanding and sales reports.</p></div></div>
          </div>
        </div>
      </section>

      <section className="mk-section mk-alt" id="setup">
        <div className="mk-wrap">
          <div className="mk-head"><span className="mk-eyebrow">Getting started</span><h2>Live in an afternoon</h2><p>One guided setup. Your trial clock starts only when your team is ready to work.</p></div>
          <ol className="mk-steps">
            {['Register your company', 'Add your products', 'Upload detailing slides', 'Add your team', 'Assign doctor lists', 'Start the 30-day trial'].map((s, i) => <li key={s}><span>{i + 1}</span>{s}</li>)}
          </ol>
        </div>
      </section>

      <section className="mk-section mk-pricing-sec" id="pricing">
        <div className="mk-wrap">
          <div className="mk-head mk-head-center"><span className="mk-eyebrow">Pricing</span><h2>Plans that grow with your field team</h2>
            <p>Priced per user per month, plus GST. Start free for {TRIAL_DAYS} days, then pick the plan that fits.</p></div>

          <div className="mk-pr-bar">
            <div className="mk-cycle" role="radiogroup" aria-label="Billing period">
              <button type="button" role="radio" aria-checked={!annual} className={!annual ? 'on' : ''} onClick={() => setCycle('monthly')}>Monthly</button>
              <button type="button" role="radio" aria-checked={annual} className={annual ? 'on' : ''} onClick={() => setCycle('annual')}>Annual <span className="mk-save">save {ANNUAL_OFF}%</span></button>
            </div>
          </div>

          <div className="mk-tiers">
            {TIERS.map((t) => {
              const yearly = annual && !t.annualOnly; // Enterprise is an annual contract at its list price, no annual discount
              return (
              <article key={t.id} className={`mk-tier mk-tier-${t.id}${t.popular ? ' is-pop' : ''}`}>
                {t.popular && <span className="mk-tier-flag"><IoSparkles aria-hidden /> Most popular</span>}
                <h3>{t.name}</h3>
                <p className="mk-tier-fit">{t.fit}</p>
                <div className="mk-tier-price">
                  {t.price === 0 || t.price === null ? (<><strong>{inr(0)}</strong><span>for {TRIAL_DAYS} days</span></>)
                    : (<><strong>{inr(perMonth(t.price, yearly))}</strong><span>per user / month{yearly && <> <s>{inr(t.price)}</s></>}</span></>)}
                </div>
                <p className="mk-tier-note">
                  {t.price === 0 || t.price === null ? 'No card needed'
                    : t.annualOnly ? `+ GST · annual contract, ${inr(t.price * 12)} per user` : yearly ? `+ GST · billed yearly, ${inr(perYear(t.price))} per user` : '+ GST · billed monthly'}
                </p>
                <p className="mk-tier-blurb">{t.blurb}</p>
                {t.lead && <p className="mk-tier-lead">{t.lead}</p>}
                <ul className="mk-list">{t.items.map((i) => <li key={i}><IoCheckmarkCircle aria-hidden /> {i}</li>)}
                  {t.soon?.map((i) => <li key={i} className="muted"><IoTimeOutline aria-hidden /> {i} (coming soon)</li>)}</ul>
                <Link to={t.to} className={`mk-btn mk-btn-block ${t.popular || t.id === 'trial' ? 'mk-btn-accent' : 'mk-btn-soft'}`}>{t.cta} <IoArrowForward aria-hidden /></Link>
              </article>
              );
            })}
          </div>

          <ul className="mk-pr-extras">
            <li><IoPeopleCircleOutline aria-hidden /><div><strong>Add-ons: {inr(ADDON)} per user</strong><span>Billing and Payslips, each {inr(ADDON)} per user per month on Starter and Growth. Included in Enterprise.</span></div></li>
            <li><IoSparkles aria-hidden /><div><strong>Annual = {ANNUAL_OFF}% off</strong><span>Pay for the year up front and save {ANNUAL_OFF}% on Starter and Growth. Enterprise is an annual contract.</span></div></li>
            <li><IoConstructOutline aria-hidden /><div><strong>Optional guided setup</strong><span>One-time ₹5,000 to ₹15,000 + GST. Free on Growth and on annual plans.</span></div></li>
          </ul>

          <div className="mk-calc mk-calc-wide">
            <h3>What it costs your team</h3>
            <div className="mk-calc-grid">
              <div className="mk-calc-in">
                <div className="mk-seg" role="radiogroup" aria-label="Plan">
                  <button type="button" role="radio" aria-checked={calcPlan === 'starter'} className={calcPlan === 'starter' ? 'on' : ''} onClick={() => setCalcPlan('starter')}>Starter · {inr(299)}</button>
                  <button type="button" role="radio" aria-checked={calcPlan === 'growth'} className={calcPlan === 'growth' ? 'on' : ''} onClick={() => setCalcPlan('growth')}>Growth · {inr(499)}</button>
                </div>
                <label className="mk-range"><span>Users <strong>{users > 100 ? '100+' : users}</strong></span>
                  <input type="range" min={1} max={101} value={users} onChange={(e) => setUsers(Number(e.target.value))} aria-label="Number of users" /></label>
                <p className="muted mk-calc-sub">{calcNote}</p>
              </div>
              {users > 100 ? (
                <div className="mk-calc-out">
                  <p className="mk-calc-big">Talk to us about Enterprise</p>
                  <p className="muted">For 50 or more users, Enterprise is {inr(799)} per user per month on an annual contract, with Billing, Payslips and priority support included.</p>
                  <Link to="/contact" className="mk-btn mk-btn-accent">Contact us <IoArrowForward aria-hidden /></Link>
                </div>
              ) : (
                <div className="mk-calc-out">
                  <div className="mk-total"><span>{billed} users × {inr(perMonth(calcPrice, annual))}</span><strong>{inr(billed * perMonth(calcPrice, annual))}<small> / month + GST</small></strong></div>
                  <p className="muted mk-calc-sub">
                    {annual ? <>Billed yearly: <strong>{inr(billed * perYear(calcPrice))}</strong> + GST, you save {inr(billed * (calcPrice * 12 - perYear(calcPrice)))}.</>
                      : <>Add Billing or Payslips for {inr(ADDON)} per user each.</>}
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      <section className="mk-section mk-alt" id="faq">
        <div className="mk-wrap mk-faq-wrap">
          <div className="mk-head"><span className="mk-eyebrow">Questions</span><h2>Good to know</h2></div>
          <div className="mk-faq">{FAQ.map((f) => <details key={f.q}><summary>{f.q}</summary><p>{f.a}</p></details>)}</div>
        </div>
      </section>

      <section className="mk-final">
        <div className="mk-wrap mk-final-in">
          <h2>Give your field team a better day tomorrow.</h2>
          <p>Set up today. Your 30-day free trial starts when you’re ready.</p>
          <div className="mk-cta"><Link to="/signup" className="mk-btn mk-btn-accent mk-btn-lg">Start free trial <IoArrowForward /></Link>
            <a href="tel:+918686903927" className="mk-btn mk-btn-ghost mk-btn-lg"><IoCallOutline /> +91 86869 03927</a></div>
        </div>
      </section>

      <footer className="mk-foot">
        <div className="mk-wrap mk-foot-in">
          <div className="mk-logo"><DoseLogo /><small>Data-centric Operations for Sales Executives</small></div>
          <nav aria-label="Footer"><Link to="/features">Features</Link><Link to="/pricing">Pricing</Link><Link to="/faq">FAQ</Link><Link to="/pharma-field-force-software-india">Buyer’s guide</Link><Link to="/login">Sign in</Link><Link to="/signup">Start free trial</Link><a href="tel:+918686903927">+91 86869 03927</a></nav>
          <nav aria-label="Policies" className="mk-foot-legal"><Link to="/terms">Terms</Link><Link to="/privacy">Privacy</Link><Link to="/dpa">Data processing</Link><Link to="/refund-policy">Cancellation &amp; refunds</Link><Link to="/delivery">Service delivery</Link><Link to="/contact">Contact us</Link></nav>
          <p>© {new Date().getFullYear()} Milarch Pharmacy Private Limited. DOSE is a Milarch Pharmacy Private Limited product.</p>
        </div>
      </footer>
    </div>
  );
}
