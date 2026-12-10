# @bas/pricing

Landed-cost calculator (plan §4.6, B9): one pure function over a versioned rate card and the ECB
USD → EUR rate. Nothing is stored on lots (A2); lot pages and `/calculator` calculate on the fly.

| Entry                 | What it holds                                                                                        |
| --------------------- | ---------------------------------------------------------------------------------------------------- |
| `@bas/pricing`        | `calculateLandedCost`, `maxBidForTarget`, `routeOptions`, CSV rate tables. Pure; safe in the browser |
| `@bas/pricing/server` | Rate cards in Postgres (draft → publish), CSV import, ECB rate fetch (`fx.fetch`)                    |

Rules worth knowing:

- Every line is rounded to whole cents, half up; the total is the sum of the rounded lines.
- A fee band covers `price_from ≤ bid < price_to`; an empty `price_to` has no upper limit.
- A missing rate makes that line "price on request" and the total null.
- `ev_surcharge` applies only when the customer ticks electric or hybrid (`OPTION_FEES`).

`example-rate-card/` holds **example** rates in the broker template layout (plan D4). Load them with
`pnpm --filter @bas/pricing rates:example`: it imports a draft and publishes it when no card is
active yet. It refuses to run when `APP_ENV=production`. The broker's real rates replace them
through /admin/rates, which takes the same CSV files.
