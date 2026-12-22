"use client";

import type { Messages } from "@bas/i18n";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { AuthCard } from "@/components/auth/AuthCard";
import { backupCodeSchema, totpSchema } from "@/components/auth/schemas";
import { TextField } from "@/components/forms/TextField";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FieldGroup } from "@/components/ui/field";
import { authClient } from "@/lib/auth-client";
import { SubmitButton } from "@/components/auth/SubmitButton";

type Values = { code: string };

/** Second step of staff sign-in: a code from the authenticator app, or a backup code. */
export function TwoFactorVerifyForm({
  t,
  validation,
}: {
  t: Messages["admin"]["auth"];
  validation: Messages["validation"];
}) {
  const router = useRouter();
  const [useBackup, setUseBackup] = useState(false);
  const [failed, setFailed] = useState(false);
  const form = useForm<Values>({
    resolver: zodResolver((useBackup ? backupCodeSchema : totpSchema)(validation)),
    defaultValues: { code: "" },
  });

  async function onSubmit({ code }: Values) {
    setFailed(false);
    const { error } = useBackup
      ? await authClient.twoFactor.verifyBackupCode({ code: code.trim() })
      : await authClient.twoFactor.verifyTotp({ code: code.trim() });
    if (error) return setFailed(true);
    router.push("/admin");
    router.refresh();
  }

  function toggle() {
    setUseBackup((v) => !v);
    form.reset({ code: "" });
    setFailed(false);
  }

  return (
    <AuthCard title={t.twoFactorTitle}>
      <div className="space-y-6">
        {failed && (
          <Alert variant="destructive">
            <AlertDescription>{t.codeFailed}</AlertDescription>
          </Alert>
        )}
        <form onSubmit={form.handleSubmit(onSubmit)} noValidate>
          <FieldGroup>
            <TextField
              key={useBackup ? "backup" : "totp"}
              control={form.control}
              name="code"
              label={useBackup ? t.backupCode : t.totpLabel}
              autoComplete="one-time-code"
              inputMode={useBackup ? "text" : "numeric"}
              className="text-data"
              autoFocus
            />
            <SubmitButton pending={form.formState.isSubmitting}>{t.verify}</SubmitButton>
          </FieldGroup>
        </form>
        <Button type="button" variant="link" className="h-auto px-0" onClick={toggle}>
          {useBackup ? t.useApp : t.useBackup}
        </Button>
      </div>
    </AuthCard>
  );
}
