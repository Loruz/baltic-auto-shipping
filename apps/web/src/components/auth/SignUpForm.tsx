"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { TextField } from "@/components/forms/TextField";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { FieldGroup } from "@/components/ui/field";
import { authClient } from "@/lib/auth-client";
import { SubmitButton } from "@/components/auth/SubmitButton";
import { GoogleButton } from "./GoogleButton";
import { signUpSchema, type AuthMessages, type SignUpValues } from "./schemas";

export function SignUpForm({
  locale,
  googleEnabled,
  t,
}: {
  locale: string;
  googleEnabled: boolean;
  t: AuthMessages;
}) {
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
    <div className="flex flex-col gap-6">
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
          <SubmitButton pending={form.formState.isSubmitting}>{t.auth.signUp}</SubmitButton>
        </FieldGroup>
      </form>
      {googleEnabled && (
        <>
          <div className="bas-or">{t.auth.or}</div>
          <GoogleButton label={t.auth.signUpWithGoogle} callbackURL={`/${locale}/account`} />
        </>
      )}
    </div>
  );
}
