# @bas/bidmanager

BidManager integration (plan §4.4, §4.5): customers bid live in BidManager on the broker's shared
US Copart and IAAI accounts. API notes: `docs/phase-0/bidmanager-api.md`.

- `types.ts`: the `BiddingProvider` interface. `http.ts` is the real API; `fake.ts` keeps the same
  data in our own `fake_bm_*` tables, plus the demo actions behind `/fake/bidmanager` (place a bid,
  win a lot, mark an invoice paid or overdue). `createBiddingProvider` picks one by
  `BIDDING_PROVIDER`.
- `wanted.ts`: what BidManager should have for a customer. Available limit (what the customer
  sees) = deposits' limit − refunds in progress − won cars with an unpaid invoice. BidManager holds
  unpaid wins itself, so the total sent leaves them in; per-lot and count limits are `null`. Under
  $1 to send, or suspended, means switched off.
- `push.ts`: the `bidmanager.push` job. Any change calls `requestBiddingSync` (`@bas/db`), which
  bumps `wanted_version`; the job computes the state, creates the customer on first use (behind a
  committed "create started" mark, since BidManager has nothing unique to search by), assigns the
  US accounts, and records `pushed_version`.
- `link.ts`: staff link an existing BidManager customer by ID or code, or retry a create whose
  answer was lost.
- `http.ts`: the real API, paced to 50 requests a minute, with retries after HTTP 429.
- `poll.ts`: `bidmanager.bids` and `bidmanager.invoices` read bids and auction invoices back. A new
  invoice is a won car (`LOT` type; a `CANCELED` status or flag cancels it, a `RELIST` invoice alerts
  the broker). It blocks refunds until support settles it. `won_cars.overdue` alerts the
  broker once per overdue invoice.
- `accounts.ts`: what the site shows: bidding access, "My bids and cars", the admin won-car list
  and settling.
- `links.ts`: the sign-in and lot deep links. It has no imports, so client code can use it.
