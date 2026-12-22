/**
 * Rate cards in Postgres (plan §5 "Rate cards"): copy the active card to a draft, replace a draft's
 * tables from CSV, publish. Published and archived cards are never edited.
 */
import type { Db, Tx } from "@bas/db";
import {
  auctionFeeBands,
  auditLog,
  fixedFees,
  oceanRates,
  ports,
  rateCards,
  taxRates,
  towingRates,
  yards,
} from "@bas/db/schema";
import { asc, desc, eq, inArray } from "drizzle-orm";
import { parseCsv } from "./csv.ts";
import {
  RATE_TABLES,
  readRateTable,
  type RateTableProblem,
  writeRateTable,
  type CsvContext,
  type RateTable,
  type RateTableRows,
} from "./rate-tables.ts";
import { PORT_KINDS, type Port, type RateCard } from "./types.ts";

export const PRICING_ERRORS = ["RATE_CARD_NOT_FOUND", "NOT_A_DRAFT", "NAME_REQUIRED"] as const;
export type PricingErrorCode = (typeof PRICING_ERRORS)[number];

export class PricingError extends Error {
  constructor(readonly code: PricingErrorCode) {
    super(code);
    this.name = "PricingError";
  }
}

export type RateCardStatus = (typeof rateCards.$inferSelect)["status"];

const STORES = {
  auction_fee_bands: auctionFeeBands,
  towing_rates: towingRates,
  ocean_rates: oceanRates,
  fixed_fees: fixedFees,
  tax_rates: taxRates,
} as const;
// One shape for the generic reads and writes below; each table has `id` and `rate_card_id`.
type Store = typeof auctionFeeBands;

/** A table's rows in import order, without their own id and card id. */
async function tableRows<T extends RateTable>(
  db: Db | Tx,
  table: T,
  cardId: number,
): Promise<RateTableRows[T][]> {
  const store = STORES[table] as unknown as Store;
  const rows = await db
    .select()
    .from(store)
    .where(eq(store.rateCardId, cardId))
    .orderBy(asc(store.id));
  return rows.map(({ id: _id, rateCardId: _card, ...row }) => row) as unknown as RateTableRows[T][];
}

async function insertRows<T extends RateTable>(
  tx: Tx,
  table: T,
  cardId: number,
  rows: RateTableRows[T][],
) {
  if (rows.length === 0) return;
  const store = STORES[table] as unknown as Store;
  await tx.insert(store).values(rows.map((row) => ({ ...row, rateCardId: cardId })) as never);
}

const portRow = ({ id, code, name, country, kind, isActive }: typeof ports.$inferSelect): Port => ({
  id,
  code,
  name,
  country,
  kind,
  isActive,
});

export async function listPorts(db: Db | Tx): Promise<Port[]> {
  return (await db.select().from(ports).orderBy(asc(ports.kind), asc(ports.code))).map(portRow);
}

export async function loadRateCard(db: Db | Tx, cardId: number): Promise<RateCard | null> {
  const [card] = await db.select().from(rateCards).where(eq(rateCards.id, cardId));
  if (!card) return null;
  const [portList, feeBands, towing, ocean, fixedFeeRows, taxes] = await Promise.all([
    listPorts(db),
    tableRows(db, "auction_fee_bands", cardId),
    tableRows(db, "towing_rates", cardId),
    tableRows(db, "ocean_rates", cardId),
    tableRows(db, "fixed_fees", cardId),
    tableRows(db, "tax_rates", cardId),
  ]);
  return {
    id: card.id,
    name: card.name,
    ports: portList,
    feeBands,
    towing,
    ocean,
    fixedFees: fixedFeeRows,
    taxes,
  };
}

/** The card customers see; null until the first card is published. */
export async function loadActiveRateCard(db: Db): Promise<RateCard | null> {
  const [active] = await db
    .select({ id: rateCards.id })
    .from(rateCards)
    .where(eq(rateCards.status, "active"));
  return active ? loadRateCard(db, active.id) : null;
}

export interface RateCardSummary {
  id: number;
  name: string;
  status: RateCardStatus;
  notes: string | null;
  createdAt: Date;
  publishedAt: Date | null;
}

/** Drafts and the active card first, then archived cards newest first. */
export async function listRateCards(db: Db): Promise<RateCardSummary[]> {
  const cards = await db
    .select({
      id: rateCards.id,
      name: rateCards.name,
      status: rateCards.status,
      notes: rateCards.notes,
      createdAt: rateCards.createdAt,
      publishedAt: rateCards.publishedAt,
    })
    .from(rateCards)
    .orderBy(desc(rateCards.createdAt), desc(rateCards.id));
  const rank: Record<RateCardStatus, number> = { draft: 0, active: 1, archived: 2 };
  return cards.sort((a, b) => rank[a.status] - rank[b.status]);
}

export async function rateCardSummary(db: Db | Tx, cardId: number): Promise<RateCardSummary> {
  const [card] = await db.select().from(rateCards).where(eq(rateCards.id, cardId));
  if (!card) throw new PricingError("RATE_CARD_NOT_FOUND");
  return card;
}

/** Ports, and the yards that towing rows of these cards name (all yards when importing). */
export async function csvContext(db: Db | Tx, { yardIds }: { yardIds?: number[] } = {}) {
  const yardRows =
    yardIds && yardIds.length === 0
      ? []
      : await db
          .select({ id: yards.id, source: yards.source, code: yards.externalCode })
          .from(yards)
          .where(yardIds ? inArray(yards.id, yardIds) : undefined);
  return { ports: await listPorts(db), yards: yardRows } satisfies CsvContext;
}

/** One table of a card as CSV, for the editor and for download. */
export async function exportRateTable(db: Db, cardId: number, table: RateTable): Promise<string> {
  const rows = await tableRows(db, table, cardId);
  const yardIds =
    table === "towing_rates"
      ? (rows as RateTableRows["towing_rates"][]).flatMap((r) =>
          r.yardId === null ? [] : [r.yardId],
        )
      : [];
  return writeRateTable(table, rows, await csvContext(db, { yardIds }));
}

async function draftForUpdate(tx: Tx, cardId: number) {
  const [card] = await tx.select().from(rateCards).where(eq(rateCards.id, cardId)).for("update");
  if (!card) throw new PricingError("RATE_CARD_NOT_FOUND");
  if (card.status !== "draft") throw new PricingError("NOT_A_DRAFT");
  return card;
}

/**
 * A new draft: a copy of the active card (empty when none is active yet), a copy of the card with
 * the given id, or an empty card.
 */
export async function createDraft(
  db: Db,
  input: {
    userId: string | null;
    source: "active" | "empty" | number;
    name?: string;
    /** Default names in the staff member's language; `copy` holds `{name}`. */
    names?: { empty: string; copy: string };
  },
): Promise<number> {
  return db.transaction(async (tx) => {
    const [source] =
      input.source === "empty"
        ? []
        : await tx
            .select()
            .from(rateCards)
            .where(
              input.source === "active"
                ? eq(rateCards.status, "active")
                : eq(rateCards.id, input.source),
            );
    if (typeof input.source === "number" && !source) throw new PricingError("RATE_CARD_NOT_FOUND");
    const [draft] = await tx
      .insert(rateCards)
      .values({
        name:
          input.name?.trim() ||
          (source
            ? (input.names?.copy ?? "{name} (copy)").replace("{name}", source.name)
            : (input.names?.empty ?? "New rate card")),
        status: "draft",
        createdBy: input.userId,
      })
      .returning({ id: rateCards.id });
    if (source) {
      for (const table of RATE_TABLES)
        await insertRows(tx, table, draft!.id, await tableRows(tx, table, source.id));
    }
    return draft!.id;
  });
}

export async function renameDraft(db: Db, input: { cardId: number; name: string; notes: string }) {
  const name = input.name.trim();
  if (!name) throw new PricingError("NAME_REQUIRED");
  await db.transaction(async (tx) => {
    await draftForUpdate(tx, input.cardId);
    await tx
      .update(rateCards)
      .set({ name, notes: input.notes.trim() || null })
      .where(eq(rateCards.id, input.cardId));
  });
}

export type ReplaceResult =
  | { ok: true; count: number }
  /** `problems`, when given, are the same as `errors` as data, for translation. */
  | { ok: false; errors: string[]; problems?: RateTableProblem[] };

/** Replaces one table of a draft with the rows of a CSV file; nothing changes on any error. */
export async function replaceRateTable(
  db: Db,
  input: { cardId: number; table: RateTable; csv: string },
): Promise<ReplaceResult> {
  const parsed = readRateTable(input.table, input.csv, await csvContext(db));
  if (!parsed.ok) return parsed;
  await db.transaction(async (tx) => {
    await draftForUpdate(tx, input.cardId);
    const store = STORES[input.table] as unknown as Store;
    await tx.delete(store).where(eq(store.rateCardId, input.cardId));
    await insertRows(tx, input.table, input.cardId, parsed.rows);
  });
  return { ok: true, count: parsed.rows.length };
}

/** Makes a draft the active card and archives the previous one, in one transaction. */
export async function publishRateCard(db: Db, input: { cardId: number; userId: string | null }) {
  await db.transaction(async (tx) => {
    await draftForUpdate(tx, input.cardId);
    const archived = await tx
      .update(rateCards)
      .set({ status: "archived" })
      .where(eq(rateCards.status, "active"))
      .returning({ id: rateCards.id });
    await tx
      .update(rateCards)
      .set({ status: "active", publishedAt: new Date(), publishedBy: input.userId })
      .where(eq(rateCards.id, input.cardId));
    await tx.insert(auditLog).values({
      actorUserId: input.userId,
      action: "rate_card.publish",
      entityType: "rate_card",
      entityId: String(input.cardId),
      before: { activeCardId: archived[0]?.id ?? null },
      after: { activeCardId: input.cardId },
    });
  });
}

/** Deletes a draft and its rows (they cascade). Published cards stay for the quotes that used them. */
export async function deleteDraft(db: Db, cardId: number) {
  await db.transaction(async (tx) => {
    await draftForUpdate(tx, cardId);
    await tx.delete(rateCards).where(eq(rateCards.id, cardId));
  });
}

/**
 * Adds or updates ports from CSV (`code,name,country,kind`). Ports are shared by every card, so a
 * port is never deleted here; ports missing from the file are left as they are.
 */
export async function importPorts(db: Db, csv: string): Promise<ReplaceResult> {
  const errors: string[] = [];
  const rows = parseCsv(csv).records.flatMap(({ line, cells }) => {
    const kind = PORT_KINDS.find((k) => k === cells.kind);
    if (!cells.code || !cells.name || !/^[A-Z]{2}$/.test(cells.country ?? "") || !kind) {
      errors.push(
        `Line ${line}: needs code, name, a two-letter country and kind (${PORT_KINDS.join(" or ")})`,
      );
      return [];
    }
    return [{ code: cells.code.toUpperCase(), name: cells.name, country: cells.country!, kind }];
  });
  if (errors.length) return { ok: false, errors };
  for (const port of rows)
    await db
      .insert(ports)
      .values(port)
      .onConflictDoUpdate({
        target: ports.code,
        set: { name: port.name, country: port.country, kind: port.kind },
      });
  return { ok: true, count: rows.length };
}
