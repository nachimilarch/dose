import { useEffect, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { applyBrand, DEFAULT_BRAND } from '../brand';
import { DoseLogo } from '../components/DoseLogo';

/* Business details shown on the policy pages (from the Milarch Tech letterhead). Razorpay checks them against the account. */
export const BIZ = {
  brand: 'DOSE',
  legalName: 'Milarch Pharmacy Private Limited',
  url: 'https://dose.milarch.in',
  phone: '+91 86869 03927',
  phoneHref: 'tel:+918686903927',
  email: 'info@milarch.in',
  address: '28-148/7, Dinakar Nagar, Vinayak Nagar, Ramakrishna Puram, Hyderabad, Telangana 500056, India',
  gstin: '36AAOCM4584C1Z8',
  updated: '5 December 2026',
};

const PAGES: { path: string; title: string; short: string }[] = [
  { path: '/terms', title: 'Terms of Service', short: 'Terms' },
  { path: '/privacy', title: 'Privacy Policy', short: 'Privacy' },
  { path: '/refund-policy', title: 'Cancellation & Refund Policy', short: 'Refunds' },
  { path: '/delivery', title: 'Service Delivery Policy', short: 'Delivery' },
  { path: '/contact', title: 'Contact Us', short: 'Contact' },
];

const Contact = () => (
  <>
    <p><strong>{BIZ.legalName}</strong>, operator of {BIZ.brand}. “We” and “us” in these pages mean {BIZ.legalName}.</p>
    <ul>
      <li>Phone: <a href={BIZ.phoneHref}>{BIZ.phone}</a></li>
      {BIZ.email && <li>Email: <a href={`mailto:${BIZ.email}`}>{BIZ.email}</a></li>}
      {BIZ.address && <li>Address: {BIZ.address}</li>}
      {BIZ.gstin && <li>GSTIN: {BIZ.gstin}</li>}
      <li>Website: <a href={BIZ.url}>{BIZ.url}</a></li>
    </ul>
    <p>Support is available Monday to Saturday, 10 AM to 6 PM IST. We reply to payment and billing queries within 2 working days.</p>
  </>
);

const BODY: Record<string, () => ReactNode> = {
  '/terms': () => (
    <>
      <h2>1. About these terms</h2>
      <p>{BIZ.brand} is a web application for pharmaceutical field-force teams (day plans, e-detailing, call reports, attendance, targets, expenses and related tools), provided by {BIZ.legalName}. By creating a workspace or using {BIZ.brand} you agree to these terms on behalf of your company.</p>
      <h2>2. Your account</h2>
      <p>The person who registers a company becomes its administrator and is responsible for the users they add, for keeping passwords secure, and for the accuracy of the data the company uploads. You must be authorised to bind your company to these terms.</p>
      <h2>3. Free trial and pricing</h2>
      <p>Each company gets a 30-day free trial that starts when setup is finished. The trial covers up to 5 users and includes every feature. After the trial, {BIZ.brand} is priced per user per month, and every active user counts, including the company’s administrators: Starter at ₹299 per user (for 1 to 15 users), Growth at ₹499 per user (for 10 or more users) and Enterprise at ₹799 per user (for 50 or more users, on an annual contract). The Billing and Payslips add-ons cost ₹99 per user per month each on Starter and Growth and are included in Enterprise. GST at 18% is added to these prices. Annual billing is 15% less than twelve monthly payments. An optional guided setup costs ₹5,000 to ₹15,000 plus GST, once, and is free on Growth and on annual plans. Prices are shown in Indian rupees and are listed on our <Link to="/#pricing">pricing section</Link>. We may change prices for future billing periods with at least 30 days’ notice.</p>
      <h2>4. Payments</h2>
      <p>Subscriptions are billed in advance, monthly or yearly, through Razorpay. You can change your plan, teams or extra reps at any time: upgrades apply immediately and are charged pro rata; reductions apply from the next billing date. If a payment fails, the workspace becomes read-only after a short grace period. Your data is kept and you can still view and export it. Changes resume once the payment is made.</p>
      <h2>5. Your data</h2>
      <p>The company owns its data. Each company’s data is stored in its own private database. You can export all your company data from Company settings at any time. We process it only to provide the service, as described in the <Link to="/privacy">Privacy Policy</Link>.</p>
      <h2>6. Acceptable use</h2>
      <p>You will not misuse {BIZ.brand}: no unlawful content, no attempts to access other companies’ data, no interference with the service, and no reselling without our written agreement. Location features must be used only with the knowledge of the employees being tracked and in line with applicable law.</p>
      <h2>7. Availability</h2>
      <p>We work to keep {BIZ.brand} available and back up data regularly, but we do not promise uninterrupted service. Planned maintenance is announced where possible.</p>
      <h2>8. Cancellation and refunds</h2>
      <p>You can cancel at any time. See the <Link to="/refund-policy">Cancellation &amp; Refund Policy</Link>.</p>
      <h2>9. Liability</h2>
      <p>To the extent permitted by law, our total liability for any claim relating to the service is limited to the fees you paid in the three months before the claim. We are not liable for indirect or consequential loss.</p>
      <h2>10. Changes and governing law</h2>
      <p>We may update these terms; the date above shows the latest version, and continued use means you accept it. These terms are governed by the laws of India, and the courts at our place of business have jurisdiction.</p>
      <h2>11. Contact</h2>
      <Contact />
    </>
  ),
  '/privacy': () => (
    <>
      <h2>What we collect</h2>
      <ul>
        <li><strong>Account details:</strong> company name, user names, usernames, email addresses, roles and hashed passwords.</li>
        <li><strong>Work data your company enters:</strong> products, detailing images, doctors, chemists, plans, call reports, attendance, expenses, targets and similar records.</li>
        <li><strong>Location:</strong> the position at check-in, clock-in and call reports, and the route while an employee is clocked in, used for geofenced call reports and distance. It is not collected when an employee is clocked out.</li>
        <li><strong>Billing details:</strong> plan, number of users and payment status. Card, UPI and bank details are handled by Razorpay and are never stored by {BIZ.brand}.</li>
        <li><strong>Technical data:</strong> basic logs (IP address, browser, errors) to keep the service secure and working.</li>
      </ul>
      <h2>How we use it</h2>
      <p>To run the service for your company, send account and billing emails, provide support, prevent misuse and meet legal obligations. We do not sell personal data and do not use it for advertising.</p>
      <h2>Who sees it</h2>
      <p>Only the users your company authorises, according to their role. {BIZ.legalName} staff access a company’s data only to provide support or fix problems, and the company is told when an administrator session is used. We share data only with service providers needed to run {BIZ.brand} (hosting, email, and Razorpay for payments), and where the law requires.</p>
      <h2>Storage and security</h2>
      <p>Each company’s data lives in its own database on servers in India, with encrypted backups. Passwords are stored hashed, connections use HTTPS, and access is controlled by role.</p>
      <h2>Retention and deletion</h2>
      <p>We keep data while your subscription is active. If a company closes its account, a final backup is kept for 90 days and then deleted. You can export your data at any time and ask us to delete it.</p>
      <h2>Your rights</h2>
      <p>Under the Digital Personal Data Protection Act, 2023 you may ask to access, correct or erase your personal data. Employees should first ask their company administrator; you can also contact us below. Company administrators are responsible for informing their employees about location tracking.</p>
      <h2>Cookies</h2>
      <p>We use only the browser storage needed to keep you signed in and remember your company code. We do not use advertising or tracking cookies.</p>
      <h2>Contact</h2>
      <Contact />
    </>
  ),
  '/refund-policy': () => (
    <>
      <h2>Free trial</h2>
      <p>Every company starts with a 30-day free trial. No payment details are needed, and nothing is charged during the trial.</p>
      <h2>Cancelling</h2>
      <p>You can cancel at any time by writing to us or from Billing in the app. Your subscription stays active until the end of the period you have paid for, then stops. You will not be charged again, and your data remains available for export.</p>
      <h2>Refunds</h2>
      <ul>
        <li>Subscription fees are charged in advance for each month or year. Fees for a billing period that has already started are not refunded.</li>
        <li>If you were charged twice, charged the wrong amount, or charged after cancelling, tell us within 7 days of the charge and we will refund the extra amount in full.</li>
        <li>If you move to a smaller plan or fewer teams, the change applies from your next billing date, and no part-period refund is given.</li>
      </ul>
      <h2>How refunds are paid</h2>
      <p>Approved refunds go back to the original payment method through Razorpay. They normally reach your account in 5 to 7 working days, depending on your bank.</p>
      <h2>How to ask</h2>
      <p>Contact us with your company code and the payment details. We reply within 2 working days.</p>
      <Contact />
    </>
  ),
  '/delivery': () => (
    <>
      <p>{BIZ.brand} is a software service delivered online. No physical goods are shipped.</p>
      <ul>
        <li><strong>Access:</strong> your company workspace is created as soon as you finish registration, and you can sign in straight away at <a href={BIZ.url}>{BIZ.url}</a> from any phone or computer.</li>
        <li><strong>After payment:</strong> paid plans, extra teams and extra reps are switched on immediately after the payment succeeds. A GST invoice is available in Billing.</li>
        <li><strong>Problems:</strong> if a successful payment has not activated your plan within one hour, contact us and we will fix it or refund the payment.</li>
      </ul>
      <Contact />
    </>
  ),
  '/contact': () => <Contact />,
};

export function Legal() {
  const { pathname } = useLocation();
  const page = PAGES.find((p) => p.path === pathname) ?? PAGES[0];
  useEffect(() => { applyBrand(DEFAULT_BRAND); document.title = `${page.title} · ${BIZ.brand}`; window.scrollTo(0, 0); }, [page]);
  return (
    <div className="lg">
      <header className="lg-nav">
        <div className="lg-wrap">
          <Link to="/" aria-label="DOSE home"><DoseLogo title={null} /></Link>
          <Link to="/login" className="lg-signin">Sign in</Link>
        </div>
      </header>
      <main className="lg-wrap lg-main">
        <h1>{page.title}</h1>
        <p className="lg-date">Last updated {BIZ.updated}</p>
        <div className="lg-body">{BODY[page.path]()}</div>
      </main>
      <footer className="lg-foot">
        <div className="lg-wrap">
          <nav aria-label="Policies">{PAGES.map((p) => <Link key={p.path} to={p.path} className={p.path === page.path ? 'on' : ''}>{p.short}</Link>)}<Link to="/#pricing">Pricing</Link></nav>
          <p>© {new Date().getFullYear()} {BIZ.legalName}. {BIZ.brand} is a {BIZ.legalName} product.</p>
        </div>
      </footer>
    </div>
  );
}
