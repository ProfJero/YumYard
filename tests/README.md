# Yum Yard tests

Everything runs locally against the **Firebase emulators** (real security rules, real Firestore/Auth behaviour),
the **real Cloudflare Pages Functions** (via `wrangler pages dev`) and a **ProfJero Connect mock** that follows the
public API docs (auth, idempotency, 402, personalisation, scheduling, payments + checkout redirect).
No real SMS are sent and no real money is charged.

## One-time install

```bash
cd tests && npm install && npx playwright install chromium
```

Java 11+ is needed for the Firestore emulator.

## Run

Terminal 1 – emulators (from `tests/`):

```bash
npm run emulators
```

Terminal 2 – mock services + local site/API on http://127.0.0.1:8788:

```bash
npm run stack
```

Terminal 3 – the suites:

```bash
npm test
```

Or individually: `npm run test:rules`, `npm run test:api`, `npm run test:e2e`, `npm run test:responsive`.

## What is covered

| Suite | What it checks |
|---|---|
| `rules.test.mjs` | Firestore rules: anonymous/non-staff lockout, no self-promotion to admin, first-admin bootstrap, staff vs admin permissions, disabled staff, customers only see their own orders, clients can't create orders, field whitelists. |
| `api.test.mjs` | Ordering (server re-pricing, free delivery, duplicates, validation, sanitising, CSRF, per-IP and per-phone limits, closed/paused store), tracking, cancelling, staff SMS notifications (roles, templates, idempotency), forged tokens, SMS admin API (roles, bulk/personalised send, scheduling/cancel, top-up checkout), sale receipts, bookings, blocked repository files. |
| `e2e.test.mjs` | Real browser: guest orders on a phone → staff process it through every status on desktop → customer SMS at each step → sale recorded + stock deducted; buying SMS units; bulk SMS; editing templates; in-store sale with SMS receipt; booking confirmation; customer account sign-up, live order history, cancel; customers and staff blocked from pages they shouldn't see. |
| `responsive.mjs` | Every page at 320, 360, 375, 390, 414, 768, 820, 1024, 1280, 1366, 1440 and 1920 px wide: no horizontal overflow, no content cut off, no JavaScript errors. Screenshots go to `output/shots/`. |

`node contact-sheet.mjs 390` builds a single review image of all screenshots at one width.
