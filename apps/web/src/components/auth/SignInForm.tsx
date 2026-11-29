"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import type { Route } from "next";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { TextField } from "@/components/forms/TextField";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FieldGroup, FieldSeparator } from "@/components/ui/field";
import { authClient } from "@/lib/auth-client";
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
    <div className="space-y-6">
      {failed && (
        <Alert variant="destructive">
          <AlertDescription>{t.auth.genericError}</AlertDescription>
        </Alert>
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
          />
          <Button type="submit" className="w-full" disabled={form.formState.isSubmitting}>
            {t.auth.signIn}
          </Button>
        </FieldGroup>
      </form>
      {googleEnabled && (
        <>
          <FieldSeparator />
          <Button
            type="button"
            variant="outline"
            className="w-full"
            onClick={() => authClient.signIn.social({ provider: "google", callbackURL: next })}
          >
            {t.auth.continueWithGoogle}
          </Button>
        </>
      )}
      <div className="space-y-1 text-body-s">
        <p>
          <Link
            href={`/${locale}/forgot-password`}
            className="text-brand underline underline-offset-4"
          >
            {t.auth.forgotPassword}
          </Link>
        </p>
        <p className="text-ink-muted">
          {t.auth.noAccount}{" "}
          <Link href={`/${locale}/sign-up`} className="text-brand underline underline-offset-4">
            {t.auth.signUp}
          </Link>
        </p>
      </div>
    </div>
  );
}
