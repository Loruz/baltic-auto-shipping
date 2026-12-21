-- Preset bidding limits and deposit settings (IMPLEMENTATION-PLAN §4.3, §10 "Development defaults").
-- The broker edits them in /admin. A deposit stores its own price, so edits never change past ones.
INSERT INTO "plans" ("code", "name", "limit_usd_cents", "sort_order") VALUES
  ('starter', 'Starter', 500000, 10),
  ('standard', 'Standard', 1000000, 20),
  ('pro', 'Pro', 2500000, 30)
ON CONFLICT ("code") DO NOTHING;
