# Roadmap (decisions made: pharma MR teams, India/Razorpay, per-user monthly pricing, core modules first)

Done (v0.1, `apps/api`): platform DB, tenant template v1, company provisioning with per-company DB user,
login by company code, branding + logo, products CSV/XLSX import, detailing uploads, users + seats,
doctors with hierarchy visibility, subscription read-only guard, 14 API tests + a browser end-to-end test.

Next, in order:
1. (done in v0.2) Web admin app: signup, themed login, overview, products + import, detailing, team, settings.
2. (done in v0.4) Field endpoints and web screens: visits, attendance + GPS distance, targets, expenses & leave approvals. 
3. (done in v0.5) Email verification, password reset, doctor/chemist/user/target import, holidays screen. Admin 2FA done (any user can turn it on).
4. (done in v0.3, tested against a fake Razorpay only) Razorpay Subscriptions, webhooks, GST invoices, seat changes. Still to do: trial-ending emails, test with real Razorpay test keys.
5. (done in v0.7) Every original module on the web: planning, RCPA, campaigns, handover, reports and live map, stock, GST invoices, payments, secondary sales, HR and payslips, notifications, AI assistant. 88 API tests and 7 browser tests.
6. Mobile app (Expo) resolving the company at login; dynamic branding; offline DCR queue.
7. (done in v0.6) Per-company encrypted backups + restore + data export. Since then: S3 copies of backups, company-side audit log, health alerts. Still to do: uploads in S3, background jobs.
8. (done in v0.6) Platform operator console. Still to do: migrate Milarch in as a company (import from Cipher2.0).

Full comparison with the original plan: `docs/SCOPE_GAP.md`.
