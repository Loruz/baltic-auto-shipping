import { AuthCard } from "@/components/auth/AuthCard";
import { AuthShell, languageSwitch } from "@/components/auth/AuthShell";
import { ForgotPasswordForm } from "@/components/auth/ForgotPasswordForm";
import { resolveLocale } from "@/lib/locale";
import type { Route } from "next";

export default async function ForgotPasswordPage({
  params,
}: PageProps<"/[locale]/forgot-password">) {
  const { locale, t } = await resolveLocale(params);
  return (
    <AuthShell
      t={t}
      panel="signIn"
      homeHref={`/${locale}` as Route}
      languageSwitch={languageSwitch(locale, t, "/forgot-password")}
    >
      <AuthCard title={t.auth.forgotTitle}>
        <ForgotPasswordForm locale={locale} t={t} />
      </AuthCard>
    </AuthShell>
  );
}
