# BidManager public API: notes for automatic customer accounts

Read from the published spec on 2026-12-10 (https://api.bidmanager.io/api/public/v1/docs/). No API calls were made. An API key exists; it must live only in `.env` / the server's secrets, never in the repo (the repo is public).

## What it offers

- Auth: `Authorization: Bearer <key>` on every operation. Base path `/api/public/v1`.
- Customers: `GET /customers`, `POST /customers`, `PUT /customers/{id}`, `DELETE /customers/{id}` (soft delete), `PUT /customers/{id}/accounts/{accountId}/assign` and `/unassign`.
- Read only: `GET /accounts` (the broker's Copart/IAAI logins), `GET /bids/customer/{customerId}`, `GET /bids/invoice/{invoiceId}`, `GET /invoices`, `GET /transactions`, `GET /brokers`, `GET /vehicles`, `POST /vehicles/batch`.
- `POST /customers` needs only `name`. Optional: `email`, `phoneNumber`, `address`, `permissions`, `bidLimits` (per lot, total of active lots, count of active lots; global, per auction, per region), `calculatorSettings`. Returns `{ customer }` with `_id` and `code`.

## Possible flow

1. ID check passed and plan bought → `POST /customers` with name, email, phone and `bidLimits` from the plan. Save `_id` on `customer_profiles`.
2. Assign one of the broker's auction accounts (`assign`).
3. Buying power changes → `PUT /customers/{id}` with new `bidLimits`. Account closed → `DELETE`.
4. Read the customer's bids with `GET /bids/customer/{id}` (polling; no webhooks).

## Questions for BidManager support

1. How does a customer created through the API sign in? Is there an invitation email, a password set-up link, or is the `code` field used for this?
2. Is `email` unique? What happens if we create a customer with an email that already exists? Is there a way to find a customer by email or by our own ID, so a retried request cannot create a duplicate?
3. Which currency are the `bidLimits` amounts in? Does `null` mean "no limit"?
4. Does `PUT /customers/{id}` replace the whole customer, or only the fields we send? Does sending `bidLimits` replace all limits, including per-auction and per-region ones?
5. Can bids be placed through the API (for example by broker staff on a customer's behalf), or only in the BidManager web and mobile apps?
6. Are there webhooks or events for new bids, won lots and invoices? If not, what polling rate is allowed?
7. What are the rate limits, and what error is returned when we go over them?
8. Does the API key expire, and can it be limited to some operations (for example no access to `GET /accounts`, which returns account holders' personal data)?
9. Is there a test or sandbox environment where we can create customers without touching real auction accounts?
10. Can one auction account be assigned to many customers at once, and is there a limit?

## Added 2026-12-11 (plan v3)

Read again from the published spec. No API calls were made.

- **Wins are invoices.** A bid record (`GET /bids/customer/{id}`) has no won/lost status: only amount, lot number, provider, region, `type` (PREBID, BID), `auctionPhase` (VIRTUAL, LIVE), app and capture time. A win appears in `GET /invoices` with `wonByCustomerId`, `lotNumber`, `vin`, `bid`, `total`, `due`, `dueDate`, `open`, `canceled`, `status`, `type` (LOT, DEPOSIT…) and the lot and vehicle data.
- `GET /invoices` filters: `startDate`, `endDate`, `open`, `lotNumber`, `vin`, `id`; up to 100 per page.
- **On/off switch:** `permissions.active`. Also `permissions.financialDetails` (show invoice totals to the customer).
- **Limits:** `bidLimits.perLotAmountLimit`, `activeLotsAmountLimit`, `activeLotsCountLimit`, with `providers` overrides that fully replace the global limits, and per-region overrides (US, CA) inside a provider.
- **No search by email** on `GET /customers` (only `id`), so our customer ID must be saved straight after creation.

Extra questions for BidManager support (plan v3 §10, E1–E6):

11. Does "active lots" (`activeLotsAmountLimit`, `activeLotsCountLimit`) include won lots whose invoice is still open?
12. What are the possible values of invoice `status` and `type`? How does a cancelled or relisted win look?
13. What is the exact JSON path for region overrides (for example `providers.COPART.regions.CA`)?
14. ~~Deep link formats~~ Answered 2026-12-11: sign-in `https://bidmanager.io/app/login/<code>`, lot `https://bidmanager.io/app/lot/COPART/USA/73743486`. Still to check: the IAAI lot link (`IAAI` as the provider name?).
15. What are the rate limits for `GET /bids/customer/{id}` and `GET /invoices` if we poll every 5 minutes?

## Answers (from the developer and broker, 2026-12-18)

**1. Sign-in.** Today the broker creates each BidManager account by hand. Then the broker emails the
customer an 8-character code (format `7S2CKX3R`). The code is the sign-in: our deep link
`https://bidmanager.io/app/login/{code}` opens the account directly. Nothing else (no invitation
email, no password) is involved.

Follow-ups for the plan:
- We could send the code ourselves. Today `customer.bidding_ready` links to the account page and
  never contains the code (plan §4.8). Decide whether the email should carry the code.
- When staff switch an account off or invalidate its code, the customer should get an email that
  the code no longer works and how to request access again. There is no such template yet.

**2. Unique fields.** (BidManager support, 2026-12-18) Several customers can share the same email,
name or phone number. Only the BidManager `id` and the generated customer `code` are unique. A
retried `POST /customers` therefore creates a second customer.

Follow-up for the code: `bidmanager.push` (`packages/bidmanager/src/push.ts`) currently looks for an
existing customer by email before creating one (`findCustomerByEmail` pages through
`GET /customers`). That is not safe: an email match may be another customer, for example an account
the broker made by hand. We need another way to avoid duplicates after a crash between "create" and
"save the id" (for example, write our own user id into a customer field and match on that, or record
the intent before the call and reconcile by hand).

**3. Limit units (closes plan E1).** `bidLimits` amounts are whole units of the lot's currency:
`5000` means $5,000 on US lots and CAD 5,000 on Canadian lots. `null` means no limit. This matches
the development default: `bidLimitsFor` in `packages/bidmanager/src/wanted.ts` sends whole dollars,
and leaves out `activeLotsCountLimit` when there is no cap. We assign only US auction accounts, so
the CAD case doesn't arise; if Canadian accounts are added (Phase 2), the same number would mean CAD,
which is less than the USD limit.

**2a. A field for our own ID.** Probably none. So our side must remember that a create was
started. Proposed approach: save a "create started" mark on `bidmanager_customers` before
`POST /customers`, and save the returned `id` and `code` straight after. A retry that finds the mark
without an `id` doesn't create again; it raises an alert so staff can find the customer in
BidManager and link it by hand (`findCustomerByEmail` can list the candidates, but staff choose).

**4. Partial updates.** `PUT /customers/{id}` changes only the fields we send; the rest stay as
they are. Still to confirm: whether sending `bidLimits` replaces the whole `bidLimits` object
(dropping per-provider or per-region limits set by hand) or merges into it.

**5. Bids through the API.** Not needed: since plan v3 customers bid themselves in BidManager.

**6. Webhooks.** (BidManager, 2026-12-18) None. We poll on a schedule; BidManager suggests syncing
**hourly**. Today `bidmanager.bids` and `bidmanager.invoices` run every 5 minutes
(`apps/worker/src/queues.ts`, plan setting `bidmanager.poll_interval_s` = 300), and the §7.2 alert
"BidManager polling failing" fires after 30 min. Both must follow the interval BidManager allows
(see answer 7).

**7 and 15. Rate limit.** 60 requests per minute. So "hourly" (answer 6) is guidance, not a limit.
Not yet known: the error returned when over the limit (assume HTTP 429).

Follow-up for the code: bids are read per customer (`GET /bids/customer/{id}`), so one bids poll
costs one request per active customer, plus the push calls and the invoice pages. The BidManager
client (`packages/bidmanager/src/http.ts`) has no throttling or 429 handling yet. It needs a shared
budget below 60/min (for example 50/min), so that 300 customers take about 6 minutes per bids poll.
The poll interval then follows from the number of customers, not from a fixed 5 minutes.

**8. API key.** It doesn't expire. Restricting it to some operations: not answered, assume it can't
be. The key stays server-side only and is rotated by hand if it leaks.

**9. Sandbox.** None. We test against the real API with one test customer on the broker's account
(the BidManager trial, plan §8 Phase 0), and delete that customer afterwards. Development and the
demo keep `BIDDING_PROVIDER=fake`.

**10. Shared auction accounts.** No limit on customers per auction account. Today about 50 customers
share the same auction accounts, all created by hand by the broker.

**11. Won lots and the limit (plan E2).** BidManager lowers the customer's limit itself after a
win; it's controlled inside BidManager. So our default `limits.subtract_unsettled_wins = true`
(`packages/db/settings.ts`, used in `packages/bidmanager/src/wanted.ts`) would take the win off
twice. Still to confirm: when BidManager gives the amount back (when its invoice is paid or closed?),
and whether the won lot also counts toward `activeLotsCountLimit`.

**10a. The ~50 existing BidManager customers.** When one of them signs up on our site, staff should
be able to link their existing BidManager account in `/admin` (they keep their code, and our server
manages its limits from then on). A second, new account is also acceptable: an account is only ever
created after a deposit, so duplicates aren't a risk for the broker. Needs an admin "link existing
BidManager customer" action (by BidManager id or code), not built yet.

**11a.** BidManager gives the amount back when the invoice is paid. Decision: change the default to
`limits.subtract_unsettled_wins = false`, so we don't take the win off a second time. Our own
"settled" step (which unlocks the deposit for refunds) is unchanged. Whether a won lot counts toward
`activeLotsCountLimit`: check during the trial.

**12. Invoice types and statuses (plan E4).** From the BidManager web app's invoice filters
(screenshots, 2026-12-18). The API spelling is not confirmed (for example `DUE_SOON` or
`DUE SOON`), so compare without case and treat space and underscore as the same.
- Types: `LOT`, `RELIST`, `DEPOSIT`, `REGISTRATION`, `MISCELLANEOUS`, `REFUND`.
- Statuses: `DUE SOON`, `PAID`, `OVERDUE`, `PARTIALLY PAID`, `UNPAID`, `CANCELED`.

Follow-ups for the code (`packages/bidmanager/src/poll.ts`):
- Only `LOT` invoices are wins (as now). `RELIST` is probably the fee charged when a won car isn't
  paid and goes back to auction; it's not a new win. Ignore it for won cars, but tell the broker.
- Treat status `CANCELED` as cancelled, as well as the `canceled` flag. Today only the flag is read.

**12a.** How a failed win looks is unknown (ask support later). We handle both cases: status
`CANCELED` or the `canceled` flag cancels the won car, and a `RELIST` invoice for one of our won
cars' lots raises a broker alert.

**13. Which limits we set.** Only the global `activeLotsAmountLimit` (= the customer's available
limit in whole dollars). `perLotAmountLimit` and `activeLotsCountLimit` stay `null` (no limit), and
there are no per-provider or per-region limits, so the region JSON path doesn't matter.

Follow-up for the code: `bidLimitsFor` (`packages/bidmanager/src/wanted.ts`) also sets
`perLotAmountLimit` and, from the plan's preset, `activeLotsCountLimit`. Change it to send only
`activeLotsAmountLimit`, with the other two `null`. The active-lots count on plans
(`active_lots_count_limit`, the setting `limits.default_active_lots_count` and the per-customer
override) then has no effect in BidManager; remove it or hide it in `/admin`.

**Permissions** (screenshot of the BidManager customer settings, 2026-12-18):
- On: **Account Active** (`permissions.active`; when off, the customer can't sign in at all) and
  **View Financial Details** (`permissions.financialDetails`: PDF invoices, amounts, payments).
- Off: **View Gate Pass** and **View Title Documents**.

The client already sends `{ active, financialDetails: true }` on create and update
(`packages/bidmanager/src/http.ts`). Gate pass is off by default; check during the trial that title
documents also start off on a customer created through the API.

**14. IAAI lot link.** Not confirmed. Assume the Copart format with `IAAI` as the provider:
`https://bidmanager.io/app/lot/IAAI/USA/{lotNumber}`. Ask BidManager support if links fail.

**Code status (2026-12-18, branch `feat/bidmanager-answers`).** Done: the "create started" mark
and staff link/retry (answers 2, 2a, 10a), only `activeLotsAmountLimit` sent (13), unpaid wins left
to BidManager (11, 11a), 50 requests a minute with 429 retries (7), `CANCELED` status and `RELIST`
alerts (12, 12a), 8-character codes in the fake. Open: whether our email should carry the code, an
email when access is switched off (1). The plans' active-lots count was removed everywhere
(decided 2026-12-19): plans, overrides, the setting, and the customer and admin pages.
