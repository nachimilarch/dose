# Browser end-to-end test

Drives the real app: sign up, branding + logo, product import, detailing upload, team, role-limited
view, live re-theming on the login page, and a mobile-width overflow check.

1. Build the web app (`npm run build` in `apps/web`) and start the API against a clean platform database
   (the API serves `apps/web/dist`). The test creates a company called "Aarogya Pharma" (code `aarogya-pharma`),
   so delete that company between runs.
2. `npm i --no-save playwright-core` then `PW_CHROMIUM=/path/to/chrome BASE_URL=http://localhost:8100 node e2e/e2e.mjs`

## Field screens
`e2e-field.mjs` seeds a company through the API, then drives a rep (visit, clock in/out, expense, leave) and their manager (approvals, target) in a real browser, plus a phone-width check. Run it against the API with the built web app, same as the others.

## Other browser tests
`e2e-import.mjs` (imports), `e2e-account.mjs` (verification and reset; set `API_LOG` to the API's log file), `e2e-platform.mjs` (operator console; needs an operator login),
`e2e-billing.mjs` (needs `mock-razorpay.mjs` and the Razorpay variables), and `e2e-modules.mjs` (planning, RCPA, campaigns, stock, invoices, payments, HR and payslips, notifications, reports).
Each signs up its own company, so restart the API between runs (login is rate limited per address).
