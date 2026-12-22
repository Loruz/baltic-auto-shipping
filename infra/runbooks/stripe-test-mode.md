# Stripe in test mode (local)

Deposits through real Stripe Checkout with test money (plan §4.3, §6 "Payments"). No real money
moves. The rest of the site can stay on its stand-ins, or use the real BidManager.

## One-time setup

1. In the Stripe Dashboard, switch to **test mode** (or a sandbox) and copy the secret key
   (`sk_test_…`). In **Settings → Payment methods**, turn on **Bank transfers** (EUR).
2. Install the Stripe CLI and sign in: `stripe login`.
3. In `.env`:
   ```
   PAYMENT_PROVIDER=stripe
   STRIPE_SECRET_KEY=sk_test_...
   STRIPE_WEBHOOK_SECRET=whsec_...   # printed by the next step
   ```
   The app refuses a live key (`sk_live_…`) unless `APP_ENV=production`.

## Each session

1. `stripe listen --forward-to localhost:3000/api/webhooks/stripe`. Keep it running. It prints the
   `whsec_…` secret; it stays the same for your CLI login.
2. `pnpm dev` (web and worker).

## What to try

| Step                    | How                                                                                                                      | Expect                                                                                                                     |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| Card deposit            | Pick a limit, pay with `4242 4242 4242 4242`, any future date, any CVC                                                   | Back on the account page; the limit appears within seconds; with real BidManager, the customer's total limit there matches |
| Declined card           | `4000 0000 0000 0002`                                                                                                    | Stripe shows the error; nothing is granted                                                                                 |
| Bank transfer           | Choose bank transfer in Checkout                                                                                         | Account page: "waiting for your transfer", with a **Transfer details** link to Stripe's IBAN page                          |
| Transfer arrives        | Dashboard → the customer → Cash balance → **Fund cash balance (test only)** with the exact EUR amount (or the API below) | Stripe applies it to the payment; the deposit succeeds and the limit is granted                                            |
| Unmatched transfer      | Fund a customer who has no deposit waiting                                                                               | The broker gets an "Unmatched bank transfer" alert                                                                         |
| Refund from /admin      | Deposits → the deposit → Refund                                                                                          | BidManager is lowered first; then a refund appears in Stripe with `initiated_by=platform`                                  |
| Refund in the Dashboard | Refund the payment in Stripe directly                                                                                    | The limit is reduced and the broker gets a "Refund made in the Stripe dashboard" alert                                     |

Failed events stay in `stripe_events` with their error and are retried by the worker's
`stripe.process` job every minute.

Funding through the API instead of the Dashboard (amount in euro cents):

```
curl https://api.stripe.com/v1/test_helpers/customers/cus_.../fund_cash_balance \
  -u "sk_test_...:" -d amount=96900 -d currency=eur
```
