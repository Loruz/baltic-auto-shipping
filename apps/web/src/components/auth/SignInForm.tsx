"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import type { Route } from "next";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { TextField } from "@/components/forms/TextField";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { FieldGroup } from "@/components/ui/field";
import { authClient } from "@/lib/auth-client";
import { SubmitButton } from "@/components/auth/SubmitButton";
import { GoogleButton } from "./GoogleButton";
import { signInSchema, type AuthMessages, type SignInValues } from "./schemas";

interface Props {
  locale: string;
  next: string;
  googleEnabled: boolean;
  t: AuthMessages;
}

export function SignInForm({ locale, next, googleEnabled, t }: Props) {
  const router = useRouter();
  const [failed, setFailed] = useState(false);
  const form = useForm<SignInValues>({
    resolver: zodResolver(signInSchema(t.validation)),
    defaultValues: { email: "", password: "" },
  });

  async function onSubmit(values: SignInValues) {
    setFailed(false);
    const { data, error } = await authClient.signIn.email(values);
    // Staff with 2FA (plan §5) finish signing in on the admin 2FA screen.
    if (data && "twoFactorRedirect" in data && data.twoFactorRedirect) {
      return router.push("/admin/two-factor");
    }
    if (error) return setFailed(true);
    router.push(next as Route);
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-6">
      {failed && (
        <Alert variant="destructive">
          <AlertDescription>{t.auth.genericError}</AlertDescription>
        </Alert>
      )}
      {googleEnabled && (
        <>
          <GoogleButton label={t.auth.continueWithGoogle} callbackURL={next} />
          <div className="bas-or">{t.auth.orWithEmail}</div>
        </>
      )}
      <form onSubmit={form.handleSubmit(onSubmit)} noValidate>
        <FieldGroup>
          <TextField
            control={form.control}
            name="email"
            label={t.auth.email}
            type="email"
            autoComplete="email"
          />
          <TextField
            control={form.control}
            name="password"
            label={t.auth.password}
            type="password"
            autoComplete="current-password"
            labelAside={
              <Link
                href={`/${locale}/forgot-password`}
                className="text-sm font-semibold text-brand hover:text-ink"
              >
                {t.auth.forgotPassword}
              </Link>
            }
          />
          <SubmitButton pending={form.formState.isSubmitting}>{t.auth.signIn}</SubmitButton>
        </FieldGroup>
      </form>
      <p className="m-0 text-[13px] leading-[18px] text-ink-subtle">{t.auth.staffNote}</p>
    </div>
  );
}
