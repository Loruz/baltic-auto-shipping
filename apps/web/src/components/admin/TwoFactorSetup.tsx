"use client";

import { messages } from "@bas/i18n";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import QRCode from "react-qr-code";
import { AuthCard } from "@/components/auth/AuthCard";
import { passwordSchema, totpSchema } from "@/components/auth/schemas";
import { TextField } from "@/components/forms/TextField";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FieldGroup } from "@/components/ui/field";
import { authClient } from "@/lib/auth-client";

type Enrolment = { totpURI: string; backupCodes: string[] };
const v = messages.en.validation;

/**
 * Required for staff (plan §5): confirm the password, scan the QR code, store the backup codes,
 * then confirm with a first code. 2FA is active only after that confirmation.
 */
export function TwoFactorSetup() {
  const [enrolment, setEnrolment] = useState<Enrolment | null>(null);
  return enrolment ? <Confirm enrolment={enrolment} /> : <Start onEnrolled={setEnrolment} />;
}

function Start({ onEnrolled }: { onEnrolled: (e: Enrolment) => void }) {
  const [failed, setFailed] = useState(false);
  const form = useForm<{ password: string }>({
    resolver: zodResolver(passwordSchema(v)),
    defaultValues: { password: "" },
  });

  async function onSubmit({ password }: { password: string }) {
    setFailed(false);
    const { data, error } = await authClient.twoFactor.enable({ password });
    if (error || !data || !("totpURI" in data)) return setFailed(true);
    onEnrolled({ totpURI: data.totpURI, backupCodes: data.backupCodes });
  }

  return (
    <AuthCard
      title="Set up two-factor sign-in"
      description="Staff accounts need an authenticator app (Google Authenticator, 1Password, Authy…). Confirm your password to start."
    >
      <div className="space-y-6">
        {failed && (
          <Alert variant="destructive">
            <AlertDescription>Wrong password.</AlertDescription>
          </Alert>
        )}
        <form onSubmit={form.handleSubmit(onSubmit)} noValidate>
          <FieldGroup>
            <TextField
              control={form.control}
              name="password"
              label="Password"
              type="password"
              autoComplete="current-password"
            />
            <Button type="submit" className="w-full" disabled={form.formState.isSubmitting}>
              Continue
            </Button>
          </FieldGroup>
        </form>
      </div>
    </AuthCard>
  );
}

function Confirm({ enrolment }: { enrolment: Enrolment }) {
  const router = useRouter();
  const [failed, setFailed] = useState(false);
  const form = useForm<{ code: string }>({
    resolver: zodResolver(totpSchema(v)),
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
    <AuthCard title="Scan and confirm">
      <div className="space-y-6">
        <ol className="list-decimal space-y-2 pl-5 text-body">
          <li>Scan this code with your authenticator app.</li>
          <li>Save the backup codes somewhere safe. Each works once if you lose your phone.</li>
          <li>Enter the 6-digit code the app shows.</li>
        </ol>
        <div className="flex justify-center rounded-md border border-border bg-white p-4">
          <QRCode value={enrolment.totpURI} size={180} />
        </div>
        <div>
          <p className="mb-2 text-label text-ink-muted">Backup codes</p>
          <ul className="grid grid-cols-2 gap-1 rounded-md bg-surface-sunken p-3 text-data">
            {enrolment.backupCodes.map((code) => (
              <li key={code}>{code}</li>
            ))}
          </ul>
        </div>
        {failed && (
          <Alert variant="destructive">
            <AlertDescription>
              That code didn&apos;t work. Check the time on your phone and try again.
            </AlertDescription>
          </Alert>
        )}
        <form onSubmit={form.handleSubmit(onSubmit)} noValidate>
          <FieldGroup>
            <TextField
              control={form.control}
              name="code"
              label="6-digit code"
              inputMode="numeric"
              autoComplete="one-time-code"
              className="text-data"
            />
            <Button type="submit" className="w-full" disabled={form.formState.isSubmitting}>
              Turn on two-factor sign-in
            </Button>
          </FieldGroup>
        </form>
      </div>
    </AuthCard>
  );
}
