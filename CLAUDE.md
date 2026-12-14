# Baltic Auto Shipping

Car auction platform. The plan is `docs/IMPLEMENTATION-PLAN.md` (v3: customers bid live in BidManager;
decisions C1–C13 and the kept B-decisions in §2, flows in §4, milestones in §8, development defaults in §10). Architecture and dependency rules are in
`docs/ARCHITECTURE.md`; read it before adding a package or crossing package boundaries.

## Commands

- `pnpm lint && pnpm typecheck && pnpm test`: run all three before calling work done.
- `pnpm infra:up && pnpm db:migrate`: local Postgres, Redis and Mailpit.
- `pnpm db:constraint-tests`: database rule tests, on a scratch database.
- `pnpm --filter @bas/<name> <script>`: run in one package.

## Conventions

- **Money:** integer cents (`bigint`, mode number). The name carries the currency: `_usd_cents`,
  `_eur_cents`. Never floats. Bidding limits and auction amounts are USD; deposits, refunds and
  forfeits are EUR, at the rate fixed on each deposit (C3). Exchange rates are `numeric` strings.
- **Time:** `timestamptz` in UTC. `lots.sale_at` is the auction session start.
- **Status types come from the DB enums** (`typeof depositStatus.enumValues[number]`). Don't
  redeclare them.
- **External services sit behind interfaces**, switched by env (`LOT_PROVIDER`, `KYC_PROVIDER`,
  `PAYMENT_PROVIDER`, …). Stand-ins must never run when `APP_ENV=production`.
- **Packages never import apps; `web` and `worker` never import each other.**
- **Imports inside packages use explicit `.ts` extensions** (`./env.ts`). In `apps/web`, use the
  `@/` alias.
- **UI:** build from `@/components/ui` (shadcn/ui on Radix) and design-system tokens by name
  (`bg-brand`, `text-ink-muted`, `text-heading-m`). Never hex values or Tailwind's default palette
  (`slate-*`, `blue-*`). `tokens.css` is generated; see docs/ARCHITECTURE.md "UI".
- **Dependencies are pinned to exact versions.**
- **Schema changes before the first production deploy:** edit `schema.ts` and regenerate
  `0000_init.sql`; don't stack migrations (§9).
- **Work waiting on the broker or BidManager** is an open item in plan §10. Build the development
  default from §10 instead.
