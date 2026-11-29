-- Default plans (IMPLEMENTATION-PLAN §10, D10): deposit in EUR, buying power in USD (B14).
-- The broker edits them in /admin, which creates new plan_versions rows.
INSERT INTO "plans" ("code", "name", "sort_order") VALUES
  ('basic', 'Basic', 10),
  ('standard', 'Standard', 20),
  ('pro', 'Pro', 30)
ON CONFLICT ("code") DO NOTHING;
--> statement-breakpoint
INSERT INTO "plan_versions" ("plan_id", "version", "deposit_eur_cents", "buying_power_usd_cents", "max_active_bids")
SELECT p."id", 1, v.deposit, v.power, v.bids
FROM (VALUES
  ('basic', 135000, 1000000, 2),
  ('standard', 270000, 3000000, 5),
  ('pro', 450000, 5000000, 10)
) AS v(code, deposit, power, bids)
JOIN "plans" p ON p."code" = v.code
ON CONFLICT ("plan_id", "version") DO NOTHING;
