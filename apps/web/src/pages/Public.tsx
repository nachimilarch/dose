/* Public content pages (features, pricing, FAQ, buyer's guide). Server-prerendered for search and AI crawlers, so:
   no auth, no browser APIs during render, one <h1> per page, and only facts that are true of the built product. */
import { useEffect, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { applyBrand, DEFAULT_BRAND } from '../brand';
import { DoseLogo } from '../components/DoseLogo';
import { BIZ } from './Legal';
import { TIERS } from './Landing';
import { ADDON, ANNUAL_OFF, ENTITY, FAQ_GROUPS, GUIDE_PUBLISHED, PRICES, TRIAL_DAYS, TRIAL_USERS, routeFor } from '../seo/site';
import '../public.css';

const inr = (n: number) => '₹' + n.toLocaleString('en-IN');
const perYear = (p: number) => Math.round((p * 12 * (100 - ANNUAL_OFF)) / 100);

const NAV = [
  { to: '/features', label: 'Features' },
  { to: '/pricing', label: 'Pricing' },
  { to: '/faq', label: 'FAQ' },
  { to: '/pharma-field-force-software-india', label: 'Buyer’s guide' },
];

function PublicPage({ children, lead }: { children: ReactNode; lead?: ReactNode }) {
  const { pathname } = useLocation();
  const r = routeFor(pathname);
  useEffect(() => { applyBrand(DEFAULT_BRAND); if (r) document.title = r.title; window.scrollTo(0, 0); }, [r]);
  return (
    <div className="pb">
      <header className="pb-nav">
        <div className="pb-wrap pb-nav-in">
          <Link to="/" aria-label="DOSE home" className="pb-logo"><DoseLogo title={null} /></Link>
          <nav aria-label="Site" className="pb-links">
            {NAV.map((n) => <Link key={n.to} to={n.to} className={n.to === pathname ? 'on' : ''} aria-current={n.to === pathname ? 'page' : undefined}>{n.label}</Link>)}
          </nav>
          <div className="pb-cta"><Link to="/login" className="pb-signin">Sign in</Link><Link to="/signup" className="mk-btn mk-btn-accent">Start free trial</Link></div>
        </div>
      </header>
      <main className="pb-main">
        <div className="pb-wrap">
          <nav aria-label="Breadcrumb" className="pb-crumbs"><Link to="/">Home</Link> <span aria-hidden>›</span> <span aria-current="page">{r?.crumb}</span></nav>
          {lead}
          {children}
          <section className="pb-final">
            <h2>Try DOSE with your own team</h2>
            <p>{TRIAL_DAYS} days free for up to {TRIAL_USERS} users, every feature included, no card needed. The trial starts only after your setup is done.</p>
            <div className="pb-row"><Link to="/signup" className="mk-btn mk-btn-accent mk-btn-lg">Start free trial</Link><a href={BIZ.phoneHref} className="mk-btn pb-btn-line mk-btn-lg">Call {BIZ.phone}</a></div>
          </section>
        </div>
      </main>
      <footer className="pb-foot">
        <div className="pb-wrap">
          <p className="pb-foot-what"><strong>{ENTITY.name}</strong> ({ENTITY.expanded}) is pharma field-force automation software made by {BIZ.legalName}, Hyderabad, India.</p>
          <nav aria-label="Footer"><Link to="/">Home</Link>{NAV.map((n) => <Link key={n.to} to={n.to}>{n.label}</Link>)}<Link to="/contact">Contact us</Link><Link to="/terms">Terms</Link><Link to="/privacy">Privacy</Link><Link to="/dpa">Data processing</Link><Link to="/refund-policy">Cancellation &amp; refunds</Link><Link to="/delivery">Service delivery</Link></nav>
          <p>© {new Date().getFullYear()} {BIZ.legalName}. {BIZ.phone} · {BIZ.email}</p>
        </div>
      </footer>
    </div>
  );
}

/* ---------------- Features ---------------- */
type Feat = { h: string; plan: string; points: string[] };
const FEATURE_GROUPS: { id: string; h2: string; intro: string; img?: { src: string; alt: string; w: number; h: number }; items: Feat[] }[] = [
  { id: 'calls', h2: 'Doctor calls you can trust', intro: 'The core of DOSE is the pharma doctor call: planned, detailed, checked against the clinic location and reported in one flow.',
    img: { src: '/marketing/phone-check.webp', alt: 'DOSE location check before a call report: the rep is 28 m from the clinic', w: 260, h: 563 },
    items: [
      { h: 'Day plans and tour plans', plan: 'All plans', points: ['Reps pick the day’s doctors from their list; the plan shows Reported and Pending.', 'Monthly tour plan with manager approval.', 'Managers see every plan in their team and can add joint calls.'] },
      { h: 'E-detailing by speciality', plan: 'All plans', points: ['Upload detailing slides per product and choose which specialities see each product.', 'Slides open full-screen in the call; DOSE records the products detailed.'] },
      { h: 'Geofenced call reports', plan: 'All plans', points: ['The first visit pins the clinic; later reports open only within the company radius (100 m by default, 25 m to 1 km).', 'The distance is checked again on the server, not just on the phone.', 'A wrong pin can be reset by the rep or their manager.'] },
      { h: 'Chemist calls and offline reports', plan: 'All plans', points: ['Chemist calls alongside doctor calls.', 'Reports saved on the phone when the network drops are uploaded later, without duplicates.'] },
    ] },
  { id: 'attendance', h2: 'Attendance, tracking, expenses and leave', intro: 'One clock-in starts the field day and feeds attendance, distance travelled and payslips.',
    img: { src: '/marketing/phone-home.webp', alt: 'DOSE rep home screen with calls, days worked and call average', w: 260, h: 563 },
    items: [
      { h: 'GPS attendance', plan: 'All plans', points: ['Clock in with the day’s work type; distance travelled is worked out from GPS points.', 'Automatic clock-out at 11 PM India time for anyone still clocked in.', 'Attendance correction requests go to the manager.'] },
      { h: 'Live map and routes', plan: 'Growth and Enterprise', points: ['Managers see where their team is during working hours and the route each person took that day.'] },
      { h: 'Expenses, leave and holidays', plan: 'All plans', points: ['Expenses and leave submitted from the phone and approved by the person’s own manager.', 'Leave balances and a company holiday list.'] },
    ] },
  { id: 'managers', h2: 'For managers and sales heads', intro: 'Managers see their own team only, with the numbers pharma sales leaders already count.',
    img: { src: '/marketing/desk-compliance.webp', alt: 'DOSE compliance report: calls, call average, days worked, doctors met and never met', w: 900, h: 562 },
    items: [
      { h: 'Hierarchy', plan: 'All plans', points: ['Reps (L1), area and regional managers (L2, L3) and admins; a person can report to more than one manager.'] },
      { h: 'Compliance and reports', plan: 'Growth and Enterprise', points: ['Monthly compliance per rep: calls, call average, days worked against working days, doctors met and never met.', 'Visit, attendance, expense, RCPA and team summary reports, exportable as CSV.'] },
      { h: 'RCPA and campaigns', plan: 'Growth and Enterprise', points: ['RCPA per doctor and product against the day’s plan, with reminders and a market-share summary.', 'Campaigns with coverage per rep.'] },
      { h: 'Targets and secondary sales', plan: 'Growth and Enterprise', points: ['Monthly targets by product, set by managers or imported.', 'Achievement updates as reps enter secondary sales.'] },
      { h: 'AI assistant', plan: 'Growth and Enterprise', points: ['Ask about your own or your team’s numbers in plain language. Answers come only from data you are allowed to see, with a daily limit per person.'] },
    ] },
  { id: 'admin', h2: 'Set up and run your company', intro: 'Self-serve setup in an afternoon, with your brand and your data.',
    items: [
      { h: 'Imports from Excel or CSV', plan: 'Growth and Enterprise', points: ['Products, team, doctor lists, chemists and targets, with a preview of row errors before anything is saved.'] },
      { h: 'Your brand', plan: 'All plans', points: ['Your logo and colours on every screen and on your team’s sign-in page.'] },
      { h: 'Handover when someone leaves', plan: 'All plans', points: ['Preview, then move a leaver’s doctors, chemists, targets and reporting lines in one step, with history kept.'] },
      { h: 'Private database and data export', plan: 'All plans', points: ['Each company has its own database and database user.', 'Full company data export at any time.'] },
    ] },
  { id: 'billing', h2: 'Billing add-on: GST invoicing for stockists and distributors', intro: `₹${ADDON} per user per month on Starter and Growth, included in Enterprise.`,
    items: [
      { h: 'GST invoices', plan: 'Billing add-on', points: ['PTS, PTR and MRP; CGST and SGST or IGST worked out for intra- and inter-state supply; financial-year numbering; cancellation; credit and debit notes.', 'Printable from the browser (Save as PDF).'] },
      { h: 'Stock, purchases and collections', plan: 'Billing add-on', points: ['Batch-wise stock with expiry and stock corrections; purchases.', 'Customer payments with approval, outstanding with ageing, customer statements.', 'GST register, sales and stock reports as CSV.'] },
    ] },
  { id: 'payslips', h2: 'Payslips add-on', intro: `₹${ADDON} per user per month on Starter and Growth, included in Enterprise.`,
    items: [
      { h: 'Payslips from attendance', plan: 'Payslips add-on', points: ['Salary structures, daily and ex-station allowances, loss of pay, arrears and deductions, professional tax setting.', 'Issued payslips are frozen; each person sees theirs in the app.'] },
    ] },
];
const NOT_YET = ['E-invoice (IRN) and e-way bill generation', 'PF, ESI and TDS calculation in payslips', 'Two-factor sign-in for company admins (coming soon)', 'Import of customers and opening stock'];

export function Features() {
  return (
    <PublicPage lead={<header className="pb-hero"><h1>Pharma field-force automation features</h1>
      <p className="pb-lead">DOSE is sales force automation for pharma MR teams in India. This page lists what it does today, and which plan each feature is in.</p>
      <ul className="pb-toc">{FEATURE_GROUPS.map((g) => <li key={g.id}><a href={`#${g.id}`}>{g.h2}</a></li>)}</ul></header>}>
      {FEATURE_GROUPS.map((g) => (
        <section key={g.id} id={g.id} className={`pb-sec${g.img ? ' pb-sec-img' : ''}`}>
          <div>
            <h2>{g.h2}</h2>
            <p className="pb-intro">{g.intro}</p>
            {g.items.map((f) => (
              <div key={f.h} className="pb-feat">
                <h3>{f.h} <span className="pb-pill">{f.plan}</span></h3>
                <ul>{f.points.map((p) => <li key={p}>{p}</li>)}</ul>
              </div>
            ))}
          </div>
          {g.img && <img src={g.img.src} alt={g.img.alt} width={g.img.w} height={g.img.h} loading="lazy" className={g.img.w > 400 ? 'pb-shot-wide' : 'pb-shot'} />}
        </section>
      ))}
      <section className="pb-sec" id="not-yet">
        <h2>What DOSE does not do yet</h2>
        <p className="pb-intro">So you can plan around it:</p>
        <ul className="pb-plain">{NOT_YET.map((n) => <li key={n}>{n}</li>)}</ul>
      </section>
    </PublicPage>
  );
}

/* ---------------- Pricing ---------------- */
const PLAN_ROWS: { f: string; s: string; g: string; e: string }[] = [
  { f: 'Doctor and chemist calls, e-detailing, geofenced reports', s: '✓', g: '✓', e: '✓' },
  { f: 'GPS attendance, tour and day plans', s: '✓', g: '✓', e: '✓' },
  { f: 'Expenses and leave with approvals', s: '✓', g: '✓', e: '✓' },
  { f: 'RCPA and campaigns', s: '–', g: '✓', e: '✓' },
  { f: 'Targets and secondary sales', s: '–', g: '✓', e: '✓' },
  { f: 'Reports, compliance grades and live map', s: '–', g: '✓', e: '✓' },
  { f: 'Excel and CSV imports', s: '–', g: '✓', e: '✓' },
  { f: 'AI assistant', s: '–', g: '✓', e: '✓' },
  { f: 'Billing: GST invoices, stock, collections', s: `+${inr(ADDON)}`, g: `+${inr(ADDON)}`, e: 'Included' },
  { f: 'Payslips', s: `+${inr(ADDON)}`, g: `+${inr(ADDON)}`, e: 'Included' },
  { f: 'Priority support', s: '–', g: '–', e: '✓' },
];

export function Pricing() {
  const paid = TIERS.filter((t) => t.price);
  return (
    <PublicPage lead={<header className="pb-hero"><h1>DOSE pricing</h1>
      <p className="pb-lead">Priced per user per month, plus GST. Every active user counts, including managers and your company admin. Start with a {TRIAL_DAYS}-day free trial for up to {TRIAL_USERS} users with every feature, no card needed.</p></header>}>
      <section className="pb-sec">
        <h2>Plans</h2>
        <div className="pb-plans">
          {paid.map((t) => (
            <article key={t.id} className="pb-plan">
              <h3>{t.name}</h3>
              <p className="pb-plan-fit">{t.fit}</p>
              <p className="pb-plan-price"><strong>{inr(t.price!)}</strong> per user per month + GST</p>
              <p className="pb-plan-note">{t.annualOnly ? `Annual contract: ${inr(t.price! * 12)} per user per year + GST.` : `Or ${inr(perYear(t.price!))} per user per year when paid yearly (${ANNUAL_OFF}% off).`}</p>
              <p>{t.blurb}</p>
              {t.lead && <p className="pb-plan-lead">{t.lead}</p>}
              <ul>{t.items.map((i) => <li key={i}>{i}</li>)}{t.soon?.map((i) => <li key={i}>{i} (coming soon)</li>)}</ul>
              <Link to={t.to} className="mk-btn mk-btn-accent mk-btn-block">{t.cta}</Link>
            </article>
          ))}
        </div>
      </section>
      <section className="pb-sec">
        <h2>Compare plans</h2>
        <div className="pb-table-wrap">
          <table className="pb-table">
            <thead><tr><th scope="col">Feature</th><th scope="col">Starter {inr(PRICES.starter)}</th><th scope="col">Growth {inr(PRICES.growth)}</th><th scope="col">Enterprise {inr(PRICES.enterprise)}</th></tr></thead>
            <tbody>{PLAN_ROWS.map((r) => <tr key={r.f}><th scope="row">{r.f}</th><td>{r.s}</td><td>{r.g}</td><td>{r.e}</td></tr>)}</tbody>
          </table>
        </div>
        <p className="pb-small">Add-on prices are per user per month, plus GST.</p>
      </section>
      <section className="pb-sec">
        <h2>Worked examples</h2>
        <ul className="pb-plain">
          <li>8 reps and 2 managers on Starter: 10 × {inr(PRICES.starter)} = <strong>{inr(10 * PRICES.starter)} per month</strong> + GST.</li>
          <li>20 people on Growth: 20 × {inr(PRICES.growth)} = <strong>{inr(20 * PRICES.growth)} per month</strong> + GST, or {inr(20 * perYear(PRICES.growth))} per year + GST paid yearly.</li>
          <li>20 people on Growth with Billing: 20 × ({inr(PRICES.growth)} + {inr(ADDON)}) = <strong>{inr(20 * (PRICES.growth + ADDON))} per month</strong> + GST.</li>
          <li>60 people on Enterprise: 60 × {inr(PRICES.enterprise)} × 12 = <strong>{inr(60 * PRICES.enterprise * 12)} per year</strong> + GST, with Billing and Payslips included.</li>
        </ul>
      </section>
      <section className="pb-sec">
        <h2>Other costs</h2>
        <ul className="pb-plain">
          <li>Guided setup is optional: one-time ₹5,000 to ₹15,000 + GST depending on team size and data. It is free on Growth and on annual plans. You can always set up yourself at no cost.</li>
          <li>There is no charge during the trial, and the trial starts only after setup, so no days are lost.</li>
          <li>If you stop paying, your data stays safe and readable and changes pause until you renew. You can download a full export at any time.</li>
        </ul>
        <p>More answers on the <Link to="/faq">FAQ</Link>, or read the <Link to="/features">full feature list</Link>.</p>
      </section>
    </PublicPage>
  );
}

/* ---------------- FAQ ---------------- */
export function Faq() {
  return (
    <PublicPage lead={<header className="pb-hero"><h1>DOSE questions and answers</h1>
      <p className="pb-lead">Straight answers for pharma sales heads and admins evaluating DOSE. Can’t find yours? Call {BIZ.phone} or email {BIZ.email}.</p></header>}>
      {FAQ_GROUPS.map((g) => (
        <section key={g.title} className="pb-sec">
          <h2>{g.title}</h2>
          <div className="mk-faq pb-faq">{g.items.map((f) => <details key={f.q}><summary><h3>{f.q}</h3></summary><p>{f.a}</p></details>)}</div>
        </section>
      ))}
    </PublicPage>
  );
}

/* ---------------- Buyer's guide ---------------- */
export function Guide() {
  return (
    <PublicPage lead={<header className="pb-hero"><h1>Pharma field-force software in India: a buyer’s guide</h1>
      <p className="pb-lead">What sales force automation (SFA) software should do for an Indian pharma field force, what to ask before you buy, and how to test it with your own team.</p>
      <p className="pb-small">By {BIZ.legalName}, makers of DOSE · Published <time dateTime={GUIDE_PUBLISHED}>10 December 2026</time></p></header>}>
      <article className="pb-article">
        <section className="pb-sec">
          <h2>What pharma field-force software is</h2>
          <p>Pharma field-force software, often called pharma SFA or pharma CRM, runs the working day of medical representatives (MRs) and the managers above them. In India that day follows a familiar pattern: a tour plan for the month, a list of doctors for the day, detailing in the clinic, a daily call report (DCR), chemist visits and RCPA, and expenses at the end of the day. Managers need to know that the calls happened, how each rep is doing against plan and target, and which doctors are not being met.</p>
        </section>
        <section className="pb-sec">
          <h2>The problems it should solve</h2>
          <ul className="pb-plain">
            <li><strong>Unverified calls.</strong> A paper or spreadsheet DCR cannot show that the rep was at the clinic.</li>
            <li><strong>Attendance you cannot check.</strong> Start and end of the field day, the kind of day (field, meeting, leave) and distance travelled for allowances.</li>
            <li><strong>Late and inconsistent reporting.</strong> Compliance (calls, call average, days worked, doctors missed) counted by hand each month.</li>
            <li><strong>RCPA that arrives too late to act on.</strong> Prescription audits collected on paper and typed in later.</li>
            <li><strong>Leavers taking their territory with them.</strong> Doctor lists and history that live on one person’s phone.</li>
          </ul>
        </section>
        <section className="pb-sec">
          <h2>A checklist of what to ask for</h2>
          <ol className="pb-plain">
            <li><strong>Location-verified call reports.</strong> Ask how the clinic location is fixed, what radius is allowed, whether the check is repeated on the server and what happens with a wrong pin.</li>
            <li><strong>E-detailing in the call.</strong> Slides by product and speciality, shown full-screen, with a record of what was detailed.</li>
            <li><strong>GPS attendance.</strong> Clock-in with work type, distance travelled, what happens when someone forgets to clock out.</li>
            <li><strong>Plans and approvals.</strong> Monthly tour plans approved by managers; joint calls for managers.</li>
            <li><strong>RCPA, targets and secondary sales</strong> captured in the same app as the call.</li>
            <li><strong>Compliance reports</strong> counted the way your company counts them, exportable to Excel.</li>
            <li><strong>Works on the phones your reps already have,</strong> and keeps reports when the network drops.</li>
            <li><strong>Data separation and export.</strong> Where your data lives, who else shares the database, and whether you can take all of it with you.</li>
            <li><strong>Handover</strong> of a leaver’s doctors, chemists and targets in one step.</li>
            <li><strong>If you also distribute:</strong> GST invoicing with PTS, PTR and MRP, batches and expiry, collections and outstanding, and whether it does e-invoicing and e-way bills.</li>
            <li><strong>Pricing you can work out yourself:</strong> per user, what counts as a user, minimums, add-ons, setup fees and annual discounts.</li>
          </ol>
        </section>
        <section className="pb-sec">
          <h2>How DOSE answers that checklist</h2>
          <p>DOSE pins the clinic on the first visit and opens a call report only within the company radius (100 m by default, adjustable from 25 m to 1 km), checking the distance again on the server. Detailing slides are shown full-screen by speciality and the products detailed are recorded. Attendance has GPS clock-in with work type, distance travelled and an automatic clock-out at 11 PM. Tour plans go to managers for approval, and managers can make joint calls. RCPA, targets, secondary sales, compliance reports, live map and an AI assistant are in the Growth plan. Every company has its own database, and admins can export everything. Leaver handover moves doctors, chemists and targets in one step.</p>
          <p>For distributors, the Billing add-on makes GST invoices with PTS, PTR and MRP and handles batches, expiry, collections and outstanding. It does not generate e-invoices (IRN) or e-way bills today. See the <Link to="/features">full feature list</Link> for what is in each plan.</p>
        </section>
        <section className="pb-sec">
          <h2>How to test pharma SFA in a 30-day trial</h2>
          <ol className="pb-plain">
            <li><strong>Before the trial:</strong> load your real products, detailing slides, a few reps and their doctor lists. In DOSE the {TRIAL_DAYS}-day clock starts only when this setup is done.</li>
            <li><strong>Week 1:</strong> reps plan days and report real calls. Check that reports open at the clinic and not from home.</li>
            <li><strong>Week 2:</strong> add RCPA and expenses; managers approve from their phones.</li>
            <li><strong>Week 3:</strong> set targets, enter secondary sales, and run the compliance report.</li>
            <li><strong>Week 4:</strong> compare the month’s reports with how you count today, export the data, and work out the cost for your full team.</li>
          </ol>
        </section>
        <section className="pb-sec">
          <h2>What it costs</h2>
          <p>Pharma SFA is usually priced per user per month. DOSE is {inr(PRICES.starter)} (Starter), {inr(PRICES.growth)} (Growth) or {inr(PRICES.enterprise)} (Enterprise, annual) per user per month plus GST, with Billing and Payslips add-ons at {inr(ADDON)} per user. See <Link to="/pricing">pricing</Link> for worked examples, or the <Link to="/faq">FAQ</Link>.</p>
        </section>
      </article>
    </PublicPage>
  );
}

/** Route paths these pages answer, for main.tsx and the prerender. */
export const PUBLIC_PAGES: { path: string; element: JSX.Element }[] = [
  { path: '/features', element: <Features /> },
  { path: '/pricing', element: <Pricing /> },
  { path: '/faq', element: <Faq /> },
  { path: '/pharma-field-force-software-india', element: <Guide /> },
];
