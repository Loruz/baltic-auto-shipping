# @bas/search

Catalogue search on Postgres (plan `docs/IMPLEMENTATION-PLAN.md` §3, B7, A2, M4). Typesense can be added behind this package later.

- `src/params.ts`: URL query ⇄ `CatalogueFilters` (every filter lives in the address, so searches can be shared and saved).
- `src/catalogue.ts`: `searchLots`, `catalogueFacets` (each facet ignores its own filter), `getLotDetail`, `vinHistory`, `similarSales` (PriceRange), `homeLots`, `popularMakes`.
- Open catalogue: `upcoming`/`live`, not hidden by staff, and no more than 12 hours past the sale date. Staff legend overrides win.
- Bids close `BIDDING_CUTOFF_MINUTES` (60) before the sale (B12); M6 moves it to the `bidding.cutoff_minutes` setting.
- Migration `0003_search.sql`: `pg_trgm` with trigram indexes on make and model, plus a partial index for open lots by sale time.
