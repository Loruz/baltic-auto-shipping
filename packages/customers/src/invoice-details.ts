/**
 * Invoice details (plan §4.2 step 4, C8). One schema for the form and the server. Errors are short
 * codes (`required`, `invalidVat`, …); the form translates them through the locale's messages.
 */
import { z } from "zod";

/** EU countries a customer can be invoiced in, as ISO 3166 codes. */
export const EU_COUNTRIES = [
  "AT", "BE", "BG", "CY", "CZ", "DE", "DK", "EE", "ES", "FI", "FR", "GR", "HR", "HU",
  "IE", "IT", "LT", "LU", "LV", "MT", "NL", "PL", "PT", "RO", "SE", "SI", "SK",
] as const; // prettier-ignore
export type Country = (typeof EU_COUNTRIES)[number];

export const INVOICE_ERRORS = ["required", "tooLong", "invalidCountry", "invalidVat"] as const;
export type InvoiceError = (typeof INVOICE_ERRORS)[number];

const text = (max = 200) =>
  z.string().trim().min(1, { error: "required" }).max(max, { error: "tooLong" });

/** "LT 1000 1234 5619" → "LT100012345619". VIES numbers: a country prefix, then 2–12 characters. */
const vatNumber = z
  .string()
  .transform((value) => value.replace(/[\s.-]/g, "").toUpperCase())
  .pipe(z.string().regex(/^(?:[A-Z]{2}[0-9A-Z]{2,12})?$/, { error: "invalidVat" }));

const address = {
  street: text(),
  city: text(100),
  postcode: text(20),
  country: z.enum(EU_COUNTRIES, { error: "invalidCountry" }),
  phone: text(40),
};

export const invoiceDetailsSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("individual"),
    firstName: text(100),
    lastName: text(100),
    ...address,
  }),
  z.object({
    type: z.literal("company"),
    companyName: text(),
    companyCode: text(40),
    /** Empty when the company is not VAT-registered. */
    vatNumber,
    contactPerson: text(),
    ...address,
  }),
]);

export type InvoiceDetailsInput = z.input<typeof invoiceDetailsSchema>;
export type InvoiceDetails = z.output<typeof invoiceDetailsSchema>;

/** Every field a complete set of details needs, by customer type (the deposit checklist). */
export function hasCompleteInvoiceDetails(profile: Record<string, unknown>): boolean {
  return invoiceDetailsSchema.safeParse({ ...profile, vatNumber: profile.vatNumber ?? "" }).success;
}
