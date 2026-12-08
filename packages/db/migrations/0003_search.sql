-- Catalogue search on Postgres (IMPLEMENTATION-PLAN M4, B7): trigram matching for make and model
-- typed into the header search, plus the index the catalogue's open-lot queries use.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "vehicles_make_trgm_idx" ON "vehicles" USING gin ("make" gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "vehicles_model_trgm_idx" ON "vehicles" USING gin ("model" gin_trgm_ops);
--> statement-breakpoint
-- Open catalogue: visible upcoming/live lots by sale time (the default sort).
CREATE INDEX IF NOT EXISTS "lots_open_sale_idx" ON "lots" ("sale_at", "id")
  WHERE "hidden_at" IS NULL AND "status" IN ('upcoming', 'live');
