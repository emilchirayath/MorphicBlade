# MORPHICBLADE

## Open the store

1. Extract the entire ZIP. On Windows, open the **Morphicblade** folder and double-click **Start-Morphicblade.cmd**. It requires [Node.js](https://nodejs.org/) 24.7 or newer. There are no npm packages to install. On macOS or Linux, run `node server.mjs` from the same folder.
2. Keep the terminal open and visit [the storefront](http://127.0.0.1:4177/). The server fills in the shared header, drawers and product data when you open a page. Opening an HTML template directly will leave its placeholders unfilled.
3. Select **Explore ELYTRA** to open the spiral. Scroll, swipe or use the arrow keys to change frames. Click the front frame or the collection label for that frame’s page. Select **Products** for the whole catalogue, or the logo for Home. The bag follows you between pages in the same tab.
4. Press Ctrl+C in the terminal to stop the server.

The homepage portrait is a separate asset. Place your original `f1.png` beside `index.html` or in `images/`. Until then, the portrait area stays blank. The original Tailwind styles, web fonts and 3D library require internet access.

**Updating an earlier version?** Stop the old server. Back up its private `data` folder, custom artwork and any edits. Extract this version into a fresh folder and copy your existing `data` folder and `f1.png` into it beside `server.mjs`. If you already use `MB_DATA_DIR`, keep that setting. Your existing database and credentials stay in your private folder. The old address `/morphicblade-v2.html` still opens Home.

## Edit the store

| What you want to change | File |
| --- | --- |
| Home and its Explore link | `index.html` |
| Featured collection title, frame selection and order | `collection.json` |
| Spiral page layout and 3D interaction | `spiral.html` and `js/spiral.js` |
| Full catalogue layout and product cards | `products.html` and `partials/card.html` |
| Frame names, prices, images, tints and descriptions | `products.json` |
| Layout for one frame | `products/elytra-01.html` through `products/elytra-06.html` |
| Shared header and drawers | `partials/header.html`, `partials/account.html`, `partials/bag.html` and `partials/filter.html` |
| Shared styling | `css/style.css` and `css/account.css` |

### Feature a new collection

Edit `collection.json`, save and refresh Home or the spiral. For example, the following selection puts frame 4 first and frame 2 second.

```json
{
  "name": "ELYTRA",
  "productIds": ["elytra-04", "elytra-02"]
}
```

Use at least one ID from `products.json` and list each featured frame once. **Products** continues to show the entire catalogue. The title on Home follows the collection name. A running server keeps the last valid collection if an edit is incomplete. Check the terminal for errors.

### Replace the sample frames

All six sample frames currently cost **₹2,000 each**. Change a frame's `name`, `price` (whole rupees), `image`, `description`, `materials`, `uv`, `shape` and `tints` in `products.json`. The first tint is the default. The original filter groups are Shield (shield, rimless), Wrap (wrap, angular) and Oval (oval, slim).

Put a photo in `images/` and set the field to `"image": "images/elytra-01.webp"`. Use a filename without spaces and a WebP, PNG, JPG, JPEG or AVIF extension. A blank value keeps the original illustration. The catalogue, detail page, bag and order history use the photo. The 3D spiral uses the existing shape and tint models. A device without WebGL gets the photo or illustration.

**Restart after editing `products.json`**, then refresh the page. The storefront and checkout read the same prices. Save and refresh for changes to HTML, CSS, JavaScript and `collection.json`.

### Add a product

1. Duplicate an entry in the `products` list in `products.json`. Give it a new unique `id` using lowercase letters, digits and hyphens. Keep IDs stable once products are published, as they identify product links and saved orders.
2. Restart the server. For example, an ID of `frame-07` automatically gets a catalogue card and the page `/products/frame-07.html`.
3. To give that item a custom layout, copy `partials/product.html` to `products/frame-07.html` and edit the copy. Preserve the shared fields such as `{{header}}`, `{{name}}`, `{{formattedPrice}}`, `{{drawers}}` and `{{scripts}}`. Each of the six sample items already has its own copy.
4. To feature it on the spiral, include the ID in `collection.json`.

## Payments and accounts

Payments start disabled until you configure your own Razorpay account. No payment keys or bank details are included.

## Test INR checkout

1. Start the store once to create the private `data` folder, then stop the server.
2. In the [Razorpay Dashboard](https://dashboard.razorpay.com/), select Test Mode and generate [test API keys](https://razorpay.com/docs/payments/dashboard/account-settings/api-keys/). Use automatic capture for this checkout.
3. Copy `razorpay.example.json` to `data/razorpay.json`. In your private copy, enter your test Key ID in `keyId` and test Key Secret in `keySecret`. Leave `webhookSecret` empty for local testing and keep `live` set to `false`. Do not share this file. If you set `MB_DATA_DIR`, use that directory instead of `data`.
4. Restart the store. The terminal should show **Razorpay mode: test**. Add two frames and check that the bag and Razorpay both show ₹4,000. Use [Razorpay's test payment instructions](https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps/) and test a cancellation as well as a success.
5. A cancelled checkout leaves the bag unchanged. A captured test payment shows a test receipt in Account. Test receipts stay separate from live orders. Unpaid demo orders from earlier versions remain in the database and are excluded from paid history.

If the payment is pending, check Order History and the payment in the Dashboard before trying again. The server checks a payment signature and confirms the captured amount, currency and order ID with Razorpay. It also accepts signed payment notifications if a customer closes the tab. Retrying the same payment confirmation does not create duplicate receipts.

## Receive live payments in your bank account

1. Complete Razorpay merchant activation and KYC. Register and verify the bank account where you want [settlements](https://razorpay.com/docs/payments/settlements/). The merchant account behind your live keys determines where funds go. Razorpay settles funds after deductions on the schedule shown in your dashboard.
2. Host this Node server behind HTTPS with private, persistent storage. Set `PUBLIC_ORIGIN` to your exact HTTPS origin without a trailing slash and forward the original Host header. A static HTML upload cannot handle payments.
3. In Razorpay Live Mode, configure automatic payment capture. Add a [webhook](https://razorpay.com/docs/webhooks/setup-edit-payments/) at `https://your-domain.example/api/razorpay/webhook`, replacing the example domain with your own. Select `payment.captured` and `order.paid`. Choose a separate random webhook secret. The URL must be publicly reachable and the proxy must pass through the raw body and signature header.
4. On the hosted server, set `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` and `RAZORPAY_LIVE=true` using the host's private secrets manager. Use the live key pair and the webhook secret from step 3. Alternatively, use the private JSON file with matching `keyId`, `keySecret`, `webhookSecret` and `live` set to `true`. Environment credentials take precedence. Keep secrets out of HTML, chat, version control and shared archives.
5. Restart and verify that the server shows **Razorpay mode: live**. Reconcile captured transactions against your dashboard. Live payments are disabled without an HTTPS origin, live keys, a separate webhook secret and explicit live mode.

## Try the account drawer

- Click **Account**, enter your email and a password of at least 8 characters, then click **Continue**. This creates an account for a new address or checks the password for an existing account.
- The drawer derives your name from the part before the @ sign. For example, alex.smith+shop@example.com becomes **Alex Smith**. Dots, underscores and dashes separate words. Your full email appears below the name.
- Under **Products**, add a frame, then open **Bag**. Checkout while signed out will ask you to sign in and return you to your bag for review. Select **Checkout** to pay.
- After confirmation, click **Done**, then **Account**. The drawer shows your latest receipt first. Each receipt includes the date, reference, frames, tints, quantities, line prices and total.
- Sign out and sign in again to retrieve your orders. A different customer sees their own history. A session expires after seven days.

## Enable Continue With Google

Email and password work immediately. Google requires the store owner's OAuth credentials. The ZIP contains no credentials.

1. Start the store once to create the private `data` folder, then stop it with Ctrl+C.
2. In [Google Cloud](https://console.cloud.google.com/auth/clients), set up the consent screen and create an OAuth client of type **Web application**. If your project is in testing, add the Google accounts you plan to test with to its test users.
3. Add `http://127.0.0.1:4177/api/google/callback` under **Authorized redirect URIs**. For a hosted store, use your exact HTTPS origin followed by `/api/google/callback`.
4. Download the client JSON when creating the client. Save it as `google-client.json` in the private `data` folder. Keep the file private and out of any ZIP or source repository you share. Never paste it into chat.
5. Restart the store, open [the local storefront](http://127.0.0.1:4177/), then choose **Account** and **Continue With Google**.

If you use `MB_DATA_DIR`, place the file in that directory. As an alternative, set both `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` as server environment variables. These take precedence over the file. If Google reports a redirect mismatch, check that the port, host and path match your client settings exactly. See [Google's setup guide](https://developers.google.com/identity/openid-connect/openid-connect).

Google sign-in uses a verified email and Google's stable account identifier. If an email already has a store password, keep using that password. The store doesn't automatically link the two sign-in methods.

## Data and limits

The store records INR payments captured through this integration. It does not collect delivery addresses, arrange shipping, calculate additional tax or shipping charges, issue refunds, sync later refund events, send email or provide password recovery. Confirm your fulfilment process before accepting live orders.

Keep the private `data` folder created by the server. It holds the SQLite database with account records, Argon2id password hashes, sessions and receipts. Stop the server before copying this folder for backup. Never include it in a public download or static hosting directory. Use the same data folder when updating the store. To store it elsewhere, set `MB_DATA_DIR` to a private, writable directory before starting the server.

## For the developer

Run `node --test shop.test.mjs` to check the pages, assets, collection edits, accounts and orders. The included tests use the sample catalogue, isolated databases and simulated payment and Google providers.

The server listens on the local machine only. The default port is 4177. Set `PORT` to use another port. Setting `PUBLIC_ORIGIN` enables Secure cookies and checks browser requests against that origin. Apply per-client rate limits at the proxy. The built-in IP limit sees the proxy address. Plan for email verification and recovery before a public launch.

