/**
 * Customer read models and the invoice details export for /admin (plan §5 "Customers",
 * "Invoice details export").
 */
import type { Db } from "@bas/db";
import { auditLog, customerProfiles, user } from "@bas/db/schema";
import { and, desc, eq, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import { hasCompleteInvoiceDetails } from "./invoice-details.ts";

export interface AdminCustomerRow {
  id: string;
  name: string;
  email: string;
  type: (typeof customerProfiles.$inferSelect)["type"];
  companyName: string | null;
  kycApproved: boolean;
  suspendedAt: Date | null;
  createdAt: Date;
}

/** Customers, newest first; `query` matches the name, email or company. */
export async function adminCustomerList(
  db: Db,
  { query = "", limit = 200 }: { query?: string; limit?: number } = {},
): Promise<AdminCustomerRow[]> {
  const like = `%${query.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const rows = await db
    .select({ user, profile: customerProfiles })
    .from(user)
    .innerJoin(customerProfiles, eq(customerProfiles.userId, user.id))
    .where(
      and(
        eq(user.role, "customer"),
        query.trim()
          ? or(
              ilike(user.name, like),
              ilike(user.email, like),
              ilike(customerProfiles.companyName, like),
            )
          : undefined,
      ),
    )
    .orderBy(desc(user.createdAt))
    .limit(limit);
  return rows.map(({ user: u, profile }) => ({
    id: u.id,
    name: u.name,
    email: u.email,
    type: profile.type,
    companyName: profile.companyName,
    kycApproved: profile.kycApprovedAt !== null,
    suspendedAt: profile.suspendedAt,
    createdAt: u.createdAt,
  }));
}

/** One customer's account and profile, or null. */
export async function adminCustomer(db: Db, userId: string) {
  const [row] = await db
    .select({ user, profile: customerProfiles })
    .from(user)
    .innerJoin(customerProfiles, eq(customerProfiles.userId, user.id))
    .where(eq(user.id, userId));
  return row ?? null;
}

/** The columns of the export, in order, for the broker's accounting software. */
export const INVOICE_EXPORT_COLUMNS = [
  "customer_id",
  "email",
  "type",
  "name",
  "company_name",
  "company_code",
  "vat_number",
  "vat_verified",
  "street",
  "city",
  "postcode",
  "country",
  "phone",
  "locked_at",
] as const;
export type InvoiceExportRow = Record<(typeof INVOICE_EXPORT_COLUMNS)[number], string>;

/**
 * Customers with complete invoice details. `onlyNew` leaves out those exported and locked before;
 * `lock` locks the exported ones, so from then on only staff change their details (plan §4.2).
 */
export async function exportInvoiceDetails(
  db: Db,
  input: { onlyNew: boolean; lock: boolean; staffUserId: string },
): Promise<InvoiceExportRow[]> {
  return db.transaction(async (tx) => {
    const rows = await tx
      .select({ user, profile: customerProfiles })
      .from(customerProfiles)
      .innerJoin(user, eq(user.id, customerProfiles.userId))
      .where(
        and(
          eq(user.role, "customer"),
          input.onlyNew ? isNull(customerProfiles.invoiceDetailsLockedAt) : undefined,
        ),
      )
      .orderBy(user.createdAt)
      // The rows written to the CSV are the rows locked: a customer edit waits for this export.
      .for("update", { of: customerProfiles });
    const complete = rows.filter(({ profile }) => hasCompleteInvoiceDetails(profile));
    const toLock = complete.filter(({ profile }) => !profile.invoiceDetailsLockedAt);
    if (input.lock && toLock.length > 0) {
      const ids = toLock.map(({ user: u }) => u.id);
      await tx
        .update(customerProfiles)
        .set({ invoiceDetailsLockedAt: sql`now()`, updatedAt: sql`now()` })
        .where(inArray(customerProfiles.userId, ids));
      await tx.insert(auditLog).values({
        actorUserId: input.staffUserId,
        action: "customer.invoice_details_lock",
        entityType: "customer",
        entityId: "invoice_details_export",
        after: { userIds: ids },
      });
    }
    const lockedNow = new Date().toISOString();
    return complete.map(({ user: u, profile: p }) => ({
      customer_id: u.id,
      email: u.email,
      type: p.type,
      name:
        p.type === "company"
          ? (p.contactPerson ?? "")
          : `${p.firstName ?? ""} ${p.lastName ?? ""}`.trim(),
      company_name: p.companyName ?? "",
      company_code: p.companyCode ?? "",
      vat_number: p.vatNumber ?? "",
      vat_verified: p.vatVerifiedAt ? "yes" : "no",
      street: p.street ?? "",
      city: p.city ?? "",
      postcode: p.postcode ?? "",
      country: p.country ?? "",
      phone: p.phone ?? "",
      locked_at: p.invoiceDetailsLockedAt?.toISOString() ?? (input.lock ? lockedNow : ""),
    }));
  });
}

/** A phone number or a plain number: a spreadsheet can't run it, so it is left as it is. */
const PLAIN_NUMBER = /^[+-]?\d[\d\s().-]*$/;

/** RFC 4180 CSV; cells that start like a formula are prefixed so spreadsheets don't run them. */
export function toCsv(rows: InvoiceExportRow[]): string {
  const cell = (value: string) => {
    const formula = /^[=+\-@\t\r]/.test(value) && !PLAIN_NUMBER.test(value);
    const safe = formula ? `'${value}` : value;
    return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
  };
  const lines = [INVOICE_EXPORT_COLUMNS.join(",")];
  for (const row of rows) lines.push(INVOICE_EXPORT_COLUMNS.map((c) => cell(row[c])).join(","));
  return `${lines.join("\r\n")}\r\n`;
}

export interface RecentSignup {
  userId: string;
  name: string;
  at: Date;
}

/** The newest customer sign-ups, for the admin overview's recent events. */
export async function recentSignups(db: Db, limit = 5): Promise<RecentSignup[]> {
  const rows = await db
    .select({ userId: user.id, name: user.name, email: user.email, at: user.createdAt })
    .from(user)
    .where(eq(user.role, "customer"))
    .orderBy(desc(user.createdAt))
    .limit(limit);
  return rows.map((r) => ({ userId: r.userId, name: r.name || r.email, at: r.at }));
}
