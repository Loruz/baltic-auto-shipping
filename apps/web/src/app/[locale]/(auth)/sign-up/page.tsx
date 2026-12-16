import { AuthCard } from "@/components/auth/AuthCard";
import { AuthShell, languageSwitch } from "@/components/auth/AuthShell";
import { SignUpForm } from "@/components/auth/SignUpForm";
import { resolveLocale } from "@/lib/locale";
import type { Route } from "next";
import Link from "next/link";
import { googleSignInEnabled } from "@/server/env";

export default async function SignUpPage({ params }: PageProps<"/[locale]/sign-up">) {
  const { locale, t } = await resolveLocale(params);
  return (
    <AuthShell
      t={t}
      panel="signUp"
      homeHref={`/${locale}` as Route}
      languageSwitch={languageSwitch(locale, t, "/sign-up")}
    >
      <AuthCard
        title={t.auth.signUp}
        description={
          <>
            {t.auth.haveAccount}{" "}
            <Link href={`/${locale}/sign-in`} className="font-semibold text-brand hover:text-ink">
              {t.auth.signIn}
            </Link>
          </>
        }
      >
        <SignUpForm locale={locale} googleEnabled={await googleSignInEnabled()} t={t} />
      </AuthCard>
    </AuthShell>
  );
}
