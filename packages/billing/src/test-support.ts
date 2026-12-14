/**
 * Shared setup for the database tests in this package (not exported from index.ts).
 */
import type { Db } from "@bas/db";
import { fxRates } from "@bas/db/schema";
import { sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";

export interface CustomerSetup {
  /** Defaults to `<user id>@demo.invalid`. */
  email?: string;
  verified?: boolean;
  kyc?: boolean;
  invoice?: boolean;
  terms?: boolean;
}

/**
 * A customer; the user_bootstrap trigger adds the profile and the limit account. By default every
 * onboarding step is done (plan §4.2), so a deposit may start.
 */
export async function createCustomer(
  db: Db,
  { email, verified = true, kyc = true, invoice = true, terms = true }: CustomerSetup = {},
): Promise<string> {
  const id = randomUUID();
  await db.execute(
    sql`insert into "user"(id, name, email, email_verified) values (${id}, 'C', ${email ?? `${id}@demo.invalid`}, ${verified})`,
  );
  if (kyc) {
    await db.execute(
      sql`update customer_profiles set kyc_approved_at = now() where user_id = ${id}`,
    );
  }
  if (invoice) {
    await db.execute(sql`update customer_profiles
      set first_name = 'Rūta', last_name = 'K', street = 'Savanorių pr. 1', city = 'Kaunas',
          postcode = 'LT-44146', country = 'LT', phone = '+37061234567'
      where user_id = ${id}`);
  }
  if (terms) {
    await db.execute(
      sql`update customer_profiles set terms_version = 'draft', terms_accepted_at = now() where user_id = ${id}`,
    );
  }
  return id;
}

/** The ECB rate the tests price deposits at: 0.95, so with the 2 % margin the rate is 0.969. */
export async function seedEcbRate(db: Db, usdToEur = "0.95"): Promise<void> {
  await db
    .insert(fxRates)
    .values({ rateDate: "2026-01-02", base: "USD", quote: "EUR", rate: usdToEur, source: "ECB" });
}
