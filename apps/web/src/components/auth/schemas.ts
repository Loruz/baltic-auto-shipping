/**
 * Form schemas for the auth screens. Built from the locale's messages so errors read in LT or EN.
 * The server (Better Auth) re-validates everything; these only give early, specific feedback.
 */
import type { Messages } from "@bas/i18n";
import { z } from "zod";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth-rules";

type V = Messages["validation"];

const required = (v: V) => z.string().trim().min(1, { error: v.required });
const email = (v: V) => required(v).pipe(z.email({ error: v.invalidEmail }));
// Existing passwords must reach authentication exactly as entered, including whitespace.
const existingPassword = (v: V) => z.string().min(1, { error: v.required });
const newPassword = (v: V) => z.string().min(MIN_PASSWORD_LENGTH, { error: v.passwordTooShort });

export const signInSchema = (v: V) => z.object({ email: email(v), password: existingPassword(v) });
export const signUpSchema = (v: V) =>
  z.object({ name: required(v), email: email(v), password: newPassword(v) });
export const forgotPasswordSchema = (v: V) => z.object({ email: email(v) });
export const resetPasswordSchema = (v: V) => z.object({ password: newPassword(v) });
export const passwordSchema = (v: V) => z.object({ password: existingPassword(v) });
export const totpSchema = (v: V) =>
  z.object({
    code: z
      .string()
      .trim()
      .regex(/^\d{6}$/, { error: v.codeFormat }),
  });
export const backupCodeSchema = (v: V) => z.object({ code: required(v) });

export type SignInValues = z.infer<ReturnType<typeof signInSchema>>;
export type SignUpValues = z.infer<ReturnType<typeof signUpSchema>>;

/** What the auth forms need from the locale's messages. */
export type AuthMessages = Pick<Messages, "auth" | "validation">;
