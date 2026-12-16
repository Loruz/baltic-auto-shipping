import { AuthCard } from "@/components/auth/AuthCard";
import { AuthShell, languageSwitch } from "@/components/auth/AuthShell";
import { SignInForm } from "@/components/auth/SignInForm";
import { resolveLocale } from "@/lib/locale";
import type { Route } from "next";
import Link from "next/link";
import { safeNextPath } from "@/server/access";
import { googleSignInEnabled } from "@/server/env";

export default async function SignInPage({ params, searchParams }: PageProps<"/[locale]/sign-in">) {
  const { locale, t } = await resolveLocale(params);
  const { next } = await searchParams;
  const target = safeNextPath(typeof next === "string" ? next : null, `/${locale}/account`);
  const query = typeof next === "string" ? `?next=${encodeURIComponent(target)}` : "";
  return (
    <AuthShell
      t={t}
      panel="signIn"
      homeHref={`/${locale}` as Route}
      languageSwitch={languageSwitch(locale, t, `/sign-in${query}`)}
    >
      <AuthCard
        title={t.auth.signIn}
        description={
          <>
            {t.auth.newHere}{" "}
            <Link href={`/${locale}/sign-up`} className="font-semibold text-brand hover:text-ink">
              {t.auth.createAccountLink}
            </Link>
          </>
        }
      >
        <SignInForm
          locale={locale}
          next={target}
          googleEnabled={await googleSignInEnabled()}
          t={t}
        />
      </AuthCard>
    </AuthShell>
  );
}
