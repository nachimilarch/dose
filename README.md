# DOSE: Data-centric Operations for Sales Executives

DOSE is a Milarch Tech product: a multi-company field-force, distribution and payroll platform for pharma, built from the Cipher2.0 field-force app. Any pharma company can register, get its own
private database, upload its logo, products and detailing images, add users, and start working.
This is a new codebase, not an upgrade of Cipher2.0 (which keeps running unchanged).

## How isolation works
- One backend and one frontend serve every company (no code copies).
- Each company gets **its own MySQL database** (`cipher_t_<id>`) cloned from `db/tenant/*.sql`,
  and **its own MySQL user that can only access that database**. Even a bug in the app cannot
  read another company's rows: the database refuses.
- A separate **platform database** (`cipher_platform`) holds only: companies, login directory,
  plans/subscriptions. Company DB passwords are stored encrypted (AES-256-GCM, `MASTER_KEY`).
- Files (logo, detailing images) live in `storage/<companyId>/...`; names are server-generated and
  image bytes are verified (PNG/JPEG/WebP only; SVG is refused).

## Run locally
```bash
docker compose up -d                       # MySQL 8.4 with dev users (wait ~20s on first start)
cd apps/api
cp env.local.example .env                 # then fill MASTER_KEY and JWT_SECRET
npm install
npm run migrate:platform                   # creates platform tables
npm run dev                                # http://localhost:8100/api/health
```
Try it:
```bash
curl -X POST localhost:8100/api/signup -H 'content-type: application/json' -d '{
 "companyName":"Demo Pharma","adminName":"Demo Admin","adminUsername":"admin1",
 "adminEmail":"a@demo.com","password":"a-long-password"}'
curl -X POST localhost:8100/api/auth/login -H 'content-type: application/json' \
 -d '{"company":"demo-pharma","username":"admin1","password":"a-long-password"}'
```

## Web app (apps/web)
React + Vite + TypeScript. Pages: sign up, sign in (the page re-themes to the company's logo and colours as the
company code is typed), overview with setup checklist, products (add/edit, CSV/Excel import with preview),
per-product detailing images, team, company settings (logo, colours, business details). Phone-friendly.
```bash
cd apps/web && npm install
npm run dev        # http://localhost:5173 (proxies /api to :8100)
npm run build      # the API then serves apps/web/dist, so one server hosts everything
```
Browser test: see `apps/web/e2e/README.md`.

## Tests
`npm test` in `apps/api` runs 88 tests against a real MariaDB: company isolation (including the database itself
refusing cross-company queries), role/hierarchy rules, imports, billing, backups and restore, field modules,
distribution (stock, GST invoices, payments), HR and payslips, notifications and the AI assistant (against mock servers).
Browser tests (Playwright) live in `apps/web/e2e`; see its README.
They need a MySQL user with admin rights (`TEST_DB_USER`, `TEST_DB_PASSWORD`; default `cipher_admin`/`devpass`).

## API (v0.1)
| Area | Endpoints |
|---|---|
| Sign up / in | `POST /api/signup`, `POST /api/auth/login`, `GET /api/auth/me` |
| Branding | `GET /api/public/branding/:company`, `GET/PUT /api/settings`, `POST /api/settings/logo` |
| Products | `GET/POST /api/products`, `PUT/DELETE /api/products/:id`, `POST /api/products/import?mode=preview\|commit`, `GET /api/products/import/template` |
| Detailing | `GET/POST /api/products/:id/detailing`, `GET /api/detailing/:id/file`, `DELETE /api/detailing/:id` |
| Users | `GET/POST /api/users`, `PATCH /api/users/:id/status` (seat limit enforced) |
| Doctors | `GET/POST /api/doctors` (managers see their team's doctors) |
| Doctor calls (Cipher2.0 flow) | `GET /api/field/day?date&userId` (plan with Reported/Pending), `GET /api/doctors/:id/visit-kit` (slides for the doctor's speciality + clinic pin), `PUT/DELETE /api/doctors/:id/location` (first visit pins the clinic; reset a wrong pin), `POST /api/visits` (needs `lat`/`lng`; refused unless within the company radius of the pin, default 100 m; `productIds` = what was detailed; `clientRef` makes retries safe), `GET /api/visits?from&to&userId&doctorId`, `PUT /api/products/:id/detailing-setup` (which specialities see a product) |
| Attendance | `POST /api/attendance/clock-in`, `/clock-out` (distance from GPS pings), `/pings` (batched), `GET /api/attendance/today`, `GET /api/attendance` |
| Targets | `PUT /api/targets` (manager sets for their team), `GET /api/targets?month=YYYY-MM` |
| Expenses / Leaves | `POST/GET /api/expenses`, `POST/GET /api/leaves`, `PATCH .../:id/decision` (team manager or admin, once) |
| Holidays | `GET /api/holidays`, admin `POST/DELETE` |

## Modules (all behind the same sign-in; every list is limited to the caller's team)
| Module | Endpoints |
|---|---|
| Call and tour planning | `GET/POST /api/plans`, `DELETE /api/plans/:id`, `GET/PUT /api/tours`, `PATCH /api/tours/:id/decision` |
| RCPA | `GET /api/rcpa/today-plan`, `POST /api/rcpa/chemists`, `POST/GET /api/rcpa`, `GET /api/rcpa/summary` |
| Campaigns | `GET/POST /api/campaigns`, `PUT/DELETE /api/campaigns/:id`, `POST /:id/seed`, `GET /:id/coverage`, `POST /:id/mark` |
| Handover when someone leaves | admin `GET /api/reassign/preview`, `POST /api/reassign`, `GET /api/reassign/history` |
| Reports (CSV with `?format=csv`) | `GET /api/reports/visits\|attendance\|expenses\|rcpa\|team-summary`, `GET /api/hr/compliance` |
| Live map | `GET /api/tracking/live`, `GET /api/tracking/route` |
| Parties, stock, purchases | `GET/POST/PUT /api/parties`, `GET /api/stock`, `PATCH /api/stock/:batchId`, `GET/POST /api/purchases` |
| Invoices and notes | `POST/GET /api/invoices`, `GET /:id`, `/:id/html`, `POST /:id/cancel`; `POST/GET /api/notes/credit\|debit` |
| Payments and dues | `POST/GET /api/collections`, `POST /:id/decision`, `GET /api/outstanding`, `GET /api/parties/:id/ledger` |
| Secondary sales | `POST/GET/DELETE /api/secondary-sales` (updates target progress) |
| Sales and stock reports | `GET /api/dist-reports/gst\|customer\|product\|salesperson\|monthly\|collections\|stock\|expiry` |
| HR and payroll | admin `/api/hr/employees`, `/hr/exstation-rates`, `/hr/adjustments`, `/hr/payslips`; `GET /api/my/payslips`, `GET /api/payslips/:id/html`; `/api/attendance-queries`; `GET /api/hr/leave-balance` |
| Notifications | `GET /api/notifications`, `POST /read`, `POST/DELETE /register-token`, admin `POST /announce` |
| Assistant | `GET /api/ai/status`, `POST /api/ai/chat`, `POST /api/ai/insights` |

**Existing installs:** run `npm run migrate:tenants` (applies tenant migrations 005 to 008 to every company).

**Reminders** (cron, India time): `30 11 * * 1-6 node scripts/run-reminders.js nudge` (clocked in, no calls yet),
`30 19 * * 1-6 ... digest` (manager team summary), `0 8 * * * ... events` (doctor birthdays and anniversaries).
They create in-app notifications and send Expo push to registered devices.

**Assistant:** set `ANTHROPIC_API_KEY`. It answers only from the caller's own (or team's) numbers and each person has `AI_DAILY_LIMIT` questions a day.

**Printing:** invoices, notes and payslips open as a print-ready page; use the browser's Print, then Save as PDF.

## Pricing and billing (Razorpay)
Per-user plans (since 2026-12-10, platform migration `009_user_plans.sql`). List prices per user per month, **+ 18% GST**
(`PRICE_INCLUDES_GST=false`), with at least `MIN_BILLED_USERS` (default 1) users billed:

| Plan | Price | Users | What it includes |
|---|---|---|---|
| **Starter** (`PRICE_STARTER_PAISE=29900`) | ₹299 | 1 to 15 | Doctor calls with e-detailing and geofenced reports, GPS attendance, tour and day planning, expenses and leave |
| **Growth** (`PRICE_GROWTH_PAISE=49900`) | ₹499 | 5+ | Starter + RCPA, campaigns, targets, secondary sales, reports and live map, compliance grades, imports, AI assistant |
| **Enterprise** (`PRICE_ENTERPRISE_PAISE=79900`) | ₹799 | 50+ | Growth + Billing and Payslips included, priority support. Annual contract, set up by the operator. |

- **Add-ons, ₹99 per user per month each** on Starter and Growth (prices edited in the operator console under **Pricing**):
  **Billing** (invoices, notes, purchases, batch stock, customer payments, outstanding, sales and GST reports) and
  **Payslips** (salary set-up, payslips, adjustments, ex-station allowances). Both included in Enterprise.
- **Annual billing:** `ANNUAL_DISCOUNT_PERCENT` (15) off twelve months on Starter and Growth, rounded to the rupee per user.
  Enterprise is annual at its list price.
- **Feature switches** live in `org_addons`: `insights` = every Growth feature, plus `billing` and `payslips`. A missing switch
  makes the API answer 403 `ADDON_REQUIRED` and the web app shows an upgrade card; data is kept. Plan definitions are in
  `apps/api/src/billing/pricing.js` (`TIERS`).
- **Sign-up and trial:** a company registers at the marketing site (`/`), then an admin completes one setup flow (company, products,
  detailing images, team, doctor lists). Only when it is finished does the **30-day free trial** (`TRIAL_DAYS=30`, up to
  `TRIAL_SEATS` users) start (`POST /api/onboarding/complete`). Setup and the trial have every feature, add-ons included.
- **Existing companies** (migration 009): team-plan companies (Starter or Growth) and older paying companies move to **Growth** with
  the same user limit and keep the add-ons they use; their Razorpay charge does not change until they change plan.
  Enterprise companies get Billing and Payslips. Companies in setup or trial stay there.

Admins subscribe from **Billing** in the web app. Razorpay plans are fixed-price, so the API creates one plan per
per-user amount and period (for example ₹352.82 monthly = ₹299 + GST) the first time it is needed and remembers it
(`razorpay_plans`). The subscription `quantity` is the number of billed users, and the first charge starts when the free
trial ends. `node scripts/create-razorpay-plan.js` prints the whole mapping (read-only). More users, a bigger plan or a new
add-on apply now; fewer users, a smaller plan or removing an add-on apply from the next cycle. Monthly and annual cannot be
switched on a live subscription (Razorpay limitation).
Every charge writes a payment row with a gap-free GST invoice number (`CIP/26-27/000001`). A lapsed plan makes the
company read-only (HTTP 402 on writes, data stays readable) after `GRACE_DAYS`; Billing stays reachable so it can renew.

Go-live checklist:
1. Create a Razorpay account, put `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` in the env. (`RAZORPAY_PLAN_ID` is no longer used:
   plans are created automatically per price.)
2. In Razorpay Dashboard add a webhook to `https://<your-host>/api/webhooks/razorpay` with events
   `subscription.authenticated|activated|charged|pending|halted|cancelled|completed|paused|resumed` and `refund.processed`; set its secret as `RAZORPAY_WEBHOOK_SECRET`.
3. Set `SELLER_NAME`, `SELLER_GSTIN`, `SELLER_ADDRESS`.
4. Existing installs: run `npm run migrate:platform` and `npm run migrate:tenants`.
5. Test everything in Razorpay **test mode** first. Not yet verified against real Razorpay.

## Email
Set `SMTP_HOST` (+ `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`), `MAIL_FROM` and `APP_URL` (the public address used in links). Without `SMTP_HOST`, emails are not sent: in development they are written to `dev-mail.txt` in the storage folder, and in production only the kind of message is logged.

## Backups and the operator console
- `npm run create-platform-admin -- <email>` (in `apps/api`) creates the superadmin (operator) login or sets a new password; it asks
  for the password at a hidden prompt (or reads `PLATFORM_ADMIN_PASSWORD`; press Enter to generate one). Sign in at `/platform`.
  The first sign-in sets up an authenticator app (TOTP two-factor, required). Lost phone: run the command again with `--reset-2fa`.
  `PLATFORM_REQUIRE_2FA=false` switches the two-factor requirement off (not recommended).
- Daily backup of every active company (encrypted with a key derived from `MASTER_KEY`, 14 days kept, newest 3 always kept):
  `0 2 * * *  cd /path/to/apps/api && node scripts/backup-tenants.js` (settings: `BACKUP_DIR`, `BACKUP_KEEP_DAYS`).
  Each one is checked after it is made and copied to S3 when `BACKUP_S3_BUCKET` is set. **Keep `MASTER_KEY` somewhere safe: without it backups cannot be read.**
  Off-site copies, alerts, quarterly checks and what to do in a breach: `docs/OPERATIONS.md`.
- Restore from the console (takes a safety copy first, rolls back if it fails) or `node scripts/restore-tenant.js <company-code> <file> --yes`.
- Company admins can download all their own data from Company settings (`GET /api/export`, no password hashes).
- Console actions: dashboard (companies, users, MRR, revenue by month, trials ending, overdue payments, backups), companies and health,
  plan and add-ons, subscription status / user limit / trial and paid-until dates by hand, extend trial, suspend/reactivate,
  close (final backup kept 90 days), back up/restore/download, users in any company (edit, deactivate, one-time password reset),
  find a user across all companies, payments across all companies, enter a company as any active user (1 hour, support banner),
  operators (disable/enable), and an activity log of every superadmin action, including every change made while entered into a company.
  Razorpay refunds and payment retries are not done from the console: use the Razorpay dashboard.

## Privacy and compliance
- **Two-step sign-in** (authenticator app, recovery codes) for every user under Your account; an admin can require it of all admins. Sign-ins are logged.
- **Privacy & data** (admin): location notice record, requests and grievances (people can send their own), exports, doctor erasure, retention, audit log, and the AI switch (off until an admin turns it on).
- Bank account, PAN, UAN and ESI numbers are encrypted in the database.
- **UCPMP 2024:** yearly limit of 12 sample packs per drug per doctor (warn or block), brand reminders up to Rs 1,000, yearly report with CSV.
- **GST:** place of supply, drug licence, reverse charge and signatory on invoices, 16-character numbers, credit notes for refunds, e-way bill reminder over Rs 50,000.
- Not done: e-invoice (IRN) and e-way bill generation, PF/ESI/TDS calculation and filing.

## What is not built
See `docs/SCOPE_GAP.md` (compared with the original plan) and `docs/ROADMAP.md`.
