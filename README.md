# NextPay sandbox

Run with Node 22.18 or later. Install with `npm ci` and start with `npm run dev`. Open http://localhost:3001. For a production-mode local build, use `npm run build` followed by `npm start`.

## Try a payment

### Public hostname and MongoDB

Set these server environment variables on your host. Locally, use the project’s `.env.local`.

    NEXTPAY_PUBLIC_ORIGIN=https://your-nextpay-domain.example
    MONGODB_URI=<private MongoDB Atlas or replica-set connection string>
    MONGODB_DB=nextpay

Use the exact external HTTPS origin, including any non-default port. The app uses this origin behind a proxy and sets Secure session cookies. For local HTTP development leave the origin unset. Localhost, 127.0.0.1 and IPv6 loopback work with matching ports.

MongoDB takes precedence over the SQL store when its URI is set. Use a dedicated database, a database-scoped user, TLS and backups. Multi-document transactions require Atlas, a replica set, or a sharded cluster. A configured MongoDB connection failure stops the request. For an existing workspace, back up the source and stop all NextPay writers before switching. From the machine holding the existing data, set the Mongo variables and run `npm run migrate:mongo` before starting the app. The offline MVP importer requires empty NextPay collections and retains workspace IDs, password verifiers, API key hashes, payment records, ledger postings and retry responses. Check the printed counts, start the app and sign in with the existing account. Keep the source backup until verification is complete.

Run `npm run test:mongo` for isolated replica-set tests. Its first run downloads a MongoDB binary. Payments remain sandbox simulations.

1. Open Payment links or Invoices. Give the checkout a description and an INR amount.
2. Open the checkout in a separate tab. Its URL can be copied and opened by another browser that can reach this server. Choose a success or decline simulation. Successful checkouts are single-use.
3. Return to the dashboard and refresh. Find the payment in Transactions, issue a full refund, and inspect Refunds and net collection totals.

Create an account on the sign-in screen. Register from the browser holding your previous sandbox cookie to keep its workspace. Sign in with the same email and password to reopen it later. Sessions expire after seven days. Signing in again or signing out invalidates the previous session. Merchant settings, transactions, invoices, links, keys and events persist on the server. The default embedded PostgreSQL engine (PGlite) stores data in `.nextpay/` and supports one application process. Set `DATABASE_URL` in `.env.local` to use a dedicated PostgreSQL database instead. The app creates its tables on first use.

## Payment API

### Admin portal

Sign in to the intended administrator account and copy its workspace ID from Settings. Set `NEXTPAY_ADMIN_IDS` in the server's `.env.local` to that ID and restart NextPay. Separate multiple IDs with commas. Visit http://localhost:3001/admin or open the portal from Settings. Remove an ID and restart to revoke access. The portal provides read-only sandbox metrics and the latest 50 payment, refund and webhook records across merchants.

Generate a test key in API keys and copy it when shown. The database retains its hash. Revocation takes effect on subsequent requests. Substitute the generated key for YOUR_KEY.

```sh
curl http://localhost:3001/api/payments -H 'Content-Type: application/json' \
  -H 'Authorization: Bearer YOUR_KEY' -H 'Idempotency-Key: order-0001' \
  -d '{"amount":249900,"currency":"INR","reference":"order-0001"}'
```

### External website checkout popup (`/sdk/checkout.js`)

1. **Create an order from your backend** (never expose `np_test_...` in the browser):

```sh
curl -X POST https://nextpay-theta.vercel.app/api/payments \
  -H 'Content-Type: application/json' \
  -H 'Authorization: Bearer YOUR_KEY' \
  -H 'Idempotency-Key: order-102' \
  -d '{"mode":"checkout","amount":10200,"currency":"INR","reference":"Order #102","allowed_origin":"https://your-store.example"}'
```

Response includes `order_id`, `public_key` (`pk_test_...`), `session_token` (15-minute signed token), `expires_at`, `checkoutUrl`, and `embedUrl`.

2. **Load the NextPay Checkout SDK and open the modal popup** on your website:

```html
<script src="https://nextpay-theta.vercel.app/sdk/checkout.js"></script>
<script>
  const nextpay = new NextPay({
    key: order.public_key,
    order_id: order.order_id,
    session_token: order.session_token,
    name: "My Store",
    description: "Order #102",
    prefill: { name: "Customer Name", email: "customer@example.com", contact: "9999999999" },
    handler: async function (response) {
      await fetch("/api/verify-payment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(response)
      });
    },
    modal: { ondismiss: function () {} }
  });
  nextpay.open();
</script>
```

3. **Verify the payment on your backend** (never trust frontend callbacks alone):

```sh
curl "https://nextpay-theta.vercel.app/api/payments?order_id=ORDER_ID&payment_id=PAYMENT_ID" \
  -H 'Authorization: Bearer YOUR_KEY'
```

4. **React / Next.js integration example**: Load `https://nextpay-theta.vercel.app/sdk/checkout.js` with `next/script` (`strategy="afterInteractive"`), fetch `order_id`, `public_key`, and `session_token` from your server route, then instantiate `new window.NextPay({ ... }).open()` in your Pay Now click handler and verify via `GET /api/payments` on your backend.

5. **Allowed embedding origins**: By default `/checkout/*` allows `https:` and loopback origins while `/`, `/login`, `/admin/*`, and `/api/*` send `X-Frame-Options: DENY` and `frame-ancestors 'none'`. Set `NEXTPAY_ALLOWED_ORIGINS` (comma-separated origins) to lock checkout embedding to specific merchant domains, and `NEXTPAY_CHECKOUT_SECRET` to pin the session-token signing secret across deployments.

Amounts are integer paise. Matching retries return the recorded payment. Conflicting reuse returns 409. Capture and refund each post a balanced debit/credit pair in the same database transaction as the payment update and idempotency record.

## Webhooks

Register `sandbox://inbox` in Webhooks before creating payments to see automatic local delivery. For multiple stores, the operator sets the server secret `NEXTPAY_WEBHOOK_RECEIVERS` to a JSON object mapping each workspace ID to its HTTPS receiver and unique signing secret, e.g. `{"WORKSPACE_ID":{"url":"https://shop.example/hooks/nextpay","secret":"REPLACE_WITH_RANDOM_SECRET"}}`. The merchant then registers that exact URL in Webhooks. Existing single-receiver configurations using `NEXTPAY_WEBHOOK_URL` and `NEXTPAY_WEBHOOK_SECRET` remain supported.

Capture, pending, decline and refund notifications are queued in the payment transaction. NextPay starts a delivery pass after payment/refund responses. A failed delivery becomes eligible again after exponential backoff, capped at one hour. Automatic delivery stops after eight failed attempts. The dashboard supports manual retry. Set a strong random `CRON_SECRET` on Vercel and redeploy to enable the included daily recovery sweep. For faster idle retries or higher volume, schedule an authenticated GET to `/api/internal/webhooks` every minute with `Authorization: Bearer <CRON_SECRET>`. A pass handles up to 12 due events. Delivery is at least once.

### Accept NextPay checkout on another website

From your **store backend**, create an order with your secret test key. The amount is integer paise. Reuse the same idempotency key when retrying the same order.

```sh
curl -X POST "$NEXTPAY_ORIGIN/api/orders" \
  -H "Authorization: Bearer $NEXTPAY_KEY" -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: cart-482' \
  -d '{"amount":49900,"currency":"INR","reference":"cart-482"}'
```

Save the returned `order_id` against your cart and redirect the shopper to `checkout_url`. For a manual sale, open Payment links or Invoices and choose **Copy checkout link**. To reconcile, call `GET /api/orders?order_id=ORDER_ID` with the same merchant bearer credentials, and check `verified`, amount and currency.

On your receiver, verify the hex HMAC-SHA256 of the exact raw request body against `X-NextPay-Signature` before parsing it. The signed JSON includes `id`, `type`, `merchant_id`, `order_id`, `payment_id`, `amount`, `currency` and `sandbox`. Match your merchant, stored order, expected amount and currency. For `payment.captured`, atomically record the unique event ID and mark the local order paid. Return 2xx for a successful commit or an already-processed event. A sandbox notification should only fulfill a test order.

## Scope and checks

Checkout simulates payment outcomes. All stored records, ledger postings, key checks and reports operate on the sandbox database. Invoices are payable records with shareable checkout URLs. The app collects no card or bank credentials and moves no funds. Live acquiring, account recovery, invoice emailing, tax documents and regulatory approval are outside this build.

Run `npm test` for database-backed workflow checks and `npm run build` for compilation and TypeScript checks.
