import { messages } from "@bas/i18n";
import { describe, expect, it } from "vitest";
import { signUpSchema, totpSchema } from "./schemas";

const v = messages.en.validation;

describe("auth form schemas", () => {
  it("accepts a valid sign-up", () => {
    const result = signUpSchema(v).safeParse({
      name: "Jonas",
      email: "j@example.lt",
      password: "0123456789",
    });
    expect(result.success).toBe(true);
  });

  it("reports each problem in the locale's words", () => {
    const result = signUpSchema(messages.lt.validation).safeParse({
      name: " ",
      email: "nope",
      password: "short",
    });
    expect(result.success).toBe(false);
    const byField = Object.fromEntries(result.error!.issues.map((i) => [i.path[0], i.message]));
    expect(byField).toEqual({
      name: messages.lt.validation.required,
      email: messages.lt.validation.invalidEmail,
      password: messages.lt.validation.passwordTooShort,
    });
  });

  it("requires exactly six digits for a TOTP code", () => {
    expect(totpSchema(v).safeParse({ code: " 123456 " }).success).toBe(true);
    expect(totpSchema(v).safeParse({ code: "12345a" }).success).toBe(false);
  });
});
