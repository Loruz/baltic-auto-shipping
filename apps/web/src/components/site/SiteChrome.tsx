import { messages, type Locale } from "@bas/i18n";
import type { ReactNode } from "react";
import { getBiddingView } from "@/server/bidding";
import { getSession } from "@/server/session";
import { SiteFooter } from "./SiteFooter";
import { SiteHeader, type HeaderAccount } from "./SiteHeader";

/** The signed-in customer's name and available bidding limit for the header. */
async function headerAccount(): Promise<HeaderAccount | null> {
  const session = await getSession();
  if (!session) return null;
  const { wanted } = await getBiddingView(session.user.id);
  return {
    name: session.user.name || session.user.email,
    // What the customer can bid with now; hidden until the first deposit is paid.
    limitUsdCents:
      wanted.breakdown.limitUsdCents > 0 ? Math.max(0, wanted.breakdown.availableUsdCents) : null,
  };
}

/**
 * Design system "SiteHeader" and the footer around the customer pages. The sign-in screens have
 * their own full-screen layout without them.
 */
export async function SiteChrome({ locale, children }: { locale: Locale; children: ReactNode }) {
  const t = messages[locale];
  return (
    <>
      <SiteHeader locale={locale} t={t} account={await headerAccount()} />
      <div className="flex-1">{children}</div>
      <SiteFooter locale={locale} t={t} />
    </>
  );
}
