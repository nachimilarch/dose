/**
 * One source of truth for what search engines and AI answer engines are told about DOSE:
 * entity facts, per-page titles and descriptions, structured data, sitemap and llms.txt.
 * Prices come from the Landing page's TIERS so the public copy can never disagree with itself.
 * Keep every claim here true to the built product (see docs/SCOPE_GAP.md); no ratings, reviews or customer counts.
 */
import { TIERS, FAQ as LANDING_FAQ, TRIAL_DAYS, TRIAL_USERS, ANNUAL_OFF, ADDON } from '../pages/Landing';
import { BIZ } from '../pages/Legal';

export const ORIGIN = 'https://dose.milarch.in';
export const OG_IMAGE = `${ORIGIN}/og/dose-og.png`;

export const ENTITY = {
  name: 'DOSE',
  expanded: 'Data-centric Operations for Sales Executives',
  oneLine:
    'DOSE is a field-force automation (SFA) app for pharmaceutical sales teams in India: day plans, e-detailing, geofenced doctor-call reports, GPS attendance, RCPA, targets and manager dashboards, with optional GST billing and payslips.',
  audience: 'Pharma companies in India with medical representatives (MRs), area and regional managers, and their sales heads.',
  maker: 'Milarch', // public brand name; the legal name stays on policy pages and in legalName
  ...BIZ,
};

const plan = (id: string) => TIERS.find((t) => t.id === id)!;
export const PRICES = { starter: plan('starter').price!, growth: plan('growth').price!, enterprise: plan('enterprise').price! };
export { TRIAL_DAYS, TRIAL_USERS, ANNUAL_OFF, ADDON };

export type PublicRoute = {
  path: string;
  title: string; // full <title>
  description: string; // 140-160 characters where possible
  h1?: string;
  crumb?: string; // breadcrumb label; absent on the home page
  changefreq: 'weekly' | 'monthly' | 'yearly';
  priority: number;
  kind: 'home' | 'page' | 'legal' | 'article';
};

export const PUBLIC_ROUTES: PublicRoute[] = [
  { path: '/', kind: 'home', changefreq: 'weekly', priority: 1.0,
    title: 'DOSE · Pharma field-force app for MR teams in India',
    description: `Pharma SFA for MR teams: day plans, e-detailing, geofenced doctor-call reports, GPS attendance, RCPA and targets. From ₹${PRICES.starter} per user per month, ${TRIAL_DAYS}-day free trial.` },
  { path: '/features', kind: 'page', crumb: 'Features', changefreq: 'monthly', priority: 0.9,
    title: 'Features · DOSE pharma field-force automation',
    description: 'Everything DOSE does for pharma field teams: doctor call reporting with a 100 m geofence, e-detailing, GPS attendance, tour plans, RCPA, targets, GST billing and payslips.' },
  { path: '/pricing', kind: 'page', crumb: 'Pricing', changefreq: 'monthly', priority: 0.9,
    title: `Pricing · DOSE from ₹${PRICES.starter} per user per month`,
    description: `DOSE plans: Starter ₹${PRICES.starter}, Growth ₹${PRICES.growth} and Enterprise ₹${PRICES.enterprise} per user per month plus GST. Billing and Payslips add-ons ₹${ADDON}. ${TRIAL_DAYS}-day free trial, no card needed.` },
  { path: '/faq', kind: 'page', crumb: 'FAQ', changefreq: 'monthly', priority: 0.8,
    title: 'FAQ · DOSE pharma field-force software',
    description: 'Answers for pharma sales heads: how DOSE verifies doctor calls, geofenced attendance, RCPA, GST billing for stockists, pricing, trial, data security and onboarding.' },
  { path: '/pharma-field-force-software-india', kind: 'article', crumb: 'Pharma field-force software in India', changefreq: 'monthly', priority: 0.8,
    title: 'Pharma field-force software in India: a buyer’s guide · DOSE',
    description: 'What pharma SFA software should do for Indian MR teams: verified doctor calls, attendance, tour plans, RCPA, compliance and GST billing, and how to evaluate it in a trial.' },
  { path: '/contact', kind: 'legal', crumb: 'Contact us', changefreq: 'yearly', priority: 0.5,
    title: 'Contact us · DOSE', description: `Contact Milarch, the company behind DOSE: phone ${BIZ.phone}, email ${BIZ.email}, Hyderabad, Telangana, India.` },
  { path: '/terms', kind: 'legal', crumb: 'Terms of Service', changefreq: 'yearly', priority: 0.3,
    title: 'Terms of Service · DOSE', description: `Terms of Service for DOSE, the pharma field-force app operated by ${BIZ.legalName}.` },
  { path: '/privacy', kind: 'legal', crumb: 'Privacy Policy', changefreq: 'yearly', priority: 0.3,
    title: 'Privacy Policy · DOSE', description: `How ${BIZ.legalName} collects, uses and protects data in DOSE, including location data from field staff.` },
  { path: '/dpa', kind: 'legal', crumb: 'Data Processing Addendum', changefreq: 'yearly', priority: 0.3,
    title: 'Data Processing Addendum · DOSE', description: 'How DOSE processes the personal data your company puts into it, as your data processor under India’s DPDP Act.' },
  { path: '/refund-policy', kind: 'legal', crumb: 'Cancellation & Refund Policy', changefreq: 'yearly', priority: 0.3,
    title: 'Cancellation & Refund Policy · DOSE', description: 'How cancellations and refunds work for DOSE subscriptions.' },
  { path: '/delivery', kind: 'legal', crumb: 'Service Delivery Policy', changefreq: 'yearly', priority: 0.3,
    title: 'Service Delivery Policy · DOSE', description: 'How DOSE is delivered: an online service available as soon as your company is set up.' },
];

export const routeFor = (path: string) => PUBLIC_ROUTES.find((r) => r.path === path);

/* ---------- FAQ for /faq: the landing questions plus the ones pharma sales heads ask ---------- */
export type QA = { q: string; a: string };
export const FAQ_GROUPS: { title: string; items: QA[] }[] = [
  { title: 'About DOSE', items: [
    { q: 'What is DOSE?', a: `${ENTITY.oneLine} It is made by ${ENTITY.maker} in Hyderabad, India. DOSE stands for ${ENTITY.expanded}.` },
    { q: 'Who is DOSE for?', a: 'Pharma companies in India that run a field force of medical representatives (MRs) with area and regional managers: from a small team of a few reps to field forces of a hundred or more. Distributors that also need GST billing can add the Billing module.' },
    { q: 'Is DOSE a pharma SFA (sales force automation) or CRM tool?', a: 'Yes. DOSE covers the daily work of a pharma field force: tour and day plans, doctor and chemist calls with e-detailing, verified call reports, attendance, expenses and leave, RCPA, targets, secondary sales and manager reports. It is built for the Indian pharma call flow rather than adapted from a general CRM.' },
    { q: 'Do reps need to install an app?', a: 'No. DOSE works in the browser on any Android phone, iPhone or computer. Location features need a secure (https) connection, which DOSE uses.' },
  ] },
  { title: 'Doctor calls and attendance', items: [
    { q: 'How does DOSE verify that a doctor call really happened?', a: 'The first visit to a doctor pins the clinic location. After that, the call report only opens when the rep is within the company’s reporting radius of that pin (100 m by default), and the distance is checked again on the server. Each report records the time, the distance from the clinic and the products detailed.' },
    { q: 'Can we change the 100 m geofence?', a: 'Yes. The reporting radius is a company setting from 25 m to 1 km. A wrong clinic pin can be reset by the rep or their manager and is set again on the next visit.' },
    { q: 'How does geofenced GPS attendance work?', a: 'Reps clock in with the day’s work type. While they are clocked in, the app records GPS points to work out the distance travelled, and managers can see the team on a live map and each person’s route for the day. Anyone still clocked in is clocked out automatically at 11 PM India time.' },
    { q: 'How does e-detailing work in DOSE?', a: 'You upload detailing slides per product and choose which doctor specialities see each product. In the call, the rep shows the slides full-screen and DOSE records which products were detailed.' },
    { q: 'What if there is no network at the clinic?', a: 'Doctor and chemist call reports can be saved on the phone when the network drops and are uploaded automatically later. Each saved report carries a reference, so a retry never creates a duplicate.' },
    { q: 'Can managers do joint calls?', a: 'Yes. Managers can plan joint calls on a rep’s doctors and report them under their own name. Managers see their own team’s plans, reports, attendance and approvals only.' },
  ] },
  { title: 'Managers, RCPA and reports', items: [
    { q: 'Does DOSE support RCPA (Retail Chemist Prescription Audit)?', a: 'Yes, on Growth and Enterprise. Reps record RCPA per doctor and product against chemists on their plan, with a reminder when the day’s RCPA is due, and managers get a summary including market share.' },
    { q: 'What does the compliance report show?', a: 'Per rep, per month: calls, call average, days worked against working days, doctors met and doctors never met, with visit dates. It is available on Growth and Enterprise.' },
    { q: 'Does DOSE handle targets and secondary sales?', a: 'Yes, on Growth and Enterprise. Managers set monthly targets by product (or import them), and achievement updates as reps enter secondary sales.' },
    { q: 'Which reports can we export?', a: 'Visits, attendance, expenses, RCPA, team summary and compliance reports, plus GST register, sales and stock reports with the Billing module. All export as CSV for Excel.' },
    { q: 'What happens when a rep leaves?', a: 'An admin previews and then moves the leaver’s doctors, chemists, targets and reporting lines to another person in one step. The history is kept.' },
    { q: 'What does the AI assistant do?', a: 'On Growth and Enterprise, people can ask questions about their own numbers, or their team’s if they are a manager, in plain language. It answers only from that person’s permitted data, with a daily limit per person.' },
  ] },
  { title: 'Billing, GST and payslips', items: [
    { q: 'Can DOSE make GST invoices for stockists and distributors?', a: `Yes, with the Billing module (₹${ADDON} per user per month on Starter and Growth, included in Enterprise). It makes GST invoices with PTS, PTR and MRP, splits CGST and SGST or IGST for intra- and inter-state supply, numbers invoices by financial year, and handles credit and debit notes, batch-wise stock with expiry, purchases, customer payments with approval, outstanding with ageing, and a GST register.` },
    { q: 'Does DOSE generate e-invoices (IRN) or e-way bills?', a: 'No. DOSE prints GST invoices from the browser (Save as PDF) and exports a GST register for your accountant. It does not connect to the GST e-invoice or e-way bill portals.' },
    { q: 'What does the Payslips module cover?', a: 'Salary structures, monthly payslips worked out from attendance, daily and ex-station allowances, loss of pay, arrears and deductions and a professional tax setting. Issued payslips are frozen and each person sees theirs in the app. PF, ESI and TDS calculation is not included.' },
  ] },
  { title: 'Pricing and trial', items: LANDING_FAQ.filter((f) => !/install|100 m/.test(f.q)) },
  { title: 'Data and security', items: [
    { q: 'How is our company’s data kept separate?', a: 'Every company gets its own database and its own database user that can only open that database, so another company’s data can never be read, even by a software bug. Uploaded images are checked and stored per company.' },
    { q: 'Can we get our data out?', a: 'Yes. An admin can download a full export of the company’s data at any time, including after a subscription ends.' },
    { q: 'Can we use our own logo and colours?', a: 'Yes. Your logo and colours appear on every screen and on your team’s sign-in page.' },
    { q: 'Can we import our existing doctor lists and team?', a: 'Yes. Import products, team, doctor lists, chemists and targets from Excel or CSV with a preview that shows row errors before anything is saved. Uploading again updates records instead of duplicating them.' },
  ] },
];
export const ALL_FAQ: QA[] = FAQ_GROUPS.flatMap((g) => g.items);

/* ---------- Structured data (JSON-LD) ---------- */
const orgId = `${ORIGIN}/#organization`;
const siteId = `${ORIGIN}/#website`;
const appId = `${ORIGIN}/#software`;

export function organization() {
  return {
    '@type': 'Organization', '@id': orgId, name: ENTITY.maker, legalName: BIZ.legalName, url: ORIGIN,
    logo: { '@type': 'ImageObject', url: `${ORIGIN}/icon-512.png`, width: 512, height: 512 },
    email: BIZ.email, telephone: BIZ.phone, taxID: BIZ.gstin,
    address: { '@type': 'PostalAddress', streetAddress: '28-148/7, Dinakar Nagar, Vinayak Nagar, Ramakrishna Puram', addressLocality: 'Hyderabad', addressRegion: 'Telangana', postalCode: '500056', addressCountry: 'IN' },
    contactPoint: [{ '@type': 'ContactPoint', contactType: 'sales', telephone: BIZ.phone, email: BIZ.email, areaServed: 'IN', availableLanguage: ['en'] }],
  };
}
function website() {
  return { '@type': 'WebSite', '@id': siteId, url: `${ORIGIN}/`, name: ENTITY.name, alternateName: ENTITY.expanded, publisher: { '@id': orgId }, inLanguage: 'en-IN' };
}
const offer = (name: string, price: number, desc: string) => ({
  '@type': 'Offer', name, price: String(price), priceCurrency: 'INR', url: `${ORIGIN}/pricing`, availability: 'https://schema.org/InStock', description: desc,
  priceSpecification: { '@type': 'UnitPriceSpecification', price, priceCurrency: 'INR', valueAddedTaxIncluded: false, unitText: 'per user per month', billingDuration: 'P1M' },
});
export function softwareApplication() {
  return {
    '@type': 'SoftwareApplication', '@id': appId, name: ENTITY.name, alternateName: ENTITY.expanded, url: `${ORIGIN}/`,
    description: ENTITY.oneLine, applicationCategory: 'BusinessApplication', applicationSubCategory: 'Pharma sales force automation',
    operatingSystem: 'Web browser (Android, iOS, Windows, macOS)', inLanguage: 'en-IN', image: OG_IMAGE,
    publisher: { '@id': orgId }, areaServed: { '@type': 'Country', name: 'India' }, audience: { '@type': 'BusinessAudience', audienceType: ENTITY.audience },
    featureList: [
      'Tour and day planning', 'E-detailing by doctor speciality', 'Geofenced doctor call reports (default 100 m, 25 m to 1 km)', 'GPS attendance with distance travelled',
      'Live team map and daily route', 'Expenses and leave approvals', 'RCPA with market share', 'Monthly targets and secondary sales', 'Compliance reports',
      'Excel and CSV imports', 'AI assistant over your own data', 'GST invoicing, stock and collections (Billing add-on)', 'Payslips from attendance (Payslips add-on)',
    ],
    offers: [
      { ...offer('Free trial', 0, `${TRIAL_DAYS} days, up to ${TRIAL_USERS} users, every feature, no card needed.`), priceSpecification: undefined },
      offer('Starter', PRICES.starter, 'For 1 to 15 users: doctor calls with e-detailing and geofenced reports, GPS attendance, tour planning, expenses and leave.'),
      offer('Growth', PRICES.growth, 'For 10 or more users: everything in Starter plus RCPA, campaigns, targets and secondary sales, reports and live map, compliance grades, imports and the AI assistant.'),
      offer('Enterprise', PRICES.enterprise, 'For 50 or more users on an annual contract: everything in Growth with Billing, Payslips and priority support included.'),
      offer('Billing add-on', ADDON, 'GST invoices, stock, purchases, collections and outstanding. Included in Enterprise.'),
      offer('Payslips add-on', ADDON, 'Salary set-up and monthly payslips from attendance. Included in Enterprise.'),
    ],
  };
}
function breadcrumbs(r: PublicRoute) {
  return { '@type': 'BreadcrumbList', itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'Home', item: `${ORIGIN}/` },
    { '@type': 'ListItem', position: 2, name: r.crumb, item: `${ORIGIN}${r.path}` },
  ] };
}
const faqPage = (items: QA[], path: string) => ({
  '@type': 'FAQPage', '@id': `${ORIGIN}${path}#faq`, mainEntity: items.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
});

export const GUIDE_PUBLISHED = '2026-12-10';

export function jsonLdFor(path: string) {
  const r = routeFor(path);
  if (!r) return null;
  const webPage = { '@type': r.kind === 'article' ? 'Article' : 'WebPage', '@id': `${ORIGIN}${path}#page`, url: `${ORIGIN}${path}`, name: r.title, headline: r.kind === 'article' ? r.h1 ?? r.crumb : undefined,
    description: r.description, isPartOf: { '@id': siteId }, about: { '@id': appId }, inLanguage: 'en-IN', primaryImageOfPage: { '@type': 'ImageObject', url: OG_IMAGE },
    ...(r.kind === 'article' ? { author: { '@id': orgId }, publisher: { '@id': orgId }, datePublished: GUIDE_PUBLISHED, dateModified: GUIDE_PUBLISHED, image: OG_IMAGE } : {}) };
  const graph: unknown[] = [organization(), website(), webPage];
  if (r.path === '/' || r.path === '/pricing' || r.path === '/features') graph.push(softwareApplication());
  if (r.path === '/faq') graph.push(faqPage(ALL_FAQ, path));
  if (r.path !== '/') graph.push(breadcrumbs(r));
  return { '@context': 'https://schema.org', '@graph': graph };
}

/* ---------- llms.txt (https://llmstxt.org) ---------- */
export function llmsTxt() {
  const pages = PUBLIC_ROUTES.filter((r) => r.kind !== 'legal' || r.path === '/contact');
  return `# DOSE

> ${ENTITY.oneLine} Made by ${ENTITY.maker} (Hyderabad, India). Priced per user per month plus GST: Starter ₹${PRICES.starter}, Growth ₹${PRICES.growth}, Enterprise ₹${PRICES.enterprise}. ${TRIAL_DAYS}-day free trial.

Key facts:
- Name: DOSE (${ENTITY.expanded}). Website: ${ORIGIN}/
- What it is: pharma sales force automation (SFA) and field-force management software, used in the browser on any phone or computer.
- Who it is for: ${ENTITY.audience}
- Maker: ${ENTITY.maker} (legal name ${BIZ.legalName}), ${BIZ.address}. Phone ${BIZ.phone}, email ${BIZ.email}.
- Pricing (per user per month, plus GST): Starter ₹${PRICES.starter} (1 to 15 users), Growth ₹${PRICES.growth} (10 or more users), Enterprise ₹${PRICES.enterprise} (50 or more users, annual contract, Billing and Payslips included). Billing and Payslips add-ons ₹${ADDON} each on Starter and Growth. ${ANNUAL_OFF}% off when paid yearly (Starter and Growth). Free trial: ${TRIAL_DAYS} days, up to ${TRIAL_USERS} users, every feature, no card, starts after setup.
- Not included today: e-invoice (IRN) and e-way bill generation, PF/ESI/TDS in payslips, two-factor sign-in for company admins.

## Pages
${pages.map((r) => `- [${r.crumb ?? 'Home'}](${ORIGIN}${r.path}): ${r.description}`).join('\n')}

## Full text
- [llms-full.txt](${ORIGIN}/llms-full.txt): every public page's facts and the full FAQ in one plain-text file

## Optional
- [Terms of Service](${ORIGIN}/terms)
- [Privacy Policy](${ORIGIN}/privacy)
- [Cancellation & Refund Policy](${ORIGIN}/refund-policy)
`;
}

export function sitemapXml(lastmod: string) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${PUBLIC_ROUTES.map((r) => `  <url><loc>${ORIGIN}${r.path}</loc><lastmod>${lastmod}</lastmod><changefreq>${r.changefreq}</changefreq><priority>${r.priority.toFixed(1)}</priority></url>`).join('\n')}
</urlset>
`;
}
