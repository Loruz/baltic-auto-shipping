"use client";

import { messages } from "@bas/i18n";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { AuthCard } from "@/components/auth/AuthCard";
import { signInSchema, type SignInValues } from "@/components/auth/schemas";
import { TextField } from "@/components/forms/TextField";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FieldGroup } from "@/components/ui/field";
import { authClient } from "@/lib/auth-client";

export function StaffSignInForm() {
  const router = useRouter();
  const [failed, setFailed] = useState(false);
  const form = useForm<SignInValues>({
    resolver: zodResolver(signInSchema(messages.en.validation)),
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
    <AuthCard title="Staff sign in">
      <div className="space-y-6">
        {failed && (
          <Alert variant="destructive">
            <AlertDescription>Wrong email or password.</AlertDescription>
          </Alert>
        )}
        <form onSubmit={form.handleSubmit(onSubmit)} noValidate>
          <FieldGroup>
            <TextField
              control={form.control}
              name="email"
              label="Email"
              type="email"
              autoComplete="username"
            />
            <TextField
              control={form.control}
              name="password"
              label="Password"
              type="password"
              autoComplete="current-password"
            />
            <Button type="submit" className="w-full" disabled={form.formState.isSubmitting}>
              Sign in
            </Button>
          </FieldGroup>
        </form>
      </div>
    </AuthCard>
  );
}
