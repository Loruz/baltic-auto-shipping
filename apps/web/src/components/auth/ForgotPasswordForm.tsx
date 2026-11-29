"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { useForm } from "react-hook-form";
import type { z } from "zod";
import { TextField } from "@/components/forms/TextField";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FieldGroup } from "@/components/ui/field";
import { authClient } from "@/lib/auth-client";
import { forgotPasswordSchema, type AuthMessages } from "./schemas";

type Values = z.infer<ReturnType<typeof forgotPasswordSchema>>;

export function ForgotPasswordForm({ locale, t }: { locale: string; t: AuthMessages }) {
  const [sent, setSent] = useState(false);
  const form = useForm<Values>({
    resolver: zodResolver(forgotPasswordSchema(t.validation)),
    defaultValues: { email: "" },
  });

  async function onSubmit({ email }: Values) {
    await authClient.requestPasswordReset({ email, redirectTo: `/${locale}/reset-password` });
    // Same message whether or not the address exists (no account enumeration).
    setSent(true);
  }

  if (sent) {
    return (
      <Alert variant="info">
        <AlertDescription>{t.auth.resetLinkSent}</AlertDescription>
      </Alert>
    );
  }
  return (
    <form onSubmit={form.handleSubmit(onSubmit)} noValidate>
      <FieldGroup>
        <TextField
          control={form.control}
          name="email"
          label={t.auth.email}
          type="email"
          autoComplete="email"
        />
        <Button type="submit" className="w-full" disabled={form.formState.isSubmitting}>
          {t.auth.sendResetLink}
        </Button>
      </FieldGroup>
    </form>
  );
}
