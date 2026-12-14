import type { Messages } from "@bas/i18n";
import { Alert, AlertDescription } from "@/components/ui/alert";

type ErrorCode = keyof Messages["billingErrors"];

/** The translated message for a `?error=CODE` from a billing or onboarding action. */
export function errorMessage(code: unknown, t: Messages): string | null {
  if (typeof code !== "string" || !code) return null;
  return code in t.billingErrors ? t.billingErrors[code as ErrorCode] : t.billingErrors.generic;
}

export function ErrorNotice({ code, t }: { code: unknown; t: Messages }) {
  const message = errorMessage(code, t);
  if (!message) return null;
  return (
    <Alert variant="destructive" className="max-w-3xl">
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  );
}
