/**
 * The steps before the first deposit (plan §4.2): verified email, ID check, invoice details,
 * bidding terms. Billing calls `assertReadyForDeposit` before it opens a checkout.
 */
import type { Db, Tx } from "@bas/db";
import { customerProfiles, user } from "@bas/db/schema";
import { readSettings } from "@bas/db/settings";
import { and, eq, isNull, sql } from "drizzle-orm";
import {
  hasCompleteInvoiceDetails,
  invoiceDetailsSchema,
  type InvoiceDetails,
} from "./invoice-details.ts";
import { vatPrefixFor, type VatChecker, type VatCheckResult } from "./vat.ts";

/** Expected refusals a page can show. Anything else is a bug and is thrown as Error. */
export const CUSTOMER_ERRORS = [
  "EMAIL_NOT_VERIFIED",
  "KYC_REQUIRED",
  "INVOICE_DETAILS_REQUIRED",
  "TERMS_REQUIRED",
  "SUSPENDED",
  "INVOICE_DETAILS_LOCKED",
  "INVOICE_DETAILS_INVALID",
  "VAT_INVALID",
  "VAT_COUNTRY_MISMATCH",
  "TERMS_OUTDATED",
] as const;
export type CustomerErrorCode = (typeof CUSTOMER_ERRORS)[number];

export class CustomerError extends Error {
  constructor(readonly code: CustomerErrorCode) {
    super(code);
    this.name = "CustomerError";
  }
}

type Profile = typeof customerProfiles.$inferSelect;

/** The invoice fields as stored, for pre-filling the form. */
export type InvoiceProfile = Pick<
  Profile,
  | "type"
  | "firstName"
  | "lastName"
  | "companyName"
  | "companyCode"
  | "vatNumber"
  | "vatVerifiedAt"
  | "contactPerson"
  | "street"
  | "city"
  | "postcode"
  | "country"
  | "phone"
  | "invoiceDetailsLockedAt"
>;

export interface OnboardingStatus {
  emailVerified: boolean;
  kycApproved: boolean;
  invoiceDetailsComplete: boolean;
  /** The customer accepted the current terms version. */
  termsAccepted: boolean;
  currentTermsVersion: string;
  suspended: boolean;
  /** Every step done and not suspended: a deposit may start. */
  ready: boolean;
  invoice: InvoiceProfile;
  /** The account name, for pre-filling a private person's first and last name. */
  accountName: string;
}

export async function onboardingStatus(db: Db | Tx, userId: string): Promise<OnboardingStatus> {
  const [row] = await db
    .select({ profile: customerProfiles, emailVerified: user.emailVerified, name: user.name })
    .from(customerProfiles)
    .innerJoin(user, eq(user.id, customerProfiles.userId))
    .where(eq(customerProfiles.userId, userId));
  if (!row) throw new Error(`No customer profile for user ${userId}`);
  const { "terms.current_version": currentTermsVersion } = await readSettings(db, [
    "terms.current_version",
  ]);
  const { profile } = row;
  const status = {
    emailVerified: row.emailVerified,
    kycApproved: profile.kycApprovedAt !== null,
    invoiceDetailsComplete: hasCompleteInvoiceDetails(profile),
    termsAccepted: profile.termsVersion === currentTermsVersion,
    currentTermsVersion,
    suspended: profile.suspendedAt !== null,
    invoice: profile,
    accountName: row.name,
  };
  return { ...status, ready: missingStep(status) === null };
}

/** The first step still to do, or null when a deposit may start. */
export function missingStep(
  status: Omit<OnboardingStatus, "ready" | "invoice" | "accountName" | "currentTermsVersion">,
): CustomerErrorCode | null {
  if (status.suspended) return "SUSPENDED";
  if (!status.emailVerified) return "EMAIL_NOT_VERIFIED";
  if (!status.kycApproved) return "KYC_REQUIRED";
  if (!status.invoiceDetailsComplete) return "INVOICE_DETAILS_REQUIRED";
  if (!status.termsAccepted) return "TERMS_REQUIRED";
  return null;
}

/** Throws the first missing step as a CustomerError. Call inside the checkout transaction. */
export async function assertReadyForDeposit(db: Db | Tx, userId: string): Promise<void> {
  const missing = missingStep(await onboardingStatus(db, userId));
  if (missing) throw new CustomerError(missing);
}

/** Stored columns for one set of details. The other type's fields are cleared. */
function profileColumns(details: InvoiceDetails) {
  const shared = {
    type: details.type,
    street: details.street,
    city: details.city,
    postcode: details.postcode,
    country: details.country,
    phone: details.phone,
  };
  if (details.type === "individual") {
    return {
      ...shared,
      firstName: details.firstName,
      lastName: details.lastName,
      companyName: null,
      companyCode: null,
      vatNumber: null,
      contactPerson: null,
    };
  }
  return {
    ...shared,
    firstName: null,
    lastName: null,
    companyName: details.companyName,
    companyCode: details.companyCode,
    vatNumber: details.vatNumber || null,
    contactPerson: details.contactPerson,
  };
}

export interface SaveInvoiceDetailsInput {
  userId: string;
  /** Validated here with the shared schema; anything else is refused as INVOICE_DETAILS_INVALID. */
  details: unknown;
  /** Staff may edit locked details at the customer's request (plan §4.6). */
  byStaff?: boolean;
}

/**
 * Saves the details after checking a company VAT number in VIES. An invalid number is refused; an
 * unavailable VIES saves it unverified. Returns the VIES result, or null when there was no number.
 */
export async function saveInvoiceDetails(
  db: Db,
  vat: VatChecker,
  input: SaveInvoiceDetailsInput,
): Promise<VatCheckResult | null> {
  const parsed = invoiceDetailsSchema.safeParse(input.details);
  if (!parsed.success) throw new CustomerError("INVOICE_DETAILS_INVALID");
  const details = parsed.data;

  const [current] = await db
    .select({
      lockedAt: customerProfiles.invoiceDetailsLockedAt,
      vatNumber: customerProfiles.vatNumber,
      vatVerifiedAt: customerProfiles.vatVerifiedAt,
    })
    .from(customerProfiles)
    .where(eq(customerProfiles.userId, input.userId));
  if (!current) throw new Error(`No customer profile for user ${input.userId}`);
  if (current.lockedAt && !input.byStaff) throw new CustomerError("INVOICE_DETAILS_LOCKED");

  const columns = profileColumns(details);
  const checked = columns.vatNumber
    ? await checkVatNumber(vat, columns.vatNumber, details.country, current)
    : { result: null, verifiedAt: null };

  // Checked again in the write: an export may have locked the details during the VIES check.
  const [saved] = await db
    .update(customerProfiles)
    .set({ ...columns, vatVerifiedAt: checked.verifiedAt, updatedAt: sql`now()` })
    .where(
      and(
        eq(customerProfiles.userId, input.userId),
        input.byStaff ? undefined : isNull(customerProfiles.invoiceDetailsLockedAt),
      ),
    )
    .returning({ userId: customerProfiles.userId });
  if (!saved) throw new CustomerError("INVOICE_DETAILS_LOCKED");
  return checked.result;
}

/** Asks VIES about a new number; a number already verified keeps its date without asking again. */
async function checkVatNumber(
  vat: VatChecker,
  vatNumber: string,
  country: InvoiceDetails["country"],
  previous: { vatNumber: string | null; vatVerifiedAt: Date | null },
): Promise<{ result: VatCheckResult; verifiedAt: Date | null }> {
  if (!vatNumber.startsWith(vatPrefixFor(country))) {
    throw new CustomerError("VAT_COUNTRY_MISMATCH");
  }
  if (vatNumber === previous.vatNumber && previous.vatVerifiedAt) {
    return { result: "valid", verifiedAt: previous.vatVerifiedAt };
  }
  const result = await vat.check(vatNumber);
  if (result === "invalid") throw new CustomerError("VAT_INVALID");
  return { result, verifiedAt: result === "valid" ? new Date() : null };
}

/** The user ID for an email address, ignoring case (staff look customers up by email). */
export async function customerIdByEmail(db: Db | Tx, email: string): Promise<string | null> {
  const [row] = await db
    .select({ id: user.id })
    .from(user)
    .where(eq(sql`lower(${user.email})`, email.trim().toLowerCase()));
  return row?.id ?? null;
}

/** Records acceptance of the current terms; refuses a version that is no longer current. */
export async function acceptTerms(db: Db, userId: string, version: string): Promise<void> {
  const { "terms.current_version": current } = await readSettings(db, ["terms.current_version"]);
  if (version !== current) throw new CustomerError("TERMS_OUTDATED");
  await db
    .update(customerProfiles)
    .set({ termsVersion: version, termsAcceptedAt: sql`now()`, updatedAt: sql`now()` })
    .where(eq(customerProfiles.userId, userId));
}
