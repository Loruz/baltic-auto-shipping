"use server";

/**
 * Admin buttons for rate cards (plan §5 "Rate cards"). Every action re-checks the admin role;
 * expected refusals come back as `?error=CODE` on the page that sent them.
 */
import { RATE_TABLES, type RateTable } from "@bas/pricing";
import {
  PricingError,
  createDraft,
  deleteDraft,
  publishRateCard,
  renameDraft,
  replaceRateTable,
} from "@bas/pricing/server";
import type { Route } from "next";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { fill } from "@/lib/fill";
import { adminI18n } from "./admin-i18n";
import { getDb } from "./db";
import { rateProblemText } from "./rate-problems";
import { requireAdmin } from "./session";

const cardPage = (cardId: number) => `/admin/rates/${cardId}`;
const cardIdOf = (formData: FormData) => Number(formData.get("cardId"));

/** Runs a pricing call; a PricingError goes back to `page` as ?error=CODE. */
async function orError(page: string, run: () => Promise<unknown>) {
  try {
    await run();
  } catch (error) {
    if (error instanceof PricingError) redirect(`${page}?error=${error.code}` as Route);
    throw error;
  }
}

export async function createDraftAction(formData: FormData) {
  const { user } = await requireAdmin();
  const copy = formData.get("copyOf");
  let cardId = 0;
  await orError("/admin/rates", async () => {
    const { t } = await adminI18n();
    cardId = await createDraft(getDb().db, {
      userId: user.id,
      source: copy ? Number(copy) : "active",
      names: { empty: t.rates.newCardName, copy: t.rates.copyName },
    });
  });
  redirect(cardPage(cardId) as Route);
}

export async function renameDraftAction(formData: FormData) {
  await requireAdmin();
  const cardId = cardIdOf(formData);
  await orError(cardPage(cardId), () =>
    renameDraft(getDb().db, {
      cardId,
      name: String(formData.get("name") ?? ""),
      notes: String(formData.get("notes") ?? ""),
    }),
  );
  redirect(`${cardPage(cardId)}?done=renamed` as Route);
}

export async function publishAction(formData: FormData) {
  const { user } = await requireAdmin();
  const cardId = cardIdOf(formData);
  await orError(cardPage(cardId), () => publishRateCard(getDb().db, { cardId, userId: user.id }));
  // Lot pages and the calculator read the active card on every request; nothing else to refresh.
  redirect(`${cardPage(cardId)}?done=published` as Route);
}

export async function deleteDraftAction(formData: FormData) {
  await requireAdmin();
  const cardId = cardIdOf(formData);
  await orError(cardPage(cardId), () => deleteDraft(getDb().db, cardId));
  redirect("/admin/rates");
}

export type TableSaveState = { saved?: number; errors?: string[]; csv?: string } | null;

/** The CSV editor's save: replaces one table of a draft, or returns the problems to fix. */
export async function saveTableAction(
  _previous: TableSaveState,
  formData: FormData,
): Promise<TableSaveState> {
  await requireAdmin();
  const cardId = cardIdOf(formData);
  const table = String(formData.get("table")) as RateTable;
  const csv = String(formData.get("csv") ?? "");
  const { t } = await adminI18n();
  if (!RATE_TABLES.includes(table))
    return { errors: [fill(t.somethingWrong, { code: table })], csv };
  try {
    const result = await replaceRateTable(getDb().db, { cardId, table, csv });
    if (!result.ok) {
      const errors = result.problems?.map((p) => rateProblemText(p, t)) ?? result.errors;
      return { errors, csv };
    }
    revalidatePath(cardPage(cardId));
    return { saved: result.count, csv };
  } catch (error) {
    if (error instanceof PricingError) {
      const known: Record<string, string> = t.errors;
      return { errors: [known[error.code] ?? fill(t.somethingWrong, { code: error.code })], csv };
    }
    throw error;
  }
}
