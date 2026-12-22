/** Rate cards and exchange rates against a real, freshly migrated Postgres. */
import { createDb, type Db } from "@bas/db";
import { auditLog, rateCards } from "@bas/db/schema";
import { openScratchDatabase } from "@bas/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createDraft,
  exportRateTable,
  fetchEcbRate,
  importPorts,
  latestFxRate,
  listRateCards,
  loadActiveRateCard,
  loadRateCard,
  parseEcbDaily,
  PricingError,
  publishRateCard,
  replaceRateTable,
  saveFxRate,
  type PricingErrorCode,
} from "./server.ts";

const baseUrl = process.env.DATABASE_URL;

const TAXES = "code,rate_percent,basis\ncustoms_duty,0,CIF\nimport_vat,21,CIF + duty";
const OCEAN = "from_port_code,to_port_code,price_usd\nUS-NJ,LT-KLJ,1150";

async function refused(code: PricingErrorCode, run: Promise<unknown>) {
  await expect(run).rejects.toEqual(new PricingError(code));
}

describe.skipIf(!baseUrl)("rate cards against Postgres", () => {
  let db: Db;
  let close: () => Promise<void>;

  beforeAll(async () => {
    const scratch = await openScratchDatabase(baseUrl!, "pricing_test");
    const handle = createDb(scratch.url, { max: 2 });
    db = handle.db;
    close = async () => {
      await handle.client.end();
      await scratch.drop();
    };
    const ports = await importPorts(
      db,
      "code,name,country,kind\nUS-NJ,Newark,US,us_export\nLT-KLJ,Klaipėda,LT,eu_import",
    );
    expect(ports).toEqual({ ok: true, count: 2 });
  });
  afterAll(() => close?.());

  it("builds a draft from CSV, publishes it and copies it into the next draft", async () => {
    expect(await loadActiveRateCard(db)).toBeNull();
    const first = await createDraft(db, { userId: null, source: "active" });
    expect(await replaceRateTable(db, { cardId: first, table: "tax_rates", csv: TAXES })).toEqual({
      ok: true,
      count: 2,
    });
    expect(await replaceRateTable(db, { cardId: first, table: "ocean_rates", csv: OCEAN })).toEqual(
      { ok: true, count: 1 },
    );
    await publishRateCard(db, { cardId: first, userId: null });

    const active = await loadActiveRateCard(db);
    expect(active?.id).toBe(first);
    expect(active?.taxes.map((t) => [t.code, t.ratePercent])).toEqual([
      ["customs_duty", "0.000"],
      ["import_vat", "21.000"],
    ]);
    expect(await exportRateTable(db, first, "ocean_rates")).toBe(
      "from_port_code,to_port_code,vehicle_type,method,price_usd,transit_days_min,transit_days_max\nUS-NJ,LT-KLJ,car,container,1150.00,,\n",
    );

    // The next draft starts as a copy; publishing it archives the first card.
    const second = await createDraft(db, { userId: null, source: "active" });
    const copy = await loadRateCard(db, second);
    expect(copy?.taxes).toEqual(active?.taxes);
    expect(copy?.ocean).toEqual(active?.ocean);
    await publishRateCard(db, { cardId: second, userId: null });
    expect((await listRateCards(db)).map((c) => [c.id, c.status])).toEqual([
      [second, "active"],
      [first, "archived"],
    ]);

    const [log] = await db
      .select()
      .from(auditLog)
      .where(eq(auditLog.entityId, String(second)));
    expect(log).toMatchObject({ action: "rate_card.publish", before: { activeCardId: first } });
  });

  it("never edits a published card and keeps a draft unchanged on a bad file", async () => {
    const [active] = await db.select().from(rateCards).where(eq(rateCards.status, "active"));
    await refused(
      "NOT_A_DRAFT",
      replaceRateTable(db, { cardId: active!.id, table: "tax_rates", csv: TAXES }),
    );
    await refused("NOT_A_DRAFT", publishRateCard(db, { cardId: active!.id, userId: null }));

    const draft = await createDraft(db, { userId: null, source: "active" });
    const bad = await replaceRateTable(db, {
      cardId: draft,
      table: "tax_rates",
      csv: "code,rate_percent,basis\nimport_vat,lots,CIF",
    });
    expect(bad).toMatchObject({
      ok: false,
      errors: ['Line 2, rate_percent: "lots" is not a number like 21 or 5.5'],
    });
    expect((await loadRateCard(db, draft))?.taxes).toHaveLength(2);
    await refused("RATE_CARD_NOT_FOUND", createDraft(db, { userId: null, source: 999_999 }));
  });
});

describe.skipIf(!baseUrl)("exchange rates against Postgres", () => {
  let db: Db;
  let close: () => Promise<void>;

  beforeAll(async () => {
    const scratch = await openScratchDatabase(baseUrl!, "fx_test");
    const handle = createDb(scratch.url, { max: 2 });
    db = handle.db;
    close = async () => {
      await handle.client.end();
      await scratch.drop();
    };
  });
  afterAll(() => close?.());

  it("uses Friday's rate on the weekend and stores the ECB file inverted", async () => {
    await saveFxRate(db, { date: "2026-12-04", usdToEur: "0.860000", source: "ECB" });
    expect(await latestFxRate(db, "2026-12-06")).toEqual({
      date: "2026-12-04",
      usdToEur: "0.860000",
    });
    expect(await latestFxRate(db, "2026-12-03")).toBeNull();

    const xml =
      "<Cube time='2026-12-07'><Cube currency='JPY' rate='170.1'/><Cube currency='USD' rate='1.1561'/></Cube>";
    expect(parseEcbDaily(xml)).toEqual({ date: "2026-12-07", usdToEur: "0.864977" });
    const fakeFetch = (async () => new Response(xml)) as unknown as typeof fetch;
    await fetchEcbRate(db, fakeFetch);
    expect(await latestFxRate(db, "2026-12-08")).toEqual({
      date: "2026-12-07",
      usdToEur: "0.864977",
    });
  });
});
