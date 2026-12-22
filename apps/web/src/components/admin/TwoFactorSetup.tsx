"use client";

import type { Messages } from "@bas/i18n";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import QRCode from "react-qr-code";
import { AuthCard } from "@/components/auth/AuthCard";
import { passwordSchema, totpSchema } from "@/components/auth/schemas";
import { TextField } from "@/components/forms/TextField";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { FieldGroup } from "@/components/ui/field";
import { authClient } from "@/lib/auth-client";
import { SubmitButton } from "@/components/auth/SubmitButton";

type Enrolment = { totpURI: string; backupCodes: string[] };
type AuthText = Messages["admin"]["auth"];
type Validation = Messages["validation"];

/**
 * Required for staff (plan §5): confirm the password, scan the QR code, store the backup codes,
 * then confirm with a first code. 2FA is active only after that confirmation.
 */
export function TwoFactorSetup({ t, validation }: { t: AuthText; validation: Validation }) {
  const [enrolment, setEnrolment] = useState<Enrolment | null>(null);
  return enrolment ? (
    <Confirm enrolment={enrolment} t={t} validation={validation} />
  ) : (
    <Start onEnrolled={setEnrolment} t={t} validation={validation} />
  );
}

function Start({
  onEnrolled,
  t,
  validation,
}: {
  onEnrolled: (e: Enrolment) => void;
  t: AuthText;
  validation: Validation;
}) {
  const [failed, setFailed] = useState(false);
  const form = useForm<{ password: string }>({
    resolver: zodResolver(passwordSchema(validation)),
    defaultValues: { password: "" },
  });

  async function onSubmit({ password }: { password: string }) {
    setFailed(false);
    const { data, error } = await authClient.twoFactor.enable({ password });
    if (error || !data || !("totpURI" in data)) return setFailed(true);
    onEnrolled({ totpURI: data.totpURI, backupCodes: data.backupCodes });
  }

  return (
    <AuthCard title={t.setupTitle} description={t.setupText}>
      <div className="space-y-6">
        {failed && (
          <Alert variant="destructive">
            <AlertDescription>{t.wrongPassword}</AlertDescription>
          </Alert>
        )}
        <form onSubmit={form.handleSubmit(onSubmit)} noValidate>
          <FieldGroup>
            <TextField
              control={form.control}
              name="password"
              label={t.password}
              type="password"
              autoComplete="current-password"
            />
            <SubmitButton pending={form.formState.isSubmitting}>{t.continue}</SubmitButton>
          </FieldGroup>
        </form>
      </div>
    </AuthCard>
  );
}

function Confirm({
  enrolment,
  t,
  validation,
}: {
  enrolment: Enrolment;
  t: AuthText;
  validation: Validation;
}) {
  const router = useRouter();
  const [failed, setFailed] = useState(false);
  const form = useForm<{ code: string }>({
    resolver: zodResolver(totpSchema(validation)),
    defaultValues: { code: "" },
  });

  async function onSubmit({ code }: { code: string }) {
    setFailed(false);
    const { error } = await authClient.twoFactor.verifyTotp({ code: code.trim() });
    if (error) return setFailed(true);
    router.push("/admin");
    router.refresh();
  }

  return (
    <AuthCard title={t.scanTitle}>
      <div className="space-y-6">
        <ol className="list-decimal space-y-2 pl-5 text-body">
          <li>{t.scanStep1}</li>
          <li>{t.scanStep2}</li>
          <li>{t.scanStep3}</li>
        </ol>
        <div className="flex justify-center rounded-md border border-border bg-white p-4">
          <QRCode value={enrolment.totpURI} size={180} />
        </div>
        <div>
          <p className="mb-2 text-label text-ink-muted">{t.backupCodes}</p>
          <ul className="grid grid-cols-2 gap-1 rounded-md bg-surface-sunken p-3 text-data">
            {enrolment.backupCodes.map((code) => (
              <li key={code}>{code}</li>
            ))}
          </ul>
        </div>
        {failed && (
          <Alert variant="destructive">
            <AlertDescription>{t.codeFailedTime}</AlertDescription>
          </Alert>
        )}
        <form onSubmit={form.handleSubmit(onSubmit)} noValidate>
          <FieldGroup>
            <TextField
              control={form.control}
              name="code"
              label={t.sixDigit}
              inputMode="numeric"
              autoComplete="one-time-code"
              className="text-data"
            />
            <SubmitButton pending={form.formState.isSubmitting}>{t.turnOn}</SubmitButton>
          </FieldGroup>
        </form>
      </div>
    </AuthCard>
  );
}
