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
