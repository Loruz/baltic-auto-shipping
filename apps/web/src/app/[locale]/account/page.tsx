import { AccountActions } from "@/components/auth/AccountActions";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { resolveLocale } from "@/lib/locale";
import { requireUser } from "@/server/session";

// M8 adds bids, plan, buying power, favourites, saved searches and the refund request.
export default async function AccountPage({ params }: PageProps<"/[locale]/account">) {
  const { locale, t } = await resolveLocale(params);
  const { user } = await requireUser(locale, `/${locale}/account`);
  return (
    <section className="space-y-6">
      <h1 className="text-heading-l">{t.auth.accountTitle}</h1>
      <Card className="max-w-2xl [--card-spacing:--spacing(6)]">
        <CardHeader>
          <CardTitle>
            <h2>{user.name}</h2>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-6">
          <dl>
            <dt className="text-label text-ink-muted">{t.auth.email}</dt>
            <dd className="mt-1 flex flex-wrap items-center gap-2">
              {user.email}
              <span
                className={`rounded-sm px-2 py-0.5 text-body-s ${user.emailVerified ? "bg-success-soft text-success" : "bg-warning-soft text-warning"}`}
              >
                {user.emailVerified ? t.auth.emailVerified : t.auth.emailNotVerified}
              </span>
            </dd>
          </dl>
          <AccountActions
            locale={locale}
            email={user.email}
            emailVerified={user.emailVerified}
            t={t}
          />
        </CardContent>
      </Card>
    </section>
  );
}
