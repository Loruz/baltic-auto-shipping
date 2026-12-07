# @bas/auctions

Lot data (plan `docs/IMPLEMENTATION-PLAN.md` §4.1, B3, B7, B15):

- `src/types.ts`: the `LotDataProvider` boundary and the normalised `ProviderLot`.
- `src/apibara/normalize.ts`: apibara vehicle record → `ProviderLot` (mapping rules from the Phase 0 trial).
- `src/apibara/client.ts`: HTTP client. Counts billed requests, reads the quota headers, stops at a reserve (200 left), retries 429/5xx, raises `CursorExpiredError` on `410 cursor_expired`.
- `src/apibara/provider.ts`: `LOT_PROVIDER=apibara`. Three filtered change streams (terminal events, reschedules, new lots), each with its own cursor inside the one stored cursor; slices by platform and sale day (`auction_date_from/to`) or undated (`auction_date_pending`). Sale results arrive on the terminal stream, so `getSaleResults` makes no request.
- `src/fixtures.ts`: `LOT_PROVIDER=fixtures`, replays `docs/phase-0/trial-results/` with sale dates moved so the first sale is the next 17:00 UTC.
- `src/sync.ts`: writes lots, vehicles, yards, `lot_raw` and `lot_sales`; the `sync.changes`, `sync.refresh` and `sync.results` jobs, each recorded in `sync_runs`.

Load the whole demo catalogue at once: `pnpm lots:load-fixtures`.

Check the live API with at most 10 requests and no database writes: `pnpm --filter @bas/worker apibara:check`.

Quota: the change streams cost about 9k requests a month; each refresh run spends `SYNC_REFRESH_REQUESTS_PER_RUN` (25 ≈ 72k a month, for apibara Pro; 6 ≈ 17k, for the 30k plan).
