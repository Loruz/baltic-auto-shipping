"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useState } from "react";
import { useForm } from "react-hook-form";
import type { z } from "zod";
import { TextField } from "@/components/forms/TextField";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FieldGroup } from "@/components/ui/field";
import { authClient } from "@/lib/auth-client";
import { resetPasswordSchema, type AuthMessages } from "./schemas";

type Values = z.infer<ReturnType<typeof resetPasswordSchema>>;

interface Props {
  locale: string;
  token: string | null;
  t: AuthMessages;
}

export function ResetPasswordForm({ locale, token, t }: Props) {
  const [state, setState] = useState<"form" | "done" | "invalid">(token ? "form" : "invalid");
  const form = useForm<Values>({
    resolver: zodResolver(resetPasswordSchema(t.validation)),
    defaultValues: { password: "" },
  });

  async function onSubmit({ password }: Values) {
    if (!token) return;
    const { error } = await authClient.resetPassword({ token, newPassword: password });
    setState(error ? "invalid" : "done");
  }

  if (state !== "form") {
    const done = state === "done";
    return (
      <div className="space-y-4">
        <Alert variant={done ? "success" : "destructive"}>
          <AlertDescription>{done ? t.auth.resetDone : t.auth.resetInvalid}</AlertDescription>
        </Alert>
        <Button asChild variant={done ? "default" : "outline"} className="w-full">
          <Link href={done ? `/${locale}/sign-in` : `/${locale}/forgot-password`}>
            {done ? t.auth.signIn : t.auth.forgotTitle}
          </Link>
        </Button>
      </div>
    );
  }
  return (
    <form onSubmit={form.handleSubmit(onSubmit)} noValidate>
      <FieldGroup>
        <TextField
          control={form.control}
          name="password"
          label={t.auth.newPassword}
          description={t.auth.passwordHint}
          type="password"
          autoComplete="new-password"
        />
        <Button type="submit" className="w-full" disabled={form.formState.isSubmitting}>
          {t.auth.resetSubmit}
        </Button>
      </FieldGroup>
    </form>
  );
}
