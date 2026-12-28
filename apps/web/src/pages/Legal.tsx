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
  updated: '28 December 2026',
  // Grievance Officer under the IT Rules 2011 and the DPDP Act.
  grievanceName: 'Nachiketh Desai',
  grievanceEmail: 'info@milarch.in',
};

const PAGES: { path: string; title: string; short: string }[] = [
  { path: '/terms', title: 'Terms of Service', short: 'Terms' },
  { path: '/privacy', title: 'Privacy Policy', short: 'Privacy' },
  { path: '/dpa', title: 'Data Processing Addendum', short: 'DPA' },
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

const Grievance = () => (
  <p>
    <strong>Grievance Officer{BIZ.grievanceName ? `: ${BIZ.grievanceName}` : ''}</strong>, {BIZ.legalName}, {BIZ.address}. Email <a href={`mailto:${BIZ.grievanceEmail}`}>{BIZ.grievanceEmail}</a> with “Grievance” in the subject.
    We acknowledge a grievance within 2 working days and resolve it as soon as we can, and within one month of receiving it.
  </p>
);

const BODY: Record<string, () => ReactNode> = {
  '/terms': () => (
    <>
      <h2>1. About these terms</h2>
      <p>{BIZ.brand} is a web application for pharmaceutical field-force teams (day plans, e-detailing, call reports, attendance, targets, expenses and related tools), provided by {BIZ.legalName}. By creating a workspace or using {BIZ.brand} you agree to these terms on behalf of your company.</p>
      <h2>2. Your account</h2>
      <p>The person who registers a company becomes its administrator and is responsible for the users they add, for keeping passwords secure, and for the accuracy of the data the company uploads. You must be authorised to bind your company to these terms.</p>
      <h2>3. Free trial and pricing</h2>
      <p>Each company gets a 30-day free trial that starts when setup is finished. The trial covers up to 5 users and includes every feature. After the trial, {BIZ.brand} is priced per user per month, and every active user counts, including the company’s administrators: Starter at ₹299 per user (for 1 to 15 users), Growth at ₹499 per user (for 5 or more users) and Enterprise at ₹799 per user (for 50 or more users, on an annual contract). The Billing and Payslips add-ons cost ₹99 per user per month each on Starter and Growth and are included in Enterprise. GST at 18% is added to these prices. Annual billing is 15% less than twelve monthly payments. An optional guided setup costs ₹5,000 to ₹15,000 plus GST, once, and is free on Growth and on annual plans. Prices are shown in Indian rupees and are listed on our <Link to="/#pricing">pricing section</Link>. We may change prices for future billing periods with at least 30 days’ notice.</p>
      <h2>4. Payments</h2>
      <p>Subscriptions are billed in advance, monthly or yearly, through Razorpay. You can change your plan, teams or extra reps at any time: upgrades apply immediately and are charged pro rata; reductions apply from the next billing date. If a payment fails, the workspace becomes read-only after a short grace period. Your data is kept and you can still view and export it. Changes resume once the payment is made.</p>
      <h2>5. Your data</h2>
      <p>The company owns its data. Each company’s data is stored in its own private database. You can export all your company data from Company settings at any time. We process it only to provide the service and on your company’s instructions, as described in the <Link to="/privacy">Privacy Policy</Link> and the <Link to="/dpa">Data Processing Addendum</Link>, which forms part of these terms.</p>
      <h2>6. Acceptable use</h2>
      <p>You will not misuse {BIZ.brand}: no unlawful content, no attempts to access other companies’ data, no interference with the service, and no reselling without our written agreement. Location features must be used only with the knowledge of the employees being tracked and in line with applicable law. Your company is responsible for having a lawful basis for the personal data it puts into {BIZ.brand}, including its employees’ location and the details of doctors and chemists, and for giving them any notice the law requires. {BIZ.brand} shows each user a location notice and records their acknowledgement to help you with this.</p>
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
      <h2>Who is responsible</h2>
      <p>{BIZ.brand} is used by companies (“customers”) to run their field teams. For the personal data a customer puts into {BIZ.brand} about its employees, doctors, chemists and other contacts, the customer decides why and how it is used and is the <em>data fiduciary</em>; {BIZ.legalName} processes it on the customer’s behalf as a <em>data processor</em>, under the <Link to="/dpa">Data Processing Addendum</Link>. For the details of the people who sign up and administer accounts, and for billing, {BIZ.legalName} is the data fiduciary. If you are an employee of a customer, your employer is your first point of contact.</p>
      <h2>What we collect</h2>
      <ul>
        <li><strong>Account details:</strong> company name, user names, usernames, email addresses, roles and hashed passwords.</li>
        <li><strong>Work data your company enters:</strong> products, detailing images, doctors, chemists, plans, call reports, attendance, expenses, targets and similar records.</li>
        <li><strong>Location:</strong> the position at clock-in, clock-out and call reports, and the route while an employee is clocked in, used for attendance, geofenced call reports and distance. It is not collected when an employee is clocked out. Employers use this as part of employment: each user is shown a notice about it in the app, and their acknowledgement is recorded.</li>
        <li><strong>Doctor and chemist details your company enters:</strong> such as name, speciality, clinic address and location, phone, and dates like birthdays, together with call, sample and order records.</li>
        <li><strong>Billing details:</strong> plan, number of users and payment status. Card, UPI and bank details are handled by Razorpay and are never stored by {BIZ.brand}.</li>
        <li><strong>Technical data:</strong> basic logs (IP address, browser, errors) to keep the service secure and working.</li>
      </ul>
      <h2>How we use it</h2>
      <p>To run the service for your company, send account and billing emails, provide support, prevent misuse and meet legal obligations. We do not sell personal data and do not use it for advertising.</p>
      <h2>Who sees it</h2>
      <p>Only the users your company authorises, according to their role. {BIZ.legalName} staff access a company’s data only to provide support or fix problems, and the company is told when an administrator session is used. We share data only with service providers needed to run {BIZ.brand}, and where the law requires:</p>
      <ul>
        <li><strong>Amazon Web Services</strong> (Mumbai region, India): hosting and backups.</li>
        <li><strong>Razorpay</strong> (India): subscription payments.</li>
        <li><strong>Cloudflare</strong>: protects the site and passes each request on to our server in Mumbai. Traffic is encrypted on both sides, but is handled in Cloudflare’s network, which has locations in India and abroad, and visitors’ internet addresses are seen there.</li>
        <li><strong>Titan</strong>: our email provider, for account, billing and alert emails. It handles the recipient’s name, email address and the message, and may do so outside India.</li>
        <li><strong>Anthropic</strong> (United States): only if an administrator of your company turns on the optional AI assistant, which is off until then. When a user asks it a question, the question as typed, recent messages in that chat, and the names, designations and work figures (calls, attendance, RCPA, targets, pending claims) of the people that user can already see are sent to answer it. We do not add doctor and chemist details, phone numbers or locations, but anything a user types is sent. This is a transfer outside India, and an administrator can turn it off at any time.</li>
      </ul>
      <h2>Storage and security</h2>
      <p>Each company’s data lives in its own database on servers in India, with encrypted backups. Passwords are stored hashed, employees’ bank account, PAN, UAN and ESI numbers are encrypted in the database, connections use HTTPS, sign-ins are logged, access is controlled by role, and every user can turn on two-step sign-in. If you find a security problem, please write to <a href={`mailto:${BIZ.email}`}>{BIZ.email}</a>.</p>
      <h2>If something goes wrong</h2>
      <p>If we become aware of a breach affecting personal data, we will inform the affected customers without undue delay, and the Data Protection Board of India and affected people where the law requires, with what happened, its likely impact and what is being done.</p>
      <h2>Children</h2>
      <p>{BIZ.brand} is a business tool for adults. It is not meant for anyone under 18, and customers should not add children’s personal data to it.</p>
      <h2>Retention and deletion</h2>
      <p>We keep data while your subscription is active. Company administrators can set how long route points, read notifications and audit records are kept. If a company closes its account, a final backup is kept for 90 days and then deleted. You can export your data at any time and ask us to delete it. Some records, such as tax invoices, may have to be kept for longer by law.</p>
      <h2>Your rights</h2>
      <p>Under the Digital Personal Data Protection Act, 2023 you may ask for a summary of your personal data and how it is used, ask to correct, complete or erase it, withdraw consent where you gave it, nominate someone to act for you, and raise a grievance. Users can download a copy of their own data, and send their company a request or complaint, from Your account. Employees, doctors and chemists should first ask the company that uses {BIZ.brand}; company administrators have tools to export, correct and erase data and to log each request. You can also contact our Grievance Officer below. If you are not satisfied with the answer, you may complain to the Data Protection Board of India.</p>
      <h2>Grievance Officer</h2>
      <Grievance />
      <h2>Cookies</h2>
      <p>We use only the browser storage needed to keep you signed in, remember your company code and keep the screens you need offline. We do not use advertising, analytics or tracking cookies, so there is nothing to opt out of.</p>
      <h2>Contact</h2>
      <Contact />
    </>
  ),
  '/dpa': () => (
    <>
      <p>This addendum forms part of the <Link to="/terms">Terms of Service</Link> between {BIZ.legalName} (“we”) and the company that uses {BIZ.brand} (“the customer”). It applies to personal data the customer puts into {BIZ.brand}.</p>
      <h2>1. Roles</h2>
      <p>The customer is the data fiduciary for that personal data and decides its purposes. We process it as the customer’s data processor, only to provide {BIZ.brand} and support, and on the customer’s documented instructions, which are these terms and the customer’s use of the app’s settings.</p>
      <h2>2. Customer responsibilities</h2>
      <p>The customer is responsible for having a lawful basis for the data, for the notices it gives its employees, doctors and other contacts, for its retention choices, and for answering their requests. {BIZ.brand} gives the customer tools for this: the location notice and its record, exports, erasure of doctor details, a request register, retention settings and an audit log.</p>
      <h2>3. Our people</h2>
      <p>Only our staff who need access to provide support or fix problems can reach customer data, under confidentiality duties. Support access to a company is recorded in the customer’s audit log and our own.</p>
      <h2>4. Security</h2>
      <p>We keep reasonable security safeguards, including: a separate database and database user for each customer; HTTPS for all connections; hashed passwords; encryption of backups, of stored secrets and of employees’ bank account, PAN, UAN and ESI numbers; role-based access; two-step sign-in for our operators, and available to every user; rate limits on sign-in; and logs of sign-ins and administrator changes.</p>
      <h2>5. Sub-processors</h2>
      <p>We use the providers listed in the <Link to="/privacy">Privacy Policy</Link>. We will give at least 30 days’ notice on this page before adding a new provider that processes customer personal data, and the customer may stop using {BIZ.brand} if it objects.</p>
      <h2>6. Data outside India</h2>
      <p>Customer data is stored in India. Requests pass through Cloudflare’s network and emails through Titan, which may handle them outside India. The optional AI assistant is off until an administrator of the customer turns it on. It then sends limited data to Anthropic in the United States when a user asks it a question, as described in the Privacy Policy. We will follow any restriction the Government of India places on transfers to particular countries.</p>
      <h2>7. Breaches</h2>
      <p>We will tell the customer without undue delay after becoming aware of a personal data breach affecting its data, and give the information it needs to inform the Data Protection Board and affected people.</p>
      <h2>8. Requests and help</h2>
      <p>If a person contacts us directly about a customer’s data, we will pass the request to the customer. We will help the customer answer requests and meet its obligations, as far as the service allows.</p>
      <h2>9. End of service</h2>
      <p>The customer can export all its data at any time. After an account is closed, we delete the customer’s data, keeping a final backup for 90 days, unless the law requires us to keep something longer.</p>
      <h2>10. Contact</h2>
      <Grievance />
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
