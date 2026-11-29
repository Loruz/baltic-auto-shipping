"use client";

import { LogOut, MailCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";
import type { AuthMessages } from "./schemas";

interface Props {
  locale: string;
  email: string;
  emailVerified: boolean;
  t: AuthMessages;
}

export function AccountActions({ locale, email, emailVerified, t }: Props) {
  const router = useRouter();
  const [sent, setSent] = useState(false);

  async function resend() {
    await authClient.sendVerificationEmail({ email, callbackURL: `/${locale}/account` });
    setSent(true);
  }

  async function signOut() {
    await authClient.signOut();
    router.push(`/${locale}`);
    router.refresh();
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      {!emailVerified &&
        (sent ? (
          <Alert variant="info" className="w-auto">
            <AlertDescription>{t.auth.verificationSent}</AlertDescription>
          </Alert>
        ) : (
          <Button variant="outline" onClick={resend}>
            <MailCheck strokeWidth={1.75} />
            {t.auth.resendVerification}
          </Button>
        ))}
      <Button variant="ghost" onClick={signOut}>
        <LogOut strokeWidth={1.75} />
        {t.auth.signOut}
      </Button>
    </div>
  );
}
