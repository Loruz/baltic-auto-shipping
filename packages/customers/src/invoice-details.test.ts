import { describe, expect, it } from "vitest";
import { hasCompleteInvoiceDetails, invoiceDetailsSchema } from "./invoice-details.ts";
import { FakeVatChecker, vatPrefixFor } from "./vat.ts";

const address = {
  street: "Savanorių pr. 124-7",
  city: "Kaunas",
  postcode: "LT-44146",
  country: "LT",
  phone: "+370 612 34567",
};

describe("invoiceDetailsSchema (plan §4.2 step 4)", () => {
  it("accepts a private person's name and address", () => {
    const parsed = invoiceDetailsSchema.parse({
      type: "individual",
      firstName: " Tomas ",
      lastName: "Mažeika",
      ...address,
    });
    expect(parsed).toMatchObject({ firstName: "Tomas", country: "LT" });
  });

  it("normalises a company VAT number and allows none", () => {
    const company = {
      type: "company",
      companyName: "UAB Pavyzdys",
      companyCode: "123456789",
      contactPerson: "Tomas Mažeika",
      ...address,
    };
    expect(
      invoiceDetailsSchema.parse({ ...company, vatNumber: "lt 1000-1234.5619" }),
    ).toMatchObject({ vatNumber: "LT100012345619" });
    expect(invoiceDetailsSchema.parse({ ...company, vatNumber: "" })).toMatchObject({
      vatNumber: "",
    });
  });

  it("reports short error codes the form translates", () => {
    const result = invoiceDetailsSchema.safeParse({
      type: "company",
      companyName: "",
      companyCode: "1",
      contactPerson: "T",
      vatNumber: "12",
      ...address,
      country: "US",
    });
    expect(result.success).toBe(false);
    const codes = Object.fromEntries(
      result.error!.issues.map((issue) => [issue.path.join("."), issue.message]),
    );
    expect(codes).toEqual({
      companyName: "required",
      vatNumber: "invalidVat",
      country: "invalidCountry",
    });
  });

  it("tells whether a stored profile has every field its type needs", () => {
    const stored = {
      type: "individual",
      firstName: "T",
      lastName: "M",
      ...address,
      vatNumber: null,
    };
    expect(hasCompleteInvoiceDetails(stored)).toBe(true);
    expect(hasCompleteInvoiceDetails({ ...stored, street: null })).toBe(false);
    expect(hasCompleteInvoiceDetails({ ...stored, type: "company" })).toBe(false);
  });
});

describe("VAT numbers", () => {
  it("uses EL for Greece and the country code elsewhere", () => {
    expect(vatPrefixFor("GR")).toBe("EL");
    expect(vatPrefixFor("LT")).toBe("LT");
  });

  it("the fake checker accepts even last digits and refuses odd ones", async () => {
    const fake = new FakeVatChecker();
    expect(await fake.check("LT100012345618")).toBe("valid");
    expect(await fake.check("LT100012345619")).toBe("invalid");
    expect(await fake.check("LT10001234561X")).toBe("unavailable");
  });
});
