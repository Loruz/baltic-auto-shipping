"use client";

import type { Messages } from "@bas/i18n";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { AuthCard } from "@/components/auth/AuthCard";
import { signInSchema, type SignInValues } from "@/components/auth/schemas";
import { TextField } from "@/components/forms/TextField";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { FieldGroup } from "@/components/ui/field";
import { authClient } from "@/lib/auth-client";
import { SubmitButton } from "@/components/auth/SubmitButton";

export function StaffSignInForm({
  t,
  validation,
}: {
  t: Messages["admin"]["auth"];
  validation: Messages["validation"];
}) {
  const router = useRouter();
  const [failed, setFailed] = useState(false);
  const form = useForm<SignInValues>({
    resolver: zodResolver(signInSchema(validation)),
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
    // The console guard sends staff without 2FA to setup, and customers to a 404.
    router.push("/admin");
    router.refresh();
  }

  return (
    <AuthCard title={t.signInTitle}>
      <div className="space-y-6">
        {failed && (
          <Alert variant="destructive">
            <AlertDescription>{t.wrongCredentials}</AlertDescription>
          </Alert>
        )}
        <form onSubmit={form.handleSubmit(onSubmit)} noValidate>
          <FieldGroup>
            <TextField
              control={form.control}
              name="email"
              label={t.email}
              type="email"
              autoComplete="username"
            />
            <TextField
              control={form.control}
              name="password"
              label={t.password}
              type="password"
              autoComplete="current-password"
            />
            <SubmitButton pending={form.formState.isSubmitting}>{t.signIn}</SubmitButton>
          </FieldGroup>
        </form>
      </div>
    </AuthCard>
  );
}
