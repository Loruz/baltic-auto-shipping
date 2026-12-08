import type { Locale, Messages } from "@bas/i18n";
import Image from "next/image";
import Link from "next/link";

/** The footer from the home design: night gradient, logo, link columns, the data notice. */
export function SiteFooter({ locale, t }: { locale: Locale; t: Messages }) {
  const f = t.footer;
  return (
    <footer className="ll-foot ll-grad ll-on-dark" style={{ paddingBlock: "48px 40px" }}>
      <div className="ll-wrap flex flex-col gap-7">
        <div
          className="grid gap-6"
          style={{ gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))" }}
        >
          <div className="flex flex-col gap-2">
            <Image
              src="/brand/baltic-logo.svg"
              alt={t.site.name}
              width={215}
              height={32}
              className="h-8 w-auto self-start"
            />
            <p className="m-0 max-w-[260px] text-sm text-[color:var(--ds-ink-muted)]">{f.about}</p>
          </div>
          <nav aria-label={f.buy} className="flex flex-col">
            <span className="ll-label mb-1.5">{f.buy}</span>
            <Link href={`/${locale}/search`}>{f.searchCars}</Link>
            <Link href={`/${locale}/plans`}>{f.plans}</Link>
          </nav>
          <nav aria-label={f.help} className="flex flex-col">
            <span className="ll-label mb-1.5">{f.help}</span>
            <Link href={`/${locale}#how`}>{f.howItWorks}</Link>
          </nav>
        </div>
        <p className="m-0 border-t border-[color:var(--ds-line)] pt-5 text-[13px] leading-[18px] text-[color:var(--ds-ink-subtle)]">
          {f.legal}
        </p>
      </div>
    </footer>
  );
}
