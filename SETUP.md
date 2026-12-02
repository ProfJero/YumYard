# Yum Yard – setup & deployment guide

This covers the new features: **online ordering**, the **customer portal**, **SMS through ProfJero Connect**
(including buying SMS units), and the new **Firestore security rules**.

## What was added

| Area | Where | Notes |
|---|---|---|
| Customer portal | `/customer/` (menu, cart, checkout) and `/customer/track.html` (tracking, order history, profile) | Guest checkout or customer accounts. Delivery or pickup, cash or MoMo. Bookings: table reservation, catering, events, bulk orders. |
| Online Orders (staff) | `online-orders.html` | Live order queue with sound alerts, status workflow (Accept → Preparing → Ready → On the way → Completed), reject/cancel with reason, mark paid, print kitchen ticket, bookings tab, ordering setup (hours, delivery fee, minimum order, payment methods, pause ordering). Completing an order records a sale and deducts stock. |
| SMS Center (admins) | `sms.html` | Balance, **Buy SMS** (packages or custom units via mobile money/card), send single/bulk/personalised/scheduled SMS (typed numbers, opted-in customers, all customers, CSV upload), history, wallet, scheduled messages, automatic notification settings and editable templates, test SMS. |
| Automatic SMS | server | Order received / accepted / ready / on the way / completed / cancelled, admin new-order alerts, booking received/confirmed/declined, optional in-store sale receipts (checkbox on New Sale, button on Sale Details). |
| Server API | `functions/` (Cloudflare Pages Functions) | Keeps the ProfJero API key secret, re-prices every order from the real menu, rate-limits, verifies Firebase sign-in tokens. |
| Security rules | `firestore.rules` | Staff data requires a real staff account; customers only see their own orders; online orders can only be created by the server. |
| Media | `js/cloudinary.js` | Cloudinary is the media store; shared upload helper with type/size checks; optimised images on the customer site. |
| Fixes | various | Logo upload button needed two clicks and stacked listeners; Responsive layout fixes (Settings page was cut off below 1024px; nav sidebar scrolls on short screens), dashboard “Invalid Date” on recent sales, live notification bell, non-staff accounts are signed out of staff pages, mobile nav links aligned with desktop roles. |

## 1. Add the two secrets in Cloudflare Pages

The site is the Cloudflare Pages project **yumyard**. In the Cloudflare dashboard open
**Workers & Pages → yumyard → Settings → Variables and Secrets** and add these as **encrypted secrets**
(for *Production*, and *Preview* if you use preview deployments):

| Name | Value |
|---|---|
| `PROFJERO_API_KEY` | Your **secret** key from ProfJero Connect → API & Integrations (`pk_live_…`). Never put it in front-end code. |
| `FIREBASE_SERVICE_ACCOUNT` | The full JSON of a Firebase service-account key (see below). |

Or from a terminal:

```bash
npx wrangler pages secret put PROFJERO_API_KEY --project-name yumyard
```

```bash
npx wrangler pages secret put FIREBASE_SERVICE_ACCOUNT --project-name yumyard
```

**Creating the service account key:** Firebase console → ⚙ Project settings → **Service accounts** →
**Generate new private key**. Paste the whole downloaded JSON file as the secret value, then delete the file
from your computer. The server uses it only to read the menu/settings and to write orders, bookings and SMS logs.

Optional variables (normally not needed): `FIREBASE_PROJECT_ID` (defaults to `smart-stock-6bb5c`),
`SMS_API_BASE` (defaults to the ProfJero production URL).

> Never set `FIREBASE_AUTH_EMULATOR_HOST` in Cloudflare — it exists only for local testing.

## 2. Publish the Firestore security rules

The new rules close several gaps (for example, anyone could create a Firebase account with the public web key
and, depending on your current rules, read sales or make themselves admin). Review `firestore.rules`, then:

```bash
npx firebase-tools deploy --only firestore:rules --project smart-stock-6bb5c
```

This **replaces** the rules currently in the Firebase console, so do it right after deploying the site.
If you had custom rules for collections not listed in the file, add them first. No composite indexes are required.

## 3. Deploy the site

```bash
npx wrangler pages deploy . --project-name yumyard
```

Wrangler bundles the `functions/` folder automatically. `_routes.json` and `functions/_middleware.js` keep
repository files (functions source, tests, rules, docs) from being served publicly.

After deploying, open `https://<your-domain>/api/health` — it should show `"sms": true, "firestore": true`.

## 4. First-time configuration (in the app, as an admin)

1. **SMS Center → Notifications**: choose your approved **Sender ID** (request one in ProfJero Connect →
   Messaging → Sender IDs if you have none), add admin phone numbers for new-order alerts, review the templates,
   and send a test SMS.
2. **SMS Center → Buy SMS**: top up units if needed. You are sent to the ProfJero checkout and brought back
   automatically; units are credited when payment completes.
3. **Online Orders → Setup**: opening hours and days, delivery fee, free-delivery threshold, minimum order,
   payment methods, MoMo number, address and phone, and the optional announcement banner.
4. Make sure menu items you want online are **Active** and **Available**, and give them an image if you can.
5. Share the customer link: `https://<your-domain>/customer/` (also linked from the staff sidebar).

## Media storage: Cloudinary

All images (menu item photos, the business logo) are stored on **Cloudinary**, not Firebase Storage.
The browser uploads directly to Cloudinary with an **unsigned upload preset**, and only the returned `https://res.cloudinary.com/...`
URL is saved in Firestore (`menu/*.image`, `config/settings.logoUrl`). No Cloudinary secret is used anywhere.

Configuration lives in one file, `js/cloudinary.js`:

| Setting | Value |
|---|---|
| `CLOUDINARY_CLOUD_NAME` | **Must be set** — it is still the placeholder `your-cloud-name`, so uploads show “Image uploads are not set up yet” until you change it. Find it on the Cloudinary dashboard. |
| `CLOUDINARY_UPLOAD_PRESET` | `yumyard` — create it in Cloudinary → Settings → Upload → Upload presets: **Signing mode: Unsigned**, allowed formats `jpg, png, webp, gif`, max file size ~5 MB. |

Uploads go into folders `yumyard/menu` and `yumyard/branding`. The customer site requests resized,
auto-format/auto-quality versions (`f_auto,q_auto,w_…`) so menu photos load fast on phones.
Keep new media features on Cloudinary too (import `uploadImage` / `optimizedImage` from `js/cloudinary.js`).

## How ordering works

1. The customer places an order on `/customer/`. The server re-calculates every price from the menu (prices sent
   by the browser are ignored), checks hours/minimum order/limits, saves it to `onlineOrders`, and texts the
   customer an order code plus a tracking link. Admins get an alert SMS.
2. Staff see it instantly on **Online Orders** (badge in the sidebar, bell on the dashboard, optional sound).
3. Each status change can send the customer an SMS (configurable per status). Customers can also track live.
4. **Completed** records a normal sale (shows in Sales/Reports) and deducts stock, including packaging.

Abuse protection: max 6 orders per IP per 10 minutes, max 3 unconfirmed orders per phone number, max 5 booking
requests per IP per 10 minutes, same-origin checks, input sanitising, and idempotency keys so retries never
double-order or double-send.

## Known limitations / recommendations

- Online payment for food is not included (ProfJero Connect payments only top up SMS units). Customers pay cash
  or MoMo on delivery/pickup and staff mark orders as paid.
- The existing login lockout (5 failed attempts) is enforced in the browser, so a determined attacker can bypass
  it; Firebase Auth's own throttling still applies. Moving staff creation/lockout to the server would be the next step.
- Username login needs public lookup of `usernames/{name}` → email (single documents only; listing is blocked).
- Staff-entered text (menu names etc.) is still inserted as HTML on older pages; only staff can edit it, but
  escaping it everywhere would be a good follow-up.
- Content-Security-Policy is not enabled because the pages rely on the Tailwind Play CDN and inline scripts.
  Building Tailwind at deploy time would allow a strict CSP.

## Tests

See `tests/README.md`. In short: security-rules tests, API integration tests against the real Pages Functions,
browser end-to-end tests (customer on a phone, staff on a desktop) and a responsive sweep of every page at
12 screen sizes, all running against the Firebase emulators and a ProfJero mock.
