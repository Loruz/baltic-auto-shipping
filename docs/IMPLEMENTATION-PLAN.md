# Car Auction Platform: Implementation Plan

Version 3.0 · 2026-12-11 · Author: Vytautas (developer)

**v3 changes the bidding model.** Customers now bid live themselves in **BidManager**, a bidding app the broker already uses. Each customer gets their own BidManager customer account on the broker's shared Copart and IAAI accounts. The deposit sets that account's bid limits. Staff no longer place bids. The max bid, the 1-hour cutoff, takeovers and the operator console are removed. Our platform creates the BidManager account, keeps its limits in step with the deposit, and reads bids and won cars back to show them on our site.

Other v3 changes:
- **Deposits:** the customer picks a preset plan or types their own limit. The deposit is 10% of the limit. Limits are in USD. The deposit is charged in EUR at the daily European Central Bank rate plus a broker margin.
- **Support-only actions:** refunds, lowering a limit, chargebacks and access to other auctions go through support. There is no refund button.
- **Invoice details** are required before the first deposit.
- **After a win:** the deposit stays locked until the broker marks every won car as settled.

The decisions come from a design review with the developer on 2026-12-11. Version 2.5 is kept in `review/IMPLEMENTATION-PLAN.v2.5.md`, and version 1 in `review/IMPLEMENTATION-PLAN.v1.md`.

| File | What it is |
|---|---|
| `IMPLEMENTATION-PLAN.md` | This document |
| `phase-0/bidmanager-api.md` | Notes on the BidManager public API, and the questions for BidManager support |
| `BROKER-QUESTIONS.md` | Questions for the broker, with the answers so far |
| `packages/db/schema.ts` | The Drizzle schema, the source of truth for the database. §9 lists the changes v3 makes to it |
| `review/` | Earlier plan versions and the review reports |

---

## 1. What the platform is (and isn't)

### Parties

| Party | Who | Owns |
|---|---|---|
| **Broker** (the client) | A Lithuanian company that holds Copart and IAAI broker accounts and buys cars for its customers | The platform, the Stripe account, the BidManager company account, the auction accounts, the customer relationship and all money |
| **Support** | The broker's staff | Refunds, access requests, marking won cars as settled, and suspending customers, all in `/admin` |
| **Developer** | Vytautas, alone | Building and running the platform |
| **Customers** | Private buyers and car dealers in Lithuania and the EU who import salvage and used cars from the US | Their account, deposit, and their own bids in BidManager |

### External references
- **Copart** and **IAAI** are the two big US online car auctions. They sell mainly insurance write-offs ("salvage"). Each listing is a **lot**. The winning amount is the **hammer price**.
- **BidManager** (bidmanager.io) is a third-party app for bidding on Copart and IAAI through a broker's accounts. The broker creates **BidManager customers**, assigns auction accounts to them and sets their bid limits. Customers then bid live in the BidManager web or mobile app. BidManager has a public API (`https://api.bidmanager.io/api/public/v1/docs/`), summarised in `phase-0/bidmanager-api.md`.
- **apibara** (apibara.tech) is a paid third-party API, not connected to Copart or IAAI, that supplies their lot data. This plan calls it **the data provider**.
- **vinasLT** is the public GitHub code of vinas.lt, a Lithuanian competitor. It was reviewed as a reference. Its payment service sells fixed plans by card in EUR and has no refund code: staff refund by hand.

### Scope
**It is:**
- A catalogue of Copart and IAAI lots, with an estimated landed price in EUR (delivered to Klaipėda) on each lot page.
- A place to pay a refundable deposit. The deposit gives the customer a **limit**, and the platform creates their BidManager account with that limit.
- A view of the customer's bids and won cars, read back from BidManager.

**It is not:**
- A bidding system. No bid is placed on our site. Customers bid in BidManager, and a lot page only links to the lot there.
- A purchasing or logistics system. Paying for the car, towing, shipping and customs happen off-platform. The platform shows the auction invoice status from BidManager and a "settled" mark that the broker sets. **Shipping tracking** (car location, status steps, photos before container loading) is planned for Phase 2, through a shipping partner's API.

### How the limit works
- **Limit:** the most a customer can bid, in **USD**. It is the sum of the limits granted by their paid deposits, minus what was taken back by refunds, forfeits and "apply to car price".
- **Deposit:** 10% of the limit (`deposit.percent`). A customer picks a preset plan ($5,000, $10,000, $25,000) or types a custom limit from $2,000 to $100,000 in $500 steps. They can top up at any time.
- **Price in EUR:** the deposit in USD × the European Central Bank USD→EUR rate × (1 + the broker's margin, default 2%). The rate is fixed on each deposit when the customer starts paying.
- **Available limit:** the limit minus the bid amounts of won cars that are not yet settled. This is what BidManager gets.
- **BidManager limits:** the largest single bid and the total of active bids both equal the available limit. The number of active lots comes from the plan (§4.3). Canadian accounts are never assigned. A customer with less than $1 available is switched off rather than given a limit of 0.
- **Deposit lock:** the deposit can be refunded only when every won car is settled and the customer has no active bids.

```
apibara ──change feed──► worker ──► Postgres (lots, sold archive, search)
                                                │
Customer ──► Next.js: search · lot page + landed EUR · plans · my bids and cars ◄──┘
               │
               ├─ Ondato ID check ──webhook──► KYC approved
               ├─ invoice details (VIES check) · bidding terms
               ├─ Stripe Checkout in EUR (card / bank transfer) ──webhook──► deposit → limit
               │
               └─ "Open BidManager" deep link ──► BidManager app: customer bids live at Copart/IAAI
                                                      ▲                    │
worker ── bidmanager.push (create customer, limits, on/off) ──┘                    │
worker ◄─ bidmanager.bids / bidmanager.invoices (polling) ◄─────────────────────┘
               │
Support ──► /admin: won cars → settled · refunds · access requests · suspend
```

---

## 2. Decision log

v3 replaces decisions B1, B2, B4, B5, B8, B11, B12, B13 and B14 of v2.5 with C1–C13 below. Their old text is in `review/IMPLEMENTATION-PLAN.v2.5.md`. B3, B6, B7, B9, B10 and B15 stay as they were.

| # | Decision | Alternatives rejected, and why |
|---|---|---|
| C1 | **Customers bid live themselves, through their own BidManager customer** on the broker's shared Copart and IAAI accounts. The platform creates the BidManager customer through the API. Staff never place bids. | **Staff placing max bids by hand** (v2.5): staff time for every bid, a 1-hour cutoff, and customers can't follow the live auction. **AuctionGate:** a documented API, but the broker already uses BidManager. **A Copart/IAAI login per customer:** EU private buyers can't get one. |
| C2 | **The deposit is 10% of a limit the customer picks:** a preset plan or a custom amount from $2,000 to $100,000 in $500 steps. Top-ups at any time. All numbers are settings, with per-customer overrides for dealers. | **Fixed plans only** (vinasLT): dealers need other amounts. **A subscription:** it doesn't cover the broker when a customer walks away from a won car. |
| C3 | **Limits are in USD. Deposits are charged in EUR** at the daily European Central Bank rate plus a broker margin (default 2%). The rate is fixed on the deposit, so a refund returns exactly the EUR share that was paid. | **Charging in USD:** Stripe adds about 2% to every EUR card, about €450 a month at the example volume, and USD bank transfers cost €20–200. **A rate the broker types in by hand:** it goes out of date. |
| C4 | **Our database is the source of truth for BidManager.** Each customer's wanted BidManager state (limits, on/off) is stored with a version number. One job pushes the latest version and records when BidManager confirms it. | **Staff setting limits in BidManager by hand:** the limits drift away from the deposits. **Calling BidManager inside the payment webhook:** a BidManager outage would then break payments. |
| C5 | **Results come back by polling BidManager:** each customer's bids, and the broker's invoices. A **win** is an auction invoice made out for our customer. There are no BidManager webhooks. | **Staff entering results by hand:** slow, and the data already exists in BidManager. |
| C6 | **The deposit stays locked until every won car is settled** and there are no active bids. The broker marks a car **settled** by hand when the car and everything that comes with it is paid. The car's bid amount is subtracted from the available limit until its auction invoice is paid; BidManager does this itself (§10 E2, answered 2026-12-18). | **Tracking each payment** (car, fees, towing, shipping, customs) on the platform: a large extra scope, and the broker already tracks these. |
| C7 | **Refunds, lowering a limit and chargebacks go through support.** The customer sees contact details, not a refund button. Staff refund from `/admin`, which switches BidManager off (or lowers the limit) and waits for BidManager to confirm, then refunds in Stripe. A refund made in the Stripe dashboard is still picked up. There is no chargeback code: Stripe emails the broker, and support acts by hand. | **A self-service refund request** (v2.5): the broker wants every refund to go through a conversation. **Automatic dispute handling:** rare, and Stripe already notifies the broker. |
| C8 | **Invoice details are required before the first deposit.** Private person: full name and full address. Company: company name, registration code, registered address, and VAT number checked in VIES. The broker issues invoices in their own software. The platform stores the details and exports them. Customers can edit them until the first invoice, then only through support. | **Invoices generated by the platform:** numbering, storage and Lithuanian invoice rules for little gain at launch. |
| C9 | **The BidManager login code is shown only inside the customer's account**, as an "Open BidManager" deep link and as plain text. Emails link to our site, never to the code. Each lot page has a deep link that opens that lot in BidManager. | **Emailing the code:** it works like a password. |
| C10 | **Access to other auctions is a support request.** A form asks which auction and why. The broker agrees terms and any fee with the customer outside the platform. Staff then assign the auction account in `/admin` through the BidManager API. | **Self-service access:** the broker decides case by case, and the fee varies. |
| C11 | **Deposits by card or EUR bank transfer through Stripe.** Staff can also record a payment received outside Stripe. | **Card only:** card payments can be disputed for about 120 days, and a EUR bank transfer costs at most €5 and can't be disputed. |
| C12 | **US auctions only.** No Canadian accounts are assigned. | **Canada at launch:** Copart Canada sells in CAD, and BidManager hasn't confirmed the currency of its limits. |
| C13 | **The ID check (Ondato) must pass before a deposit**, then invoice details, then the bidding terms. | **Email only:** too weak when a customer gets live bidding on the broker's auction accounts. **Veriff:** also suitable. Ondato is chosen provisionally because it is Lithuanian (D6). |
| B3 | apibara supplies Copart and IAAI lot data, and sold results are kept as an archive. (Unchanged.) | See v2.5. |
| B6 | One TypeScript modular monolith: a Next.js app, one worker process, Postgres and Redis. (Unchanged.) | See v2.5. |
| B7 | Our own copy of every lot in Postgres. Search runs on Postgres. (Unchanged.) | See v2.5. |
| B9 | The landed-cost calculator is one pure function working from versioned rate cards. Nothing is stored on lots. (Unchanged, except §4.7: the reverse calculator is capped at the customer's limit, and no quote is stored.) | See v2.5. |
| B10 | Drizzle schema is the source of truth; migrations and the diagram are generated. (Unchanged.) | See v2.5. |
| B15 | Lot photos are links only; nothing is stored. (Unchanged.) | See v2.5. |

**Risks accepted knowingly**

| Risk | Owner | Mitigation |
|---|---|---|
| Lot data and photos from the data provider may be scraped or unlicensed. | Broker (written sign-off in Phase 0) | As in v2.5: the provider is behind an adapter, lots can be hidden, and apibara is asked for written scope. |
| Copart or IAAI may object to many customers bidding on the broker's shared accounts through BidManager. | Broker | The broker confirms the arrangement with the auctions in Phase 0. A customer can be switched off at once. |
| BidManager's published terms restrict automated access, although it advertises an API. | Broker | Written confirmation from BidManager that our API use is allowed (Phase 0). |
| A BidManager outage stops new accounts and limit changes. | Developer | Customers keep bidding on the last confirmed limits. Changes wait in the database and are pushed when BidManager is back. An alert fires after 15 minutes. A refund never goes ahead until BidManager confirms the switch-off. |
| Card deposits can be charged back for up to about 120 days. | Broker | ID check, bank transfer for large deposits, and support switching the customer off when Stripe reports a dispute. |
| One VPS: a hardware failure means downtime until the server is restored. | Developer | Off-server backups and a restore drill. |
| Business risks (AML, working capital, GDPR processes) | Broker | Tracked outside this technical plan. Sending customer details to BidManager needs a line in the privacy policy. |

---

## 3. Tech stack

| Layer | Choice (major version; exact versions pinned in the code repository) |
|---|---|
| Runtime | Node.js 24 LTS, TypeScript 5.x, pnpm workspaces + Turborepo |
| Web | **Next.js 16** (App Router, React Server Components, server-side rendering of lot pages for SEO), next-intl with `/lt` and `/en` |
| UI | Tailwind CSS 4, shadcn/ui, TanStack Table (admin), React Hook Form + zod |
| Auth | **Better Auth 1.x** with the Drizzle adapter, plus the admin and twoFactor plugins. `defaultRole: "customer"`. Email/password and Google sign-in. TOTP 2FA is required for staff |
| Database | **PostgreSQL 17**, drizzle-orm / drizzle-kit |
| Search | Postgres (B-tree indexes, `pg_trgm` for make/model text, VIN/lot exact match) behind `packages/search` |
| Jobs | **Redis 7 + BullMQ 5** in `apps/worker` |
| Payments | Stripe Checkout in **EUR** (`mode=payment`, payment methods `card` and `customer_balance` with an EU bank transfer), Refunds, webhooks |
| Bidding | **BidManager public API** behind a `BiddingProvider` interface, with a fake provider for development and the demo |
| KYC | **Ondato** (provisional, D6) behind a `KycProvider` interface |
| VAT numbers | The EU VIES service, to check company VAT numbers |
| Email | Resend + React Email |
| Edge | Cloudflare (DNS, WAF, Turnstile, caching). Images are loaded straight from the auction's image servers; nothing is stored (B15) |
| Monitoring | Sentry (errors), Better Stack (external uptime checks plus a heartbeat ping from the worker), pino logs |
| Tests | Vitest + Testcontainers (Postgres 17) for database and logic tests, Playwright for end-to-end flows |
| CI/CD | GitHub Actions → images on GHCR → Coolify deploy webhook (§6) |
| Config | `@t3-oss/env-nextjs` + zod. The required variables are listed in §6 |

### Repository layout

`docs/ARCHITECTURE.md` has the dependency rules. v3 changes the packages as follows:

```
repo/
├─ apps/
│  ├─ web/            Next.js: public site, customer account, /admin, /api/webhooks/*
│  └─ worker/         BullMQ processors and schedulers (§4.8)
├─ packages/
│  ├─ db/             schema.ts, migrations, constraint tests
│  ├─ auctions/       LotDataProvider interface, apibara adapter, normaliser
│  ├─ pricing/        calculateLandedCost(), reverseCalculate()
│  ├─ billing/        Stripe client, webhook handlers, deposit price in EUR, limit ledger
│  ├─ bidmanager/     NEW: BiddingProvider interface, BidManager and fake adapters, wanted-state push,
│  │                  bid and invoice polling, deep links  (replaces packages/bidding)
│  ├─ kyc/            KycProvider interface, Ondato adapter
│  ├─ search/         Postgres query builder (filters → SQL), facet counts
│  ├─ notifications/  outbox writer, templates, email sender
│  ├─ i18n/           LT + EN messages
│  └─ config/         tsconfig, eslint, env schema
└─ infra/             compose.yml (dev), compose.prod.yml (Coolify), runbooks
```

---

## 4. Core flows

### 4.1 Lot sync (data provider → Postgres)

```ts
interface LotDataProvider {
  listChanges(cursor: string | null): Promise<{ lots: ProviderLot[]; removed: ProviderLotRef[]; cursor: string }>;
  listSlice(slice: LotSlice, cursor: string | null): Promise<{ lots: ProviderLot[]; cursor: string | null }>;  // one page of a refresh slice
  getLot(ref: ProviderLotRef): Promise<ProviderLot | null>;
  getSaleResults(since: Date): Promise<ProviderSaleResult[]>;
}
```

The exact fields and the mapping from provider values to our enums (`lot_status`, `sale_outcome`, `export_status`, `odometer_brand`) are filled in from the Phase 0 trial. An unmapped provider status or outcome is stored as `unknown` (both enums have it). The raw value is always kept in `lot_raw`, and the `alerts.check` job reports any lot with an `unknown` status. A lot whose status is `unknown` shows no bid button.

**Schedule** (defaults, stored in `site_settings`):

| Job | Every | What it does |
|---|---|---|
| `sync.changes` | 15 min (apibara's own freshness) | Read **filtered** `GET /changes` streams, each with its own cursor (`sync_runs.feed`): terminal events (`terminal=true`), `auction.rescheduled`, and `lot.created` (`include_record=created`). The unfiltered feed is about 2.8 million events a day, 93% `bid.changed`, so it is never polled (trial, `phase-0/apibara-trial-results.md`). Insert or update each lot on `(source, external_lot_id)`, then write `lot_raw`. Save a cursor only after our commit. A `410 cursor_expired` (more than 14 days behind) marks every `sync.refresh` slice overdue and restarts the stream from the latest sequence. |
| `sync.soon` | 1 min | Fetch again, one by one, the lots that a customer has bid on in BidManager (`auction_bids`) and that sell within 24 h |
| `sync.refresh` | 15 min | **Rolling refresh in small slices**, instead of one full download of the ~204,000 active lots. It repairs anything the filtered streams missed, including current bids and field edits. **A slice** is one platform plus one sale day (`auction_date_from/to`), or that platform's undated lots (`auction_date_pending=true`), split by state. **Target age:** 24 h for slices selling within 2 days, 7 days for everything else. **Each run** takes the most overdue slices and spends at most `sync.refresh_requests_per_run` requests. A slice cut off mid-way keeps its page cursor in `sync_runs` and resumes on the next run; if the cursor is rejected, the slice starts again. **Cost:** about 2,300 requests a day (≈70k a month), spread evenly. On apibara Pro the Sync Center feed can replace it. |
| `sync.results` | 15 min | Write sale results into `lot_sales` (outcomes: sold, on_approval, not_sold, cancelled) |

**Rules:**
- **Sale time:** the provider's `auction.auction_at` is the start of the auction session, not the moment the lot comes up. `lots.sale_at` stores the session start.
- **Data quality (trial):** a missing odometer comes back as 0 (Copart) or 1 (IAAI) and is stored as unknown. A removed lot can be **relisted**: it becomes active again. An ended lot with a future date is treated as ended. Unscheduled lots (IAAI "Not Ready for Sale", raw date 31/12/1899) have no `sale_at` and show no bid button until scheduled. Select by `auction_date_from/to`; don't rely on apibara's `upcoming` filter.
- **Never remove lots because a feed came back empty or failed.** A lot is marked `removed` only when the provider says so explicitly.
- **Matching a lot to a vehicle:**
  - A valid 17-character VIN → find or create the `vehicles` row by VIN.
  - No VIN, or an invalid one → keep the lot's existing vehicle if the lot is already known. Otherwise create a separate vehicle for the lot. Sync never creates a second vehicle for the same lot.
  - The VIN changes on a known lot → re-point the lot to the vehicle for the new VIN, and keep the old one.
- **Sync writes only provider data.** It never writes `export_status_override`, `hidden_at`, `reviewed_at`, `auction_bids` or `won_cars`.
- **Images (B15):** sync stores only the provider's image URLs in `lots.images`, and every refresh overwrites them with the latest list. Pages always show the lot's current `images`. Nothing is downloaded or stored.
- **Quota:** each run adds its requests to `sync_runs.requests_used`.

**Bids are not affected by sync.** Bids and won cars come only from BidManager (§4.4). Sync uses sale results in `lot_sales` only to show "not won" next to a customer's bid on a lot that has ended (§4.4).

### 4.2 Accounts, KYC, invoice details and terms

A customer must finish these steps, in this order, before the first deposit. The account page shows them as a checklist.

1. **Sign-up:** Better Auth creates the `user` row (role `customer`). The same transaction creates `customer_profiles` and a `limit_accounts` row with `granted_usd_cents = 0`. Sign-up asks only for email and password (or Google).
2. **Verified email.**
3. **ID check (KYC):** the customer starts an Ondato session (`kyc_checks` row). The webhook `/api/webhooks/kyc` checks its signature and updates `status`. `approved` sets `customer_profiles.kyc_approved_at`. `declined` or `expired` clears it.
4. **Invoice details:** the customer chooses "private person" or "company" and fills in the fields below. Where Ondato returns the name and address, they are filled in for the customer.

   | Customer type | Required fields |
   |---|---|
   | Private person | First name, last name, street and house number, city, postcode, country, phone |
   | Company | Company name, company registration code, registered address (street and number, city, postcode, country), VAT number if VAT-registered, phone, contact person |

   - A VAT number is checked in VIES when it is saved. A valid number sets `vat_verified_at`. An invalid number can't be saved; the customer fixes it or clears it. If VIES is down, the number is saved unverified, and the `alerts.check` job lists it for staff.
   - The customer can edit the details until staff set `invoice_details_locked_at` (when the first invoice is issued). After that, only staff can change them, at the customer's request.
   - The phone number is collected but not verified (D11).
5. **Bidding terms:** the customer accepts the current terms version (`site_settings.terms.current_version`). This sets `customer_profiles.terms_version` and `terms_accepted_at`. The terms cover paying for won cars by the auction's due date, the deposit staying locked until every won car is settled, forfeits, and refunds in EUR. When the broker publishes a new version, the customer must accept it before their next deposit. Existing BidManager access is not stopped.

### 4.3 Deposits and the limit

**Plans** are presets. Each `plans` row has a name and a limit in USD. There is no limit on how many lots a customer bids on at once (removed 2026-12-18: BidManager only gets the total, §4.4). Defaults: $5,000, $10,000 and $25,000. Staff edit them in `/admin`. A deposit doesn't point at a plan: it stores its own numbers, so plan edits never change past deposits.

**Price of a deposit:**
1. The customer picks a preset, or types a custom limit `L` in whole dollars. A custom limit must be between `deposit.custom_min_usd` and `deposit.custom_max_usd` (or the customer's `max_limit_usd_override`), in steps of `deposit.custom_step_usd`. A top-up uses the same rules for the amount added.
2. `deposit_usd_cents = L × percent / 100`, where `percent` is `deposit.percent` or the customer's `deposit_percent_override`.
3. `ecb_rate` = the latest `fx_rates` USD→EUR rate (the `fx.fetch` job, already used by the calculator).
4. `applied_rate = ecb_rate × (1 + deposit.fx_margin_percent / 100)`, rounded to 6 decimals.
5. `amount_eur_cents = deposit_usd_cents × applied_rate`, rounded to whole cents, half up.
6. The customer sees "$10,000 limit · deposit $1,000 · you pay €969.00" before paying.

Example: $10,000 limit, 10%, ECB rate 0.95, 2% margin → $1,000 × 0.969 = **€969.00**.

**Starting a payment** requires every step of §4.2 and `suspended_at IS NULL`.
1. Create the Stripe Customer if it doesn't exist yet, and save `stripe_customer_id`. Bank transfers need it.
2. Insert a `deposits` row (`pending`) with `grants_limit_usd_cents = L`, `deposit_usd_cents`, `ecb_rate`, `fx_margin_percent`, `applied_rate` and `amount_eur_cents`. The rate is now fixed for this deposit.
3. Create the Checkout Session in **EUR** (`card` + `customer_balance` with an EU bank transfer, so the customer gets a SEPA virtual IBAN) with `metadata.deposit_id`. If the session expires, the deposit becomes `canceled`, and a new attempt gets a new deposit with the day's rate.

**Manual payment:** an admin (step-up) records money received outside Stripe: the customer, the limit, the EUR amount and a reference. This creates a `succeeded` deposit with `payment_method = manual` and a `payment` transaction keyed by the admin idempotency key. It is for rare cases, such as a large transfer straight to the broker's bank.

**Stripe webhook** at `/api/webhooks/stripe`:
- It checks the signature and does `INSERT … ON CONFLICT (id) DO NOTHING` into `stripe_events`, then returns 200.
- The `stripe.process` job takes never-attempted events oldest first, then retries the least recently attempted ones. Failed events keep their error and attempt time, so they can't block newer payments. Each handler is idempotent because it is keyed on the Stripe object ID.

| Event | Effect |
|---|---|
| `checkout.session.completed` with `payment_status = paid` (card) | Deposit `succeeded`. Write a `payment` transaction (`stripe_object_id` = the PaymentIntent). **Grant** the limit (§ "Ledger" below). |
| `checkout.session.completed` with `payment_status = unpaid` (bank transfer) | Save `payment_method = bank_transfer`. Show "waiting for your transfer". **Grant nothing.** |
| `checkout.session.async_payment_succeeded` | Same as a paid card payment |
| `checkout.session.async_payment_failed` / `checkout.session.expired` | Deposit `failed` / `canceled` |
| `refund.created` | Refund row and revoke (§4.6). `charge.refunded` is not used: it carries the charge, not the refund. |
| `refund.failed` | Alert the broker |
| `customer_cash_balance_transaction.created` (type `funded`) while the customer has no deposit waiting for a transfer | Alert the broker: an **unmatched bank transfer**. Staff resolve it in Stripe. |
| `charge.dispute.*` and anything else | Saved, marked processed, ignored. Stripe emails the broker about disputes, and support acts by hand (C7). |

**Ledger.** `limit_accounts.granted_usd_cents` is a cache of `limit_entries`, updated in the same transaction. Each entry bumps the customer's BidManager wanted state (§4.4).

| Kind | Effect on `granted` | When |
|---|---|---|
| `grant` | + amount | A deposit succeeds |
| `revoke` | − min(amount, granted) | Refund, forfeit or "apply to car price" (§4.6) |
| `adjust_up` / `adjust_down` | + amount / − min(amount, granted) | Staff correction, reason required (for example a lost chargeback) |

- **Revoke amount:** for X euro cents taken from a deposit, revoke (USD cents) = `ceil(X × grants_limit_usd_cents / amount_eur_cents)`. The ratio comes from the deposit itself, so later rate changes don't affect it.
- **Closing a deposit:** remaining = payment − refunds − forfeits − applied. At 0 the deposit becomes `closed`.
- **Available limit** = `granted`
  − the USD value of the customer's **pending refund reservations** (§4.6, converted with the revoke formula),
  − the sum of `bid_usd_cents` of won cars that still hold the limit: those with an unpaid auction invoice, or, while `limits.subtract_unsettled_wins` is true, every won car not yet settled, cancelled or closed by forfeit (§4.4).

  This is what the customer and staff see. BidManager holds unpaid wins itself (§10 E2), so the total we send it leaves them in: **sent limit** = `granted` − pending refunds (− unsettled wins, only while the setting is true). It can drop below zero after a revoke. Then BidManager gets zero, and `alerts.check` tells the broker.

### 4.4 BidManager integration

```ts
interface BiddingProvider {
  findCustomer(idOrCode: string): Promise<BmCustomer | null>;       // pages through GET /customers; for staff linking
  createCustomer(input: BmCustomerInput): Promise<BmCustomer>;       // returns _id and code
  updateCustomer(id: string, patch: BmCustomerPatch): Promise<BmCustomer>;
  assignAccount(id: string, accountId: string): Promise<void>;
  unassignAccount(id: string, accountId: string): Promise<void>;
  listAccounts(): Promise<BmAccount[]>;
  listCustomerBids(id: string, page: number): Promise<Page<BmBid>>;
  listInvoices(q: { startDate: string; open?: boolean; page: number }): Promise<Page<BmInvoice>>;
}
```

`BIDDING_PROVIDER=bidmanager` uses the real API with `Authorization: Bearer <BIDMANAGER_API_KEY>`. `BIDDING_PROVIDER=fake` is the local stand-in (§6).

**Wanted state.** Each customer with a paid deposit has one `bidmanager_customers` row. It holds what BidManager *should* have, and what it last confirmed:
- `wanted_version`: bumped by our code (`requestBiddingSync`) in the same transaction as the change that causes it. The wanted state itself is not stored: the push job computes it from the database when it runs, so it always sends the latest state.
- The customer is switched on when they aren't suspended and their sent limit (§4.3) is at least $1. BidManager never gets a limit of 0: a customer with nothing to bid with is switched off instead. So a full refund switches BidManager off, and a deposit switches it on again. A switched-off customer can't sign in to BidManager at all, so unpaid wins never switch a customer off.
- `pushed_version`, `pushed_at`, `pushed_active`, `pushed_limits`, `last_error`: written by the push job only after BidManager confirms.
- `external_id`, `code`: BidManager's customer ID and login code.
- `create_started_at`: set before `POST /customers`, cleared once the ID is saved. `accounts_assigned_at`: when the auction accounts were assigned (or, for a linked account, found in place).

These changes bump `wanted_version`: a limit entry, a refund reservation created, completed or cancelled, a won car found or settled or closed, a suspend or unsuspend, or an override.

**Wanted limits** (whole dollars, §10 E1; `null` is no limit):
- `activeLotsAmountLimit` = the sent limit (§4.3; 0 if negative). BidManager counts open bids and won lots with an unpaid invoice against it.
- `perLotAmountLimit` and `activeLotsCountLimit` = `null`, always sent, so a limit set by hand in BidManager doesn't linger. We set no count limit of our own.
- Canada (C12): no Canadian account is ever assigned, so the customer cannot bid there. An empty `bidmanager.account_ids` setting means "every US account the API key sees"; a list limits it to those accounts, and Canadian ones are still left out.
- **`limits.subtract_unsettled_wins` (default false):** BidManager holds a won lot against the limit until its invoice is paid (§10 E2), so we don't subtract it again. Turn it on only to hold every win until staff settle it.

**The `bidmanager.push` job** (critical queue, every 30 seconds and on demand) takes rows where `pushed_version < wanted_version`, one customer at a time:
1. **No `external_id` yet:** BidManager has no unique field we could search by (only its ID and code are unique), so a retry must never guess. Commit `create_started_at`, then `createCustomer` with name, email, phone, address, `permissions: { active, financialDetails: true }` and the wanted limits, then commit `external_id` and `code` at once. A 4xx answer means nothing was created: the mark is cleared and the next run tries again. After any other failure the mark stays; once it is 2 minutes old the push stops with an error, and staff check BidManager and either link the customer or retry the create in `/admin`.
2. **Then:** `updateCustomer` with `permissions.active` and `bidLimits` (`PUT` changes only the fields sent). If `accounts_assigned_at` is empty, assign every account in `bidmanager.account_ids` (the broker's US Copart and IAAI accounts).
- **Linking** (`/admin`, admin only): a customer who already had a BidManager account before the platform is linked by its ID or code. They keep their code and accounts, and the next push sends our switch and limit, so their deposit is recorded first.
- **Rate limit:** 60 requests a minute. The client spaces its requests at 50 a minute per process and waits and retries after HTTP 429.
3. On success: set `pushed_version` to the version that was sent, and `pushed_at`. On failure: save `last_error` and retry with backoff (30 s, 2 min, 10 min, then every 10 min). After 15 minutes behind, `alerts.check` alerts the developer and the broker.
4. The customer's account page shows "Your bidding account is being set up" until the first push is confirmed. It never shows the account as ready on our own data alone.

**Deep links** (formats received 2026-12-11, stored as templates in `site_settings`):
- **Sign-in:** `https://bidmanager.io/app/login/{code}`. It opens the BidManager app and signs the customer in, or opens the app's download page if the app isn't installed. The code is URL-encoded.
- **Lot:** `https://bidmanager.io/app/lot/{provider}/USA/{lotNumber}`, for example `https://bidmanager.io/app/lot/COPART/USA/73743486`. `{provider}` is BidManager's upper-case provider name (`COPART`, `IAAI`). The region is always `USA` (C12). The IAAI form is checked in the M6 trial.
- **Account page:** an "Open BidManager" button (sign-in link) and the code itself behind a "Show code" control, for typing by hand. The code is never sent by email.
- **Lot page:** a customer with confirmed BidManager access sees "Bid in BidManager" (lot link). Anyone else sees "Get a bidding plan", which leads to §4.2–4.3. A lot with no sale date, or one that has ended, shows no bid button.

**Reading results back.** BidManager has no webhooks, so two jobs poll it (queue `bidmanager`, concurrency 1, every `bidmanager.poll_interval_s`, default 300 s):

| Job | What it reads | What it writes |
|---|---|---|
| `bidmanager.bids` | `GET /bids/customer/{id}` for every customer with confirmed access, newest first, stopping at the first page with nothing new | `auction_bids` rows, keyed by BidManager's bid `_id`. Each row is linked to our lot by `(provider, lotNumber)` → `lots.external_lot_id` when the lot is in our catalogue. |
| `bidmanager.invoices` | `GET /invoices?startDate=<today − 14 days>`, all pages | For each invoice of type `LOT` whose `wonByCustomerId` is one of our customers: insert or update a `won_cars` row keyed by the invoice `_id`. Invoices for other BidManager customers are ignored. |

- **A new won car** bumps the customer's wanted state (its bid lowers the available limit). It queues `customer.car_won` and `broker.car_won`, once.
- **A cancelled invoice** (`canceled = true`) marks the won car `cancelled`. It no longer counts against the limit, and the broker gets an alert.
- **Cars from other auctions** (C10) appear the same way. They have no lot page, so the "my bids and cars" page shows the data from the invoice (title, VIN, price, photo).

**Bid status shown to the customer** (for each lot, the customer's highest bid):

| Status | Rule |
|---|---|
| Active | The lot's sale hasn't ended (our `lots` data). For a lot not in our catalogue: captured within the last 3 days and no won car yet. |
| Won | A `won_cars` row exists for this customer, provider and lot number. |
| Not won | The sale ended more than 24 hours ago (`lot_sales`, or the lot left the active catalogue) and there is no won car. For a lot not in our catalogue: no won car 14 days after the bid. |

"Active bids" for the refund rule in §4.6 means bids with the status **Active**.

**Assigning other auction accounts** (C10): `/admin` lists the broker's accounts from `listAccounts`. Staff pick one and the platform calls `assignAccount`, recording the change in `audit_log` and on the access request.

### 4.5 Won cars

A `won_cars` row is created from a BidManager invoice (§4.4). It stores the provider, lot number, VIN, bid, invoice total, amount due, due date, open/closed, BidManager's invoice status, the image URL and the invoice's lot data. It links to our lot when there is one.

| Step | Who | Effect |
|---|---|---|
| Car won | System (from the invoice) | Counts against the available limit. Customer and broker are told. |
| Auction invoice paid | System (the invoice comes back with `open = false`) | Shown to the customer as "Auction invoice: paid". **The car still counts against the limit**: shipping and customs aren't in BidManager. |
| Overdue | System (`won_cars.overdue` job, every 15 min) | The due date has passed and the invoice is still open. Alert the broker once (`overdue_alerted_at`). |
| Settled | Support marks it by hand | The car and everything that comes with it is paid. Sets `settled_at` and `settled_by`. The car no longer counts against the limit. |
| Closed by forfeit | Admin, with a forfeit (§4.6) | The customer walked away from the car. Sets `closed_at` with the reason. The car no longer counts against the limit. |
| Cancelled | System (the invoice was cancelled) | As above. Broker alerted. |

**Payment deadline:** the auction's own `dueDate` from the invoice. The platform doesn't compute business days.

**Customer view** ("My bids and cars"): bids with their status; won cars with the lot link (if any), bid, auction invoice status and due date, and "settled" or "waiting to be settled". Phase 2 adds shipping progress to the same won-car page.

### 4.6 Support-only actions

**What the customer sees:** "To get your deposit back, lower your limit or ask about something else, contact support", with `contact.email` and `contact.phone`. There is no refund button and no refund form.

| Action | Who (role, step-up) | Sequence |
|---|---|---|
| **Full refund** | admin, step-up | (1) Check: no unsettled won cars and no **Active** bids. Otherwise the button is disabled with the reason. (2) Under the deposit lock, create a **pending reservation** in `deposit_refund_requests` for everything left, keyed by the admin idempotency key. This lowers the limit to zero, so BidManager is switched off. (3) Wait for `bidmanager.push` to confirm; the screen shows "Waiting for BidManager". (4) Refund in Stripe (next row). (5) The deposit closes. |
| **Partial refund** (lower the limit) | admin, step-up | (1) Check: no unsettled won cars, and the new limit still covers the customer's **Active** bids. (2) Create a pending reservation for the EUR amount. This lowers the BidManager limits. (3) Wait for BidManager to confirm. (4) Refund in Stripe. |
| Refund in Stripe | (step 4 above) | Call `stripe.refunds.create` with the reservation key and metadata `initiated_by=platform`, `refund_request_key=<key>`. The response or the `refund.created` webhook completes the reservation and inserts the refund keyed by `re_…`, plus the revoke. A lost response keeps the reservation; retry with the same key and amount. Pending reservations can't be used by other refunds or forfeits. Staff can cancel a reservation before step 4; the limit then comes back. |
| Refund of a manual payment | admin, step-up | Staff return the money outside Stripe and record it: a `refund` transaction with `origin = manual`, plus the revoke. Same checks and BidManager order as above. |
| Refund made in the Stripe dashboard | Stripe | `refund.created` → the same insert keyed by `re_…` (`origin = stripe_dashboard`) + revoke + push. The broker is alerted, because the money left before BidManager was lowered. |
| **Forfeit** | admin, step-up | Staff enter an EUR amount (default: everything left on the deposit), and may pick the won car it covers. Writes a `forfeit` transaction and the revoke. The won car is closed by forfeit. Staff may also suspend the customer. |
| **Apply to car price** | admin, step-up | Same as forfeit, kind `apply_to_purchase`, used when a settled car's price is partly paid from the deposit. |
| **Suspend / unsuspend** | support or admin | Sets or clears `suspended_at` and the reason, and `wanted_active`. Used for overdue cars and for chargebacks reported by Stripe. |
| Chargeback | support, by hand | Stripe emails the broker. Support suspends the customer, answers the dispute in Stripe, and if it is lost, records an `adjust_down` with the reason. |
| **Other auction access** (C10) | customer → support | The customer fills in a short form: which auction, and a note. It creates an `access_requests` row (`new`) and queues `broker.access_request`. Support agrees terms and any fee outside the platform, then grants it in `/admin` (§4.4) or declines it. Statuses: `new`, `in_progress`, `granted`, `declined`. The customer is emailed when it is granted. |
| Invoice details change after lock | support | Staff edit the fields at the customer's request. Recorded in `audit_log`. |
| Close the account | admin | After a full refund: `wanted_active = false` stays. The BidManager customer is kept, not deleted, so its history stays. A later deposit switches it on again. |

### 4.7 Landed-cost calculator

```ts
calculateLandedCost(input: {
  source: "copart" | "iaai"; bidUsdCents: number; yardId: number | null; yardState: string | null;
  vehicleType: VehicleType; exportPortId?: number; destinationPortId: number; options: { ev?: boolean };
}, rateCard: RateCard, fx: { date: string; usdToEur: string }): {
  lines: { code: string; currency: "USD" | "EUR"; amountCents: number }[];
  possibleExtras: Line[]; totalEurCents: number; rateCardId: number; fxDate: string;
}
```

| Line | Formula |
|---|---|
| `hammer` | the bid |
| `auction_fee:*` | For each `auction_fee_bands.fee_code` of the source: the band where `price_from ≤ bid < price_to` (an empty `price_to` means no upper limit) → `flat + bid × percent / 100` |
| `towing` | `towing_rates` for the yard, otherwise for the yard's state. **Export port:** the customer's choice, otherwise the cheapest towing + ocean combination. No rate found → the line shows "price on request" and no total is given. |
| `ocean` | `ocean_rates` from the export port to the destination (Klaipėda by default), for this vehicle type and the container method |
| `customs_value_eur` | `(hammer + auction fees + towing + ocean) × usdToEur`, used only as a base (CIF). Every USD line is converted to EUR with the same rate for the total. |
| `customs_duty` | `customs_value × tax_rates[customs_duty].rate_percent / 100` |
| `import_vat` | `(customs_value + duty + fixed fees where in_vat_base = true) × tax_rates[import_vat].rate_percent / 100`. **The base must be confirmed by the customs agent** (Phase 0) |
| `broker_fee`, `broker_fee_vat` | `fixed_fees[broker_fee]`, and `broker_fee × vat_rate / 100` as a separate line |
| other fixed fees | customs agent, unloading, EV surcharge, and so on, from `fixed_fees` |

**Rules:**
- **Rounding:** each line is rounded to whole cents, half up. The total is the sum of the rounded lines.
- **Exchange rate:** the ECB USD/EUR reference rate on or before today, fetched daily by the `fx.fetch` job. On weekends the last rate is used.
- **Percentages** are stored as written (`21.000` = 21 %) and always divided by 100.
- **Reverse calculator** ("target € → max bid"): a binary search over whole dollars between $0 and the customer's available limit, or $250,000 for a visitor without a limit. It returns the largest bid whose total ≤ the target, or "not possible" when even $0 is over the target. Unavailable when any line is "price on request".
- **What gets stored:** nothing. The calculator runs on every lot page view and on the calculator page. No result is stored on `lots`, and there is no `quotes` table (no bid is confirmed on our site).

### 4.8 Worker jobs and queues

| Queue (concurrency) | Jobs |
|---|---|
| `critical` (5) | `stripe.process`, `kyc.process`, `bidmanager.push` (every 30 s and on demand), `outbox.send` (every 10 s) |
| `bidmanager` (1) | `bidmanager.bids`, `bidmanager.invoices` (every `bidmanager.poll_interval_s`, default 5 min) |
| `sync` (1) | `sync.changes`, `sync.soon`, `sync.refresh`, `sync.results` |
| `maintenance` (2) | `fx.fetch` (daily 16:30 CET), `won_cars.overdue` (every 15 min), `alerts.check` (every 5 min), `heartbeat` (every 1 min → Better Stack) |

**Outbox** (`notifications`), unchanged from v2.5:
- **Sending:** `outbox.send` claims up to 50 `queued` rows where `next_attempt_at ≤ now()`, using `FOR UPDATE SKIP LOCKED`.
- **Retries:** after a failure the next attempt is 1 min, then 5 min, 30 min, 2 h and 6 h later. After 5 attempts the row is marked `failed` and an alert fires.
- **Stuck rows:** rows left in `sending` for more than 10 min go back to `queued`.

**Templates:**
- Broker: `broker.deposit_succeeded`, `broker.car_won`, `broker.car_overdue`, `broker.access_request`, `broker.alert`.
- Customer: `customer.deposit_succeeded`, `customer.bidding_ready` (links to the account page, never contains the code), `customer.car_won`, `customer.refund_done`, `customer.access_granted`.

Broker messages go to the recipients set in `site_settings`. A won-car message includes the customer, the lot link (if any), the bid, the invoice due date and the customer's available limit after the win.

---

## 5. Admin panel (`/admin`, same Next.js app)

**Access:**
- `/admin` is on the public internet behind login, the roles below and **required TOTP 2FA**.
- **Roles:** `admin` (the developer and the broker owner) and `support` (broker staff). The v2.5 role `operator` is renamed `support`: staff no longer place bids.
- **Step-up:** before a refund, manual payment, forfeit, apply to car price, limit adjustment, override, role change or export, the user re-enters a TOTP code. It is valid for 10 minutes.
- **Impersonation** (Better Auth `impersonatedBy`) is **read-only**: middleware rejects any change while `session.impersonated_by` is set.

| Screen | Roles | What it does |
|---|---|---|
| **Customers** | support, admin | Profile, onboarding checklist (§4.2), KYC status, invoice details (edit after lock), terms version, deposits, limit ledger, available limit, BidManager status (wanted vs confirmed version, last error, "retry now"), bids, won cars, overrides (deposit %, maximum limit; admin only), suspend/unsuspend, notes, impersonate |
| **Won cars** | support, admin | All won cars. Filters: waiting to be settled, overdue, settled. Mark settled. Forfeit (admin). |
| Deposits & payments | admin | Full and partial refunds (§4.6), pending reservations, record a manual payment, forfeit, apply to car price, unmatched transfers |
| **Access requests** | support, admin | New and open requests for other auctions. Assign a BidManager auction account, decline, notes |
| Plans | admin | The preset plans: name, limit, shown or hidden, order |
| Invoice details export | admin | CSV of customers' invoice details, for the broker's accounting software. Sets `invoice_details_locked_at` for the customers exported, if staff choose |
| Rate cards | admin | Unchanged: copy the active card to a draft, edit, preview sample quotes, publish |
| Lots | admin | Unchanged: hide, mark reviewed, export-status override, sync health |
| Settings | admin | `site_settings` keys (below) |
| Audit log | admin | Every staff action, with before and after values |

**Settings keys and defaults:**
- `deposit.percent` = 10
- `deposit.fx_margin_percent` = 2
- `deposit.custom_min_usd` = 2000, `deposit.custom_max_usd` = 100000, `deposit.custom_step_usd` = 500
- `limits.subtract_unsettled_wins` = false
- `bidmanager.account_ids` = [] (the broker's US Copart and IAAI accounts, assigned to every new customer)
- `bidmanager.poll_interval_s` = 300
- `bidmanager.deeplink_signin_template` = `https://bidmanager.io/app/login/{code}`
- `bidmanager.deeplink_lot_template` = `https://bidmanager.io/app/lot/{provider}/USA/{lotNumber}`
- `broker.alert_emails` = []
- `sync.changes_interval_s` = 900, `sync.refresh_requests_per_run` = 25, `sync.refresh_max_age_h` = 24 / 168
- `provider.monthly_request_quota` = (from the apibara plan bought)
- `terms.current_version` = "draft" until the real terms are published
- `catalogue.requires_sign_in` = false
- `contact.phone`, `contact.email`, `contact.address` = placeholders until the broker supplies them

The v2.5 keys `bidding.cutoff_minutes`, `bidding.takeover_step_usd_cents` and `bidding.restore_on_paid` are removed.

---

## 6. VPS deployment

**Servers:**
- **Production (decided 2026-12-09):** one Hostinger KVM 2 in Vilnius (2 vCPU / 8 GB / 100 GB NVMe, shared vCPUs, 24 months paid upfront). Before launch it also hosts the broker demo. Upgrade in place to KVM 4 (4 vCPU / 16 GB) when Postgres needs more than 70% of RAM or average CPU stays above 60%.
- **Staging:** none at the start. Add a Hostinger KVM 1 after launch, when production can no longer host demos and tests.
- **Fallback host:** Hetzner (CPX42 or dedicated-vCPU CCX23), if shared vCPUs slow Postgres even after the upgrade. The comparison is in `phase-0/infrastructure-costs.md`. The containers, deploy and backups below are the same on both hosts.

**Coolify (decided 2026-12-22):** the server runs Coolify. Its proxy handles TLS, domains and routing, so there is no Caddy container. Two Coolify apps come from the same images: **demo** (`APP_ENV=demo`, fake providers, a site password, updated on every push to `main`) and, later, **production** (`APP_ENV=production`, released by hand). Each has its own Postgres and Redis. Step-by-step setup: `infra/runbooks/coolify-deploy.md`.

**Containers** (`infra/compose.prod.yml`, the same file for both apps):

| Container | Notes |
|---|---|
| migrate | Applies the migrations, then exits. `web`, `worker` and `tools` start only if it succeeds |
| web | Next.js standalone build. One instance at launch. Coolify's proxy routes the domain to it |
| worker | The queues from §4.8 |
| tools | Idle. Staff open a Coolify Terminal on it to run `auth:create-staff` and, on the demo, `db:seed:demo` |
| Postgres 17, Redis 7 | Separate Coolify databases, reached over Coolify's network. Redis holds queues only, no business data |

**Deploy:**
1. CI builds the `web`, `worker`, `migrate` and `tools` images on `main` and publishes them to GHCR, tagged with the git SHA. It pins the demo app's `IMAGE_TAG`, triggers Coolify and waits for completion.
2. Coolify pulls the images and starts the stack. **If migrate fails, the deploy stops** before the new `web` and `worker` start.
3. **Production release:** the "Promote to production" workflow, run by hand with a SHA on `main`, pins `IMAGE_TAG` to that commit after verifying successful CI and all four images, then deploys and waits for completion. Nothing is rebuilt.
4. Once production is live, migrations only go forward (before that, see §9 "Database during development"). To roll back, promote the previous SHA, and restore from backup only if the migration destroyed data.

**Backups:**
- **Daily:** Coolify's scheduled Postgres backup. Keep 14 on the server.
- **Off the server (before real deposits):** the same schedule also saves to S3-compatible storage (for example Cloudflare R2). Backups kept only on the server are lost with the server.
- **Hourly:** a dump of only the money and BidManager tables (`deposits`, `deposit_transactions`, `deposit_refund_requests`, `limit_*`, `bidmanager_customers`, `won_cars`, `stripe_events`), added in M9. This keeps the worst-case loss for those tables to about 1 hour.
- **Restore drill:** once before launch, then monthly, into a scratch database. Afterwards the ledger totals are checked against Stripe.
- **Later:** pgBackRest for restoring to any point in time.

**Server security:**
- SSH with keys only. Firewall open only for 22 (IP-restricted), 80 and 443. Unattended upgrades.
- Postgres and Redis are never published. **Tools reachable only through an SSH tunnel:** psql, drizzle-kit studio, redis-cli.

**Secrets:** set in each Coolify app's environment variables, never in git. `IMAGE_TAG` (a full commit SHA) picks all four images. `SITE_BASIC_AUTH` (`user:password`, demo only) puts a browser password on the whole site. Required variables:
- `APP_ENV` (`production` | `staging` | `demo` | `development`), `LOT_PROVIDER`, `KYC_PROVIDER`, `PAYMENT_PROVIDER`, `BIDDING_PROVIDER`, `VIES_PROVIDER`, `EMAIL_TRANSPORT` (production values: `apibara`, `ondato`, `stripe`, `bidmanager`, `vies`, `resend`; see "Local and demo environment")
- `DATABASE_URL`, `REDIS_URL`
- `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`
- `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` (Checkout is hosted by Stripe, so no publishable key)
- `APIBARA_API_KEY`, `APIBARA_BASE_URL`
- `BIDMANAGER_API_KEY`, `BIDMANAGER_BASE_URL` (the key is server-side only; it can read the broker's account holders' personal data)
- `ONDATO_CLIENT_ID`, `ONDATO_CLIENT_SECRET`, `ONDATO_WEBHOOK_SECRET`
- `RESEND_API_KEY`, `EMAIL_FROM`
- `TURNSTILE_SECRET_KEY`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY`
- `SENTRY_DSN`, `BETTERSTACK_HEARTBEAT_URL`

### Local and demo environment

The whole platform runs on one laptop from the same images as production. It serves two purposes: day-to-day development, and a **client demo** before anything is deployed.

**`infra/compose.yml` (dev):** `web` and `worker`, `postgres:17`, `redis:7`, and `mailpit` (catches all email, with a web inbox at `localhost:8025`). `docker compose up` followed by `pnpm db:reset` gives a working site at `http://localhost:3000`.

**External services, locally:**

| Service | Local setup |
|---|---|
| Lot data | `LOT_PROVIDER=fixtures`: replays the recorded responses in `phase-0/trial-results/`. `LOT_PROVIDER=apibara` uses the real API and spends quota. |
| Lot photos | Links to the auctions' image servers (B15). They load as long as the laptop is online. |
| Payments | **Default: `PAYMENT_PROVIDER=fake`**, a stand-in behind `PaymentProvider`. Its checkout page has "Pay by card", "Bank transfer: mark received" and "Fail". Its refunds succeed at once. Each button produces the same normalised events the Stripe handlers consume (§4.3, §4.6). `PAYMENT_PROVIDER=stripe` uses test-mode keys with `stripe listen --forward-to localhost:3000/api/webhooks/stripe`. |
| **Bidding** | **Default: `BIDDING_PROVIDER=fake`**, a stand-in behind `BiddingProvider` that keeps its customers, limits, bids and invoices in its own tables (`fake_bm_*`). The deep links open a local "BidManager (demo)" page. It shows the customer's code, limits and on/off state, and for a lot it has "Place bid $X" (refused above the limits, like BidManager) and "Win this lot" (creates an invoice). The polling jobs read these back exactly as they would from BidManager. `BIDDING_PROVIDER=bidmanager` uses the real API; it is used only for the M6 trial with one test customer, because it touches the broker's real auction accounts. |
| KYC | `KYC_PROVIDER=fake`: "Approve" and "Decline" buttons, writing the same `kyc_checks` rows and webhook path as Ondato. It also returns a fake name and address, to show the prefilled invoice details. |
| VAT numbers | `VIES_PROVIDER=fake`: numbers ending in an even digit are valid. |
| Email | SMTP to Mailpit (`EMAIL_TRANSPORT=smtp`). |
| Google sign-in | `http://localhost:3000` added as an allowed redirect URI on a dev OAuth client. |
| Turnstile | Cloudflare's published test keys, which always pass. |
| Sentry, Better Stack, backups | Off (variables left empty). |

**Demo seed** (`pnpm db:seed:demo`, idempotent, wipes only demo-tagged rows):
- Staff: an admin and a support user, both with TOTP from a fixed test secret.
- Customer A: verified, invoice details filled, $10,000 limit paid by card, BidManager access confirmed. Bids on several lots (active, not won), one won car with an open auction invoice (so the available limit is lower), and one settled car.
- Customer B: a company with a custom $40,000 limit, paid by bank transfer and still "waiting for your transfer".
- Customer C: new, with no KYC, for the sign-up flow.
- One open access request for another auction.
- Lots from the fixtures, with `sale_at` re-based to the seed time, and a sold archive.
- The published rate card from `phase-0/rate-templates/` and a fixed exchange rate.

**Demo tools** (only when `APP_ENV=demo`, in a "Demo" panel in `/admin`):
- "Win lot for customer": creates a fake BidManager invoice.
- "Make invoice overdue" and "Mark auction invoice paid".
- "Run job now" for `bidmanager.push`, `bidmanager.bids`, `bidmanager.invoices`, `won_cars.overdue`, `outbox.send` and `sync.results`.
- "Reset demo data" re-runs the seed.

With these, the full cycle (sign up → ID check → invoice details → terms → deposit → BidManager ready → open a lot in BidManager → bid → win → car shows on our site → settled → refund through support) takes about 10 minutes to show.

**Fully offline setup:** `LOT_PROVIDER=fixtures`, `KYC_PROVIDER=fake`, `PAYMENT_PROVIDER=fake`, `BIDDING_PROVIDER=fake`, `VIES_PROVIDER=fake`, `EMAIL_TRANSPORT=smtp` and the Turnstile test keys. This is the default in `.env.example`.

**Safety:** every fake provider, the SMTP email transport and the demo tools refuse to start when `APP_ENV=production`, and CI checks that the production image has `APP_ENV=production`. Demo data is tagged (`users.email` on the `@demo.invalid` domain, lots from the fixtures source) so a reset never touches real rows.

---

## 7. Quality gates

### 7.1 Tests, by milestone

| Milestone | Tests (Vitest + Testcontainers unless noted) |
|---|---|
| M1 | The constraint tests in `packages/db`, updated for the v3 tables (§9). Runs in CI. |
| M2 | **Deposit price:** rounding half up, margin applied, custom amount outside min/max/step rejected, per-customer overrides used, rate fixed on the deposit. **Stripe:** replayed event → one row; `async_payment_succeeded` before `completed` → one grant; `unpaid` checkout → no grant; refund from /admin + `refund.created` → one row; dispute events → no change. **Revoke ratio** from the deposit. Manual payment twice with one key → one deposit. **Onboarding:** deposit refused until every §4.2 step is done; VIES invalid → not saved. |
| M3 | Sync: empty feed → no lots removed. Relist → new `lot_sales` row. Null VIN → separate vehicle. |
| M5 | Pricing: at least **5 real broker invoices covering both auctions** reproduced to within €1 per line. Fee-band boundaries. Reverse calculator round-trips. |
| M6 | **Push:** a crash between `createCustomer` and saving the ID → the push stops for staff, no duplicate; a 4xx create is retried; linking an existing account keeps its code. Two changes before one push → one push of the latest version. A failed push keeps the row behind and alerts after 15 min. Wanted limits: total = sent limit, per-lot and count `null`, only US accounts assigned, under $1 available → switched off. Suspend → `active = false`. **Fake BidManager:** a bid above the limit is refused. |
| M7 | **Results:** an invoice for our customer → one won car, one message each, limit lowered; the same poll replayed → nothing new. An invoice for another BidManager customer → ignored. Cancelled invoice → car cancelled, limit restored. Settled → limit restored. Overdue → one alert. A bid on a catalogue lot links to it; a bid on another auction shows without a link. Bid status rules (active, won, not won). |
| M8 | **Refunds:** blocked with an unsettled car or an Active bid; the reservation lowers BidManager before Stripe is called; Stripe is not called until the push is confirmed; a lost Stripe response retried with the same key → one refund. Dashboard refund → revoke + alert. Access request → broker message; grant → account assigned. Playwright: the account pages and "My bids and cars". |
| M9 | Playwright, with the fakes: the full demo cycle above. Then the BidManager trial (§8, Phase 0) with one real test customer. |

### 7.2 Business alerts (the `alerts.check` job → `broker.alert` to the developer and the broker)

| Alert | Threshold |
|---|---|
| Sync is stale | No successful `sync.changes` run for 30 min |
| BidManager push behind | Any customer with `pushed_version < wanted_version` for 15 min |
| BidManager polling failing | No successful `bidmanager.bids` or `bidmanager.invoices` run for 30 min |
| Won car overdue | Due date passed and the auction invoice is still open (once per car) |
| Negative available limit | Any customer whose available limit is below zero |
| Stripe backlog | `stripe_events` unprocessed for more than 5 min |
| Refund failed or made in the Stripe dashboard | Any |
| Unmatched bank transfer | Any |
| Outbox failing | Any row `failed`, or more than 20 rows `queued` for over 5 min |
| VAT number unverified | VIES was down when a customer saved it |
| Data provider quota | `requests_used` this month > 80% of `provider.monthly_request_quota` |
| Worker down | Better Stack heartbeat missing for 3 min |

---

## 8. Roadmap

### Phase 0: Business inputs (alongside development)

| Task | Owner | Blocks |
|---|---|---|
| **BidManager support answers** the questions in `phase-0/bidmanager-api.md`, plus: the unit and currency of `bidLimits` amounts; whether "active lots" includes won but unpaid cars; the values of invoice `status` and `type`; the field path for region limits; rate limits for polling; a sandbox; and written confirmation that this API use is allowed under their terms | Developer (asks), broker (account owner) | M6 |
| **BidManager trial** with one real test customer on the broker's account: create, assign a US account, set limits, read them back, switch off and on, check that a switched-off customer can't bid, check how a won car affects the limits, then delete | Developer + broker | Launch |
| Broker confirms with Copart and IAAI that customers may bid on the broker's accounts through BidManager | Broker | Launch |
| Stripe account under the broker's company, in EUR, with EU bank transfers turned on | Broker | Launch |
| Bidding terms and privacy policy: deposit lock until settled, forfeits, refunds in EUR at the rate fixed on the deposit, customer data shared with BidManager | Broker | Launch |
| The broker's accountant confirms the invoice fields (§4.2) and the export format | Broker | M8 |
| apibara written scope, rate spreadsheets (D4), Ondato contract (D6): unchanged from v2.5 | Broker | As in v2.5 |

### Phase 1: MVP

The code repository already has M1–M5 work (sign-up, KYC, deposits for v2.5 plans, lot sync, search and lot pages, pricing). v3 reworks part of M2 and replaces the old M6–M8.

| # | Milestone | ≈ weeks | Done when |
|---|---|---|---|
| M1 | Monorepo, compose, CI/CD, Better Auth, i18n, `packages/db` | built | Constraint tests updated for v3 |
| M2′ | **Deposit rework:** preset and custom limits, EUR price from the ECB rate and margin, top-ups, manual payments, the limit ledger without reserve/consume, refund webhooks without disputes; **onboarding:** invoice details with VIES, terms acceptance, the checklist | 1.5 | M2 tests pass. A test-mode deposit by card and by bank transfer grants the right limit. |
| M3–M5 | Lot sync, search and lot pages, pricing | built | Small changes: `sync.soon` reads `auction_bids`; the reverse calculator is capped at the customer's limit; `quotes` is removed |
| M6 | **BidManager provisioning:** `BiddingProvider`, BidManager and fake adapters, wanted state and `bidmanager.push`, deep links on the account and lot pages | 2 | M6 tests pass. The fake BidManager demo page works. |
| M7 | **Results:** `bidmanager.bids`, `bidmanager.invoices`, `won_cars`, overdue job, "My bids and cars", won cars in `/admin` | 2 | M7 tests pass. |
| M8 | **Support flows and demo:** refunds with reservations, forfeit, apply to car price, suspend, access requests, invoice details export, the demo seed and panel | 1.5 | M8 tests pass. The full demo cycle runs locally. |
| M9 | Hardening: alerts, backups, restore drill, security pass, the BidManager trial | 1–2 | All §7.2 alerts fire. Restore drill done. Trial results recorded. |

Remaining work after M5: about **8–9 weeks** for one developer.

**Launch gate:**
1. The full M9 flow with the fakes, then in Stripe test mode.
2. The BidManager trial passed and recorded.
3. One **live-mode** deposit of the smallest preset, made by the broker, with a real BidManager customer created, then refunded through support. The customer is switched off before the refund.
4. For each deposit, the platform's payment and refund rows equal the gross amounts in Stripe.

### Phase 2
- **Shipping tracking** through the shipping partner's API: the car's location, status steps, and photos before container loading, on the won-car page.
- A Stripe payment for other-auction access fees, if such requests become common.
- Canadian auctions, once BidManager confirms the currency of its limits.
- Invoices generated by the platform, if the broker wants them.
- Saved-search alerts (email).
- Broker alerts by Telegram as well as email (removed from the MVP in December 2026).
- Sold-price pages for SEO, and "similar cars sold for…".
- Vehicle history reports, a referral programme.
- Storing photos (R2), if expired links become a real problem (B15).
- Typesense, if the search speed target is missed.

### Phase 3
- Restoring Postgres to any point in time.
- Free-text search turned into filters.
- A Telegram mini-app or mobile app.
- More destination ports.

---

## 9. Database schema

The schema lives in `packages/db/schema.ts`. v3 changes it as follows. Until the first production deploy the database is rebuilt from scratch (`pnpm db:reset`), so no data migration is needed.

| Group | Tables after v3 | Change from v2.5 |
|---|---|---|
| Auth (Better Auth) | `user`, `session`, `account`, `verification`, `two_factor` | Role `operator` renamed `support` |
| Customers | `customer_profiles`, `kyc_checks`, **`access_requests`** | Profile gains: street, postcode, contact person, `invoice_details_locked_at`, `terms_version`, `terms_accepted_at`, `suspended_at` and reason (replacing `bidding_blocked_*`), and overrides `deposit_percent_override`, `max_limit_usd_override`. `access_requests` is new. |
| Catalogue | `vehicles`, `lots`, `lot_raw`, `lot_sales`, `yards`, `sync_runs` | No change |
| Plans & money | `plans`, `deposits`, `deposit_transactions`, `deposit_refund_requests`, `stripe_events`, **`limit_accounts`**, **`limit_entries`** | `plans` holds presets (`limit_usd_cents`); `plan_versions` is removed. `deposits` gains `deposit_usd_cents`, `ecb_rate`, `fx_margin_percent`, `applied_rate`, and renames `grants_buying_power_usd_cents` to `grants_limit_usd_cents`; it loses `plan_version_id`, `upgrades_deposit_id` and `refund_requested_at`. `payment_method` gains `manual`. Transaction kinds lose the three `dispute_*` kinds; `tx_origin` gains `manual`. `buying_power_accounts/entries` are renamed `limit_accounts/entries`, keep only `granted`, and lose the kinds `reserve`, `release`, `consume`, `restore`. |
| Pricing | `rate_cards`, `ports`, `auction_fee_bands`, `towing_rates`, `ocean_rates`, `fixed_fees`, `tax_rates`, `fx_rates` | `quotes` is removed |
| BidManager | **`bidmanager_customers`**, **`auction_bids`**, **`won_cars`** | New. Replaces `bids` and `bid_events`, and the enums `bid_status` and `bid_payment_status` |
| Features / admin | `favorites`, `saved_searches`, `notifications`, `site_settings`, `audit_log` | `actor_type`: `operator` → `support`, adds `bidmanager` |

**New tables:**
- `bidmanager_customers`: `user_id` (unique), `external_id` (unique), `code`, `wanted_active`, `wanted_limits` (jsonb), `wanted_version`, `pushed_version`, `pushed_at`, `last_error`, `next_attempt_at`.
- `auction_bids`: `external_id` (unique), `user_id`, `provider`, `provider_region`, `lot_number`, `lot_id` (nullable link to `lots`), `amount_usd_cents`, `type`, `auction_phase`, `app`, `auction_account`, `captured_at`.
- `won_cars`: `invoice_external_id` (unique), `user_id`, `provider`, `lot_number`, `vin`, `lot_id` (nullable), `bid_usd_cents`, `invoice_total_usd_cents`, `due_usd_cents`, `due_date`, `invoice_open`, `invoice_status`, `image_url`, `invoice_lot` (jsonb), `status` (`unsettled`, `settled`, `closed_forfeit`, `cancelled`), `settled_at`, `settled_by`, `closed_at`, `close_reason`, `overdue_alerted_at`. Phase 2 links shipments to this table.
- `access_requests`: `user_id`, `auction_name`, `note`, `status`, `handled_by`, `granted_account_id`, `staff_notes`, timestamps.

**What the database enforces:**
- one BidManager customer per user, and unique BidManager IDs for customers, bids and invoices;
- `pushed_version ≤ wanted_version`;
- non-negative `granted`, positive amounts;
- unique idempotency keys on limit entries, admin deposit actions and refund reservations;
- one row per Stripe object and kind;
- one active rate card;
- foreign keys on every reference column.

**What application code enforces:** the onboarding gate (§4.2), the deposit price rules (§4.3), the refund checks and order (§4.6), and the wanted-state calculation (§4.4).

**Conventions** (unchanged): money in whole cents with the currency in the column name; provider data on `lots` written only by sync; staff-owned columns written only by `/admin`. BidManager amounts are stored in USD cents after the unit check in §10.

---

## 10. Open items

| ID | Question | Owner | Provisional default | Blocks |
|---|---|---|---|---|
| ~~E1~~ | Unit and currency of BidManager `bidLimits` amounts | Answered 2026-12-18 | Whole units of the lot's currency (USD for US lots); `null` = no limit. We set only `activeLotsAmountLimit` | M6 |
| ~~E2~~ | Does BidManager's "active lots" include won but unpaid cars? | Answered 2026-12-18 | Yes: BidManager lowers the limit itself until the invoice is paid, so `limits.subtract_unsettled_wins = false` | M6 |
| **E4** | How a cancelled or relisted win looks (type and status values answered 2026-12-18) | BidManager support / trial | Wins are invoices with `type = LOT`; status `CANCELED` or `canceled = true` cancels; a `RELIST` invoice alerts the broker | M7 |
| ~~E5~~ | Polling rate limits, and a sandbox | Answered 2026-12-18 | 60 requests/min, no webhooks, no sandbox: throttle the client, test with one real customer | M6 |
| **E6** | Is our API use allowed under BidManager's terms? | Broker, with BidManager | Assumed yes, pending written confirmation | Launch |
| **E7** | Copart and IAAI permission for customers bidding on the broker's accounts through BidManager | Broker | Assumed yes, as today | Launch |
| **E8** | Invoice fields and export format | Broker's accountant | The §4.2 fields; CSV export | M8 |
| **E9** | Bidding terms text | Broker | Placeholder text in the demo | Launch |
| D4 | Which rates does the broker not have yet, and what format are the spreadsheets in? | Broker | Missing rates show "price on request" | M5 |
| D5 | Broker alert recipients | Broker | Email only (Telegram moved to Phase 2), recipients set in Settings | M7 |
| D6 | Ondato or Veriff? | Developer | Ondato | M2′ |
| D9 | Languages at launch | Broker | LT + EN | M1 |
| D11 | Phone (SMS) verification on top of KYC? | Broker | No. The phone number is collected but not verified. | M2′ |

**Closed by v3:** E3 (deep link formats, §4.4), A1 (same-lot rules: bidding happens in BidManager), D1 (customers bid themselves: adopted, C1), D2 (refunds with open bids: blocked, done by support, C7), D3 (limit after a win: comes back when the auction invoice is paid; the deposit stays locked until the car is settled, C6), D7 (deposit currency: EUR charge, USD limit, C3), D8 (Buy Now: whatever BidManager allows the customer; not on our site), D10 (plans: presets and custom limits, C2).

### Development defaults

The build doesn't wait for the open items. Each one has a default. When an answer arrives, change the default and update the texts and screens.

| Question | Development default | Change by |
|---|---|---|
| Preset plans | $5,000 / $10,000 / $25,000 | Admin data |
| Deposit percentage | 10% | Setting `deposit.percent` |
| Custom limits | $2,000 to $100,000, in $500 steps | Settings `deposit.custom_*` |
| Exchange rate margin | 2% on the ECB rate | Setting `deposit.fx_margin_percent` |
| Dealer terms | Per-customer overrides in `/admin` | Admin data |
| Unsettled won cars lower the limit we send | No: BidManager holds unpaid wins itself (E2) | Setting `limits.subtract_unsettled_wins` |
| Payment deadline for a won car | The auction invoice's due date | Code |
| Payment methods | Card and EUR bank transfer through Stripe, plus manual payments recorded by staff | Code |
| Refund timing | Back to the original payment method, in EUR, no fee kept | Text |
| Unpaid car | Staff forfeit up to the whole deposit, close the car, and may suspend the customer | Admin action |
| Deposit towards the car | Allowed as a staff action ("apply to car price") | Admin action |
| Auctions | US Copart and IAAI only | Setting `bidmanager.account_ids` |
| Stripe | Fake payments locally; the developer's test account until the broker's exists | Env (`PAYMENT_PROVIDER`, keys) |
| BidManager | Fake BidManager locally and in the demo | Env (`BIDDING_PROVIDER`) |
| D4 rates | The example rows in `phase-0/rate-templates/` | Admin data (CSV import) |
| Customs | 10% duty, import VAT 21% (`tax_rates.csv`) | Admin data |
| Export port | Cheapest port for the yard; the customer can pick another on the lot page | Code |
| Delivery | Klaipėda port only, "30–50 days" | Text, admin data |
| D5 broker alerts | Email (Mailpit locally) | Setting |
| Staff | Any number of `support` and `admin` logins, each with TOTP | Admin data |
| D9 languages | LT + EN | Code (translation files) |
| D11 phone | Collected, not verified by SMS | Code |
| Countries | Anyone in the EU may register. Delivery to Klaipėda only | Code |
| Contact details | Placeholders in brackets, e.g. "[Broker phone]" | Text (`site_settings` contact keys) |
| Catalogue access | Public | Setting `catalogue.requires_sign_in` = false |
