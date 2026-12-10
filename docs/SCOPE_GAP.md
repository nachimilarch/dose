# Built vs. the original plan: what is done and what is left

Compared against `CIPHER_SAAS_PLAN.md` (phases 0–7 and the module list in section 1) and the decisions made since
(pharma MR teams and distributors, India + Razorpay, per-user plans (Starter ₹299, Growth ₹499, Enterprise ₹799 per user per month + GST; Billing and Payslips ₹99-per-user add-ons, included in Enterprise; 30-day free trial; see README "Pricing and billing"), core modules first, web before mobile).
Status as of every original module being built on the web (v0.7). Mobile is next.

## Phase by phase

| Phase | Plan | Status |
|---|---|---|
| 0 Safety net | Rotate exposed passwords, staging, smoke tests | **Yours to do** (Cipher2.0 side). Rotate the secrets in `OFFBOARDING_HANDOFF.md`. This new codebase has its own automated tests. |
| 1 Tenant foundation | Platform DB, DB per company, resolver, versioned migrations, per-company branding | **Done.** Cross-company isolation is tested. Not done: realtime (Socket.IO), S3 file storage (files are on local disk), Milarch adopted as company #1. |
| 2 Signup and onboarding | Self-serve signup, email verification, provisioning, setup wizard | **Done** (signup, link-based email verification, automatic provisioning, "set up your company" checklist). Not done: phone/OTP verification, a guided prompt for GST/address/bank details (they are in Company settings). |
| 3 Plans and payments | Razorpay Subscriptions, webhooks, GST invoices, seats, grace + read-only | **Built, tested against a fake Razorpay only.** Not done: trial-ending reminder emails, tiers (one plan), tested with real keys. |
| 4 Customer data upload | Templates + CSV/XLSX for users, doctors, chemists, products, targets, dues/stock; preview, fix, commit | **Done** for users, doctors, chemists, products, targets (preview, row errors, one-transaction commit, history). Not done: customers and opening stock, background job queue (imports run in the request, capped at a few thousand rows; users capped at 100). |
| 5 Hardening | Rate limits, helmet, CORS, audit log, password reset, 2FA, export + deletion, monitoring, backups | **Mostly done:** rate limits, helmet, strict CORS, password reset and change (signs out other devices), operator audit log, per-company encrypted backups + restore, company data export. Not done: admin 2FA, a company-side audit log of admin actions, self-serve account deletion (operator can close a company), error/uptime monitoring, off-site backup copies (S3). |
| 6 Mobile + rollout | One app, company chosen at login, dynamic branding, offline | **Not started** (deliberately: web first). Milarch cut-over also not done. |
| 7 Platform admin | Companies, plan, suspend, impersonate with audit, support | **Done (basic):** company list and health, plan/trial, suspend/reactivate, close, back up/restore/download, enter as admin with a visible banner, activity log. Not done: usage metering, support ticket tooling, marketing site, referral offer, public docs. |

## The original app's modules

| Module in Cipher2.0 | In DOSE |
|---|---|
| Doctor call flow (plan → detail → geofence → report) | **Built**, same as Cipher2.0: day plan with Reported/Pending, full-screen detailing by speciality, clinic pinned on first visit, report only within the company radius (default 100 m, checked on the server), reset of a wrong pin |
| GPS attendance and tracking | **Built**: clock in/out, pings, distance, live team view, day route. The map is a plain plot with a "Open in Maps" link per person (no map tiles, nothing sent to third parties) |
| Targets, secondary sales | **Built**: monthly targets with import; secondary sales entry updates target progress |
| Detailing, products | **Built** |
| Expenses, leaves, holidays | **Built**, plus leave balance and attendance correction requests |
| Users, hierarchy L1/L2/L3 | **Built** (many managers per person, seat limits, import) |
| Call/tour planning | **Built** (call plan per day, monthly tour plan with manager approval) |
| RCPA, campaigns | **Built** (RCPA against today's plan with market share and summary; campaigns with per-rep coverage) |
| Stock, purchases | **Built** (batch-wise, expiry, stock correction). **Not built:** import of opening stock and of customers |
| Invoicing, GST, credit/debit notes | **Built** (PTS/PTR/MRP, intra/inter-state split, financial-year numbering, cancellation, printable). Printing is the browser's Save as PDF, not a server-made PDF |
| Payments, dues, approvals | **Built** (record, approve, over-payment guard, ageing, customer statement) |
| Payslips, HR | **Built** (salary structure, daily and ex-station allowance, loss of pay, arrears/deductions, professional tax setting, frozen issued payslips, employee view). **Not built:** salary import from a file, PF/ESI/TDS, bank-transfer file |
| Compliance grades, reports, exports | **Built** (visits, attendance, expenses, RCPA, team summary, compliance, GST register, sales and stock reports; all as CSV) |
| Offboarding / reassignment | **Built** (preview, then move doctors, chemists, targets and reports in one step; history kept) |
| AI assistant | **Built**, off until you set `ANTHROPIC_API_KEY`; answers only from the caller's own or team's numbers; daily limit per person. The original's learned territory memory and doctor recommendations are not carried over |
| Push notifications | **Built on the server** (inbox, announcements, reminders, Expo push to registered devices). Nothing registers a device until the mobile app exists |
| WhatsApp nudges | **Not wired.** A sender for Meta templates exists but no job calls it: it needs a number and approved templates from you |
| HRMS (PHP), WhatsApp/Instagram agent | Out of scope by decision |

## Not verified against the real thing
Everything is tested against MariaDB, mock Razorpay, a mock Expo server and a mock Anthropic server, and in a real browser.
Not yet exercised: real Razorpay, MySQL 8, real Expo/WhatsApp/Anthropic calls, real GST filing use of the register
(check the figures with your accountant before relying on them), and any load beyond a few companies.

## What is left, in the order I would do it
1. **Mobile app (Expo)** with company-at-login, branding, offline visit queue, GPS and push registration. This is where reps actually work.
2. **Real Razorpay test run** (plan, keys, webhook), then trial-ending emails.
3. **Production readiness:** S3 for files and backups, scheduled backups and reminders on the server (cron lines are in the README), monitoring, admin 2FA, company-side audit log.
4. **Gaps listed above:** import for customers/opening stock/salaries, PF/ESI/TDS, WhatsApp wiring, server-side PDF, map tiles.
5. **Milarch migration** into the new system, then retire the old stack.

## Needs a decision or action from you
- Razorpay account, live/test keys, plan and webhook; seller GSTIN and registered address for invoices.
- An SMTP provider (otherwise verification and reset emails are only logged), `APP_URL`, and a cron entry for the daily backup.
- Create your operator login: `npm run create-platform-admin <email>` then open `/platform`.
- Rotate the secrets exposed in `OFFBOARDING_HANDOFF.md`.
