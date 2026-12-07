# @bas/auctions

Lot data (plan `docs/IMPLEMENTATION-PLAN.md` §4.1, B3, B7, B15):

- `src/types.ts`: the `LotDataProvider` boundary and the normalised `ProviderLot`.
- `src/apibara/normalize.ts`: apibara vehicle record → `ProviderLot` (mapping rules from the Phase 0 trial).
- `src/fixtures.ts`: `LOT_PROVIDER=fixtures`, replays `docs/phase-0/trial-results/` with sale dates moved so the first sale is the next 17:00 UTC.
- `src/sync.ts`: writes lots, vehicles, yards, `lot_raw` and `lot_sales`; the `sync.changes`, `sync.refresh` and `sync.results` jobs, each recorded in `sync_runs`.

Load the whole demo catalogue at once: `pnpm lots:load-fixtures`. The apibara HTTP adapter is the next step.
