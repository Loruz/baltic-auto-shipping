/** Invoice details export and suspension against a real Postgres (plan §4.2, §4.6, §5). */
import { createDb, type Db } from "@bas/db";
import { bidmanagerCustomers, customerProfiles } from "@bas/db/schema";
import { openScratchDatabase } from "@bas/db/testing";
import { eq, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  INVOICE_EXPORT_COLUMNS,
  SuspendError,
  exportInvoiceDetails,
  setSuspended,
  toCsv,
  type InvoiceExportRow,
} from "./index.ts";

const row = (values: Partial<InvoiceExportRow>): InvoiceExportRow => ({
  ...(Object.fromEntries(INVOICE_EXPORT_COLUMNS.map((c) => [c, ""])) as InvoiceExportRow),
  ...values,
});

describe("toCsv", () => {
  it("quotes commas and quotes, and defuses cells a spreadsheet would run as formulas", () => {
    const csv = toCsv([row({ name: 'UAB "Ratai", filialas', city: "=HYPERLINK(1)" })]);
    const [header, line] = csv.split("\r\n");
    expect(header).toBe(INVOICE_EXPORT_COLUMNS.join(","));
    expect(line).toContain('"UAB ""Ratai"", filialas"');
    expect(line).toContain("'=HYPERLINK(1)");
    // A phone number stays as it is; "+1+cmd" style text is still defused.
    const phones = toCsv([row({ phone: "+370 612 34567", street: "+1+cmd|' /C calc'!A0" })]);
    expect(phones).toContain(",+370 612 34567,");
    expect(phones).toContain("'+1+cmd");
  });
});

const baseUrl = process.env.DATABASE_URL;

describe.skipIf(!baseUrl)("admin customer tools against Postgres", () => {
  let db: Db;
  let close: () => Promise<void>;

  beforeAll(async () => {
    const scratch = await openScratchDatabase(baseUrl!, "customers_admin_test");
    const created = createDb(scratch.url, { max: 2, onnotice: () => {} });
    db = created.db;
    close = async () => {
      await created.client.end();
      await scratch.drop();
    };
  });

  afterAll(async () => {
    await close?.();
  });

  async function customer(complete: boolean) {
    const id = randomUUID();
    await db.execute(
      sql`insert into "user"(id, name, email, email_verified) values (${id}, 'R K', ${`${id}@demo.invalid`}, true)`,
    );
    if (complete) {
      await db.execute(sql`update customer_profiles
        set first_name = 'Rūta', last_name = 'K', street = 'Laisvės al. 1', city = 'Kaunas',
            postcode = 'LT-44001', country = 'LT', phone = '+37061234567'
        where user_id = ${id}`);
    }
    return id;
  }

  it("exports customers with complete details and locks them only when asked", async () => {
    const done = await customer(true);
    const missing = await customer(false);
    const ids = (rows: InvoiceExportRow[]) => rows.map((r) => r.customer_id);

    const first = await exportInvoiceDetails(db, { onlyNew: true, lock: false, staffUserId: done });
    expect(ids(first)).toContain(done);
    expect(ids(first)).not.toContain(missing);
    expect(first.find((r) => r.customer_id === done)).toMatchObject({
      name: "Rūta K",
      locked_at: "",
    });

    await exportInvoiceDetails(db, { onlyNew: true, lock: true, staffUserId: done });
    const [profile] = await db
      .select()
      .from(customerProfiles)
      .where(eq(customerProfiles.userId, done));
    expect(profile?.invoiceDetailsLockedAt).not.toBeNull();
    // Locked customers are left out of the next "only new" export.
    expect(
      ids(await exportInvoiceDetails(db, { onlyNew: true, lock: false, staffUserId: done })),
    ).not.toContain(done);
  });

  it("suspending needs a reason and asks BidManager to sync once per change", async () => {
    const userId = await customer(true);
    await expect(
      setSuspended(db, { userId, suspended: true, reason: " ", staffUserId: userId }),
    ).rejects.toSatisfy((e) => e instanceof SuspendError && e.code === "REASON_REQUIRED");
    await setSuspended(db, { userId, suspended: true, reason: "chargeback", staffUserId: userId });
    await setSuspended(db, { userId, suspended: true, reason: "again", staffUserId: userId });
    const [sync] = await db
      .select()
      .from(bidmanagerCustomers)
      .where(eq(bidmanagerCustomers.userId, userId));
    expect(sync?.wantedVersion).toBe(1);
    const [profile] = await db
      .select()
      .from(customerProfiles)
      .where(eq(customerProfiles.userId, userId));
    expect(profile).toMatchObject({ suspendedReason: "chargeback" });
  });
});
