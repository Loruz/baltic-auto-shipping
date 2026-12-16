import { AuthCard } from "@/components/auth/AuthCard";
import { AuthShell } from "@/components/auth/AuthShell";
import { ResetPasswordForm } from "@/components/auth/ResetPasswordForm";
import { resolveLocale } from "@/lib/locale";
import type { Route } from "next";

// Better Auth sends the user here with ?token=… (or ?error=INVALID_TOKEN). No language switch:
// it would drop the one-time token.
export default async function ResetPasswordPage({
  params,
  searchParams,
}: PageProps<"/[locale]/reset-password">) {
  const { locale, t } = await resolveLocale(params);
  const { token } = await searchParams;
  return (
    <AuthShell t={t} panel="signIn" homeHref={`/${locale}` as Route}>
      <AuthCard title={t.auth.resetTitle}>
        <ResetPasswordForm locale={locale} token={typeof token === "string" ? token : null} t={t} />
      </AuthCard>
    </AuthShell>
  );
}
