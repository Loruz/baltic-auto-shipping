/** Onboarding against a real, freshly migrated Postgres (plan §4.2, §7.1 M2). */
import { createDb, type Db } from "@bas/db";
import { customerProfiles, siteSettings } from "@bas/db/schema";
import { openScratchDatabase } from "@bas/db/testing";
import { eq, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  CustomerError,
  FakeVatChecker,
  acceptTerms,
  onboardingStatus,
  saveInvoiceDetails,
  type CustomerErrorCode,
  type VatChecker,
} from "./index.ts";

const baseUrl = process.env.DATABASE_URL;

const company = {
  type: "company" as const,
  companyName: "UAB Pavyzdys",
  companyCode: "123456789",
  contactPerson: "Tomas Mažeika",
  vatNumber: "LT100012345618",
  street: "Savanorių pr. 124-7",
  city: "Kaunas",
  postcode: "LT-44146",
  country: "LT" as const,
  phone: "+37061234567",
};

describe.skipIf(!baseUrl)("onboarding against Postgres", () => {
  let db: Db;
  let close: () => Promise<void>;
  const vat = new FakeVatChecker();

  beforeAll(async () => {
    const scratch = await openScratchDatabase(baseUrl!, "customers_test");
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

  async function customer() {
    const id = randomUUID();
    await db.execute(
      sql`insert into "user"(id, name, email, email_verified) values (${id}, 'Tomas M', ${`${id}@demo.invalid`}, true)`,
    );
    await db.execute(
      sql`update customer_profiles set kyc_approved_at = now() where user_id = ${id}`,
    );
    return id;
  }
  const profile = async (userId: string) =>
    (await db.select().from(customerProfiles).where(eq(customerProfiles.userId, userId)))[0]!;

  async function expectCode(promise: Promise<unknown>, code: CustomerErrorCode) {
    await expect(promise).rejects.toSatisfy(
      (error) => error instanceof CustomerError && error.code === code,
    );
  }

  it("walks the checklist: invoice details, then terms, then ready", async () => {
    const userId = await customer();
    expect(await onboardingStatus(db, userId)).toMatchObject({
      emailVerified: true,
      kycApproved: true,
      invoiceDetailsComplete: false,
      termsAccepted: false,
      currentTermsVersion: "draft",
      ready: false,
      accountName: "Tomas M",
    });

    expect(await saveInvoiceDetails(db, vat, { userId, details: company })).toBe("valid");
    expect((await onboardingStatus(db, userId)).invoiceDetailsComplete).toBe(true);
    expect((await profile(userId)).vatVerifiedAt).toBeInstanceOf(Date);

    await acceptTerms(db, userId, "draft");
    expect(await onboardingStatus(db, userId)).toMatchObject({ termsAccepted: true, ready: true });

    // A new terms version must be accepted again before the next deposit.
    await db.insert(siteSettings).values({ key: "terms.current_version", value: "2027-01" });
    expect(await onboardingStatus(db, userId)).toMatchObject({
      termsAccepted: false,
      ready: false,
    });
    await expectCode(acceptTerms(db, userId, "draft"), "TERMS_OUTDATED");
    await acceptTerms(db, userId, "2027-01");
    await db.delete(siteSettings).where(eq(siteSettings.key, "terms.current_version"));
  });

  it("refuses an invalid VAT number or one from another country", async () => {
    const userId = await customer();
    await expectCode(
      saveInvoiceDetails(db, vat, { userId, details: { ...company, vatNumber: "LT100012345619" } }),
      "VAT_INVALID",
    );
    await expectCode(
      saveInvoiceDetails(db, vat, { userId, details: { ...company, vatNumber: "PL1234567890" } }),
      "VAT_COUNTRY_MISMATCH",
    );
    await expectCode(
      saveInvoiceDetails(db, vat, { userId, details: { ...company, companyName: "" } }),
      "INVOICE_DETAILS_INVALID",
    );
  });

  it("saves an unverified VAT number when VIES is down, and doesn't ask again once verified", async () => {
    const userId = await customer();
    const down: VatChecker = { check: async () => "unavailable" };
    expect(await saveInvoiceDetails(db, down, { userId, details: company })).toBe("unavailable");
    expect(await profile(userId)).toMatchObject({
      vatNumber: "LT100012345618",
      vatVerifiedAt: null,
    });

    await saveInvoiceDetails(db, vat, { userId, details: company });
    const verifiedAt = (await profile(userId)).vatVerifiedAt;
    expect(verifiedAt).toBeInstanceOf(Date);
    let asked = 0;
    const counting: VatChecker = { check: async () => ((asked += 1), "valid") };
    await saveInvoiceDetails(db, counting, { userId, details: { ...company, city: "Vilnius" } });
    expect(asked).toBe(0);
    expect((await profile(userId)).vatVerifiedAt).toEqual(verifiedAt);
  });

  it("switching to a private person clears the company fields", async () => {
    const userId = await customer();
    await saveInvoiceDetails(db, vat, { userId, details: company });
    await saveInvoiceDetails(db, vat, {
      userId,
      details: { ...company, type: "individual", firstName: "Tomas", lastName: "Mažeika" },
    });
    expect(await profile(userId)).toMatchObject({
      type: "individual",
      firstName: "Tomas",
      companyName: null,
      vatNumber: null,
      vatVerifiedAt: null,
    });
  });

  it("locked details change only through staff", async () => {
    const userId = await customer();
    await saveInvoiceDetails(db, vat, { userId, details: company });
    await db
      .update(customerProfiles)
      .set({ invoiceDetailsLockedAt: new Date() })
      .where(eq(customerProfiles.userId, userId));
    await expectCode(
      saveInvoiceDetails(db, vat, { userId, details: { ...company, city: "Vilnius" } }),
      "INVOICE_DETAILS_LOCKED",
    );
    await saveInvoiceDetails(db, vat, {
      userId,
      details: { ...company, city: "Vilnius" },
      byStaff: true,
    });
    expect((await profile(userId)).city).toBe("Vilnius");
  });

  it("a suspended customer is not ready", async () => {
    const userId = await customer();
    await saveInvoiceDetails(db, vat, { userId, details: company });
    await acceptTerms(db, userId, "draft");
    await db
      .update(customerProfiles)
      .set({ suspendedAt: new Date(), suspendedReason: "Overdue car" })
      .where(eq(customerProfiles.userId, userId));
    expect(await onboardingStatus(db, userId)).toMatchObject({ suspended: true, ready: false });
  });
});
