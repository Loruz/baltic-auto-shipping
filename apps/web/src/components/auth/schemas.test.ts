import { messages } from "@bas/i18n";
import { describe, expect, it } from "vitest";
import {
  passwordSchema,
  resetPasswordSchema,
  signInSchema,
  signUpSchema,
  totpSchema,
} from "./schemas";

const v = messages.en.validation;

describe("auth form schemas", () => {
  it.each([" secret-12345", "secret-12345 ", " secret-12345 ", "\tsecret-12345\n", "            "])(
    "preserves password whitespace across creation and authentication: %j",
    (password) => {
      const credentials = { email: "j@example.lt", password };
      expect(signUpSchema(v).parse({ name: "Jonas", ...credentials }).password).toBe(password);
      expect(resetPasswordSchema(v).parse({ password }).password).toBe(password);
      expect(signInSchema(v).parse(credentials).password).toBe(password);
      expect(passwordSchema(v).parse({ password }).password).toBe(password);
    },
  );

  it.each([messages.en.validation, messages.lt.validation])(
    "requires existing passwords with a localized error",
    (validation) => {
      for (const schema of [signInSchema(validation), passwordSchema(validation)]) {
        const result = schema.safeParse({ email: "j@example.lt", password: "" });
        expect(result.success).toBe(false);
        expect(result.error!.issues).toEqual([
          expect.objectContaining({ path: ["password"], message: validation.required }),
        ]);
      }
    },
  );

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
