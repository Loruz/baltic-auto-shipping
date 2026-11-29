"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { TextField } from "@/components/forms/TextField";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FieldGroup } from "@/components/ui/field";
import { authClient } from "@/lib/auth-client";
import { signUpSchema, type AuthMessages, type SignUpValues } from "./schemas";

export function SignUpForm({ locale, t }: { locale: string; t: AuthMessages }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const form = useForm<SignUpValues>({
    resolver: zodResolver(signUpSchema(t.validation)),
    defaultValues: { name: "", email: "", password: "" },
  });

  async function onSubmit(values: SignUpValues) {
    setError(null);
    const { error } = await authClient.signUp.email({
      ...values,
      // Where the link in the confirmation email lands.
      callbackURL: `/${locale}/account`,
    });
    if (error) return setError(error.message ?? t.auth.genericError);
    router.push(`/${locale}/account`);
    router.refresh();
  }

  return (
    <div className="space-y-6">
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <form onSubmit={form.handleSubmit(onSubmit)} noValidate>
        <FieldGroup>
          <TextField control={form.control} name="name" label={t.auth.name} autoComplete="name" />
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
            description={t.auth.passwordHint}
            type="password"
            autoComplete="new-password"
          />
          <Button type="submit" className="w-full" disabled={form.formState.isSubmitting}>
            {t.auth.signUp}
          </Button>
        </FieldGroup>
      </form>
      <p className="text-body-s text-ink-muted">
        {t.auth.haveAccount}{" "}
        <Link href={`/${locale}/sign-in`} className="text-brand underline underline-offset-4">
          {t.auth.signIn}
        </Link>
      </p>
    </div>
  );
}
