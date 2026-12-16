import { LOCALES, type Locale, type Messages } from "@bas/i18n";
import { BadgeCheck, Ship, Wallet } from "lucide-react";
import type { Route } from "next";
import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";

type Panel = "signIn" | "signUp" | "staff";

/** "Lietuviškai" / "English": the same auth page, with the same query, in the other language. */
export function languageSwitch(locale: Locale, t: Messages, pathAndQuery: string) {
  const other = LOCALES.find((l) => l !== locale) ?? locale;
  return { href: `/${other}${pathAndQuery}` as Route, label: t.auth.otherLanguage, lang: other };
}

/**
 * Screens "Sign in" and "Create account": the harbour-gradient panel with the brand and why to
 * join on the left, the form column on the right. Stacks on narrow screens.
 */
export function AuthShell({
  t,
  panel,
  homeHref,
  languageSwitch,
  children,
}: {
  t: Messages;
  panel: Panel;
  homeHref: Route;
  /** Same page in the other language; none on the English-only staff pages. */
  languageSwitch?: { href: Route; label: string; lang: string };
  children: ReactNode;
}) {
  return (
    <main className="flex min-h-screen flex-wrap bg-surface text-ink">
      <section className="bas-grad bas-on-dark relative flex flex-[1_1_440px] flex-col gap-12 overflow-hidden px-6 pt-10 pb-16 md:px-14 md:pb-30">
        <Waves />
        <div className="bas-brandline relative self-start">
          <Link href={homeHref} className="inline-block">
            <Image
              src="/brand/baltic-logo.svg"
              alt={t.site.name}
              width={270}
              height={40}
              className="block h-10 w-auto"
              priority
            />
          </Link>
          <span className="bas-brandline__divider h-9" aria-hidden="true" />
          <span className="bas-partner">
            <Image
              src="/brand/iaa-market-alliance.webp"
              alt={t.auth.partnerAlt}
              width={160}
              height={32}
              className="h-full w-auto"
            />
          </span>
        </div>
        <PanelText t={t} panel={panel} />
      </section>

      <section className="flex flex-[1_1_440px] items-center justify-center px-6 py-12">
        <div className="flex w-full max-w-[420px] flex-col gap-6">
          {languageSwitch && (
            <div className="flex justify-end text-sm">
              <Link
                href={languageSwitch.href}
                hrefLang={languageSwitch.lang}
                lang={languageSwitch.lang}
                className="font-semibold text-brand hover:text-ink"
              >
                {languageSwitch.label}
              </Link>
            </div>
          )}
          {children}
        </div>
      </section>
    </main>
  );
}

const PROMISE_ICONS = [Wallet, Ship, BadgeCheck];

function PanelText({ t, panel }: { t: Messages; panel: Panel }) {
  const a = t.auth;
  const [title, text] =
    panel === "signUp"
      ? [a.panelSignUpTitle, a.panelSignUpText]
      : panel === "staff"
        ? [a.panelStaffTitle, a.panelStaffText]
        : [a.panelSignInTitle, a.panelSignInText];
  return (
    <>
      <div className="relative flex max-w-[460px] flex-col gap-4">
        <p className="m-0 font-display text-[40px] leading-[44px] font-bold tracking-[-0.02em] text-balance">
          {title}
        </p>
        <p className="m-0 text-[17px] leading-[26px] opacity-90">{text}</p>
      </div>
      {panel === "signIn" && (
        <ul className="relative m-0 flex max-w-[460px] list-none flex-col gap-6 p-0">
          {a.promises.map((promise, i) => {
            const Icon = PROMISE_ICONS[i] ?? BadgeCheck;
            return (
              <li key={promise.title} className="flex items-start gap-3.5">
                <span className="bas-disc bas-disc--glass size-10 rounded-xl">
                  <Icon className="size-[22px]" strokeWidth={1.75} aria-hidden />
                </span>
                <div>
                  <strong className="block text-base">{promise.title}</strong>
                  <span className="text-sm opacity-85">{promise.text}</span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {panel === "signUp" && (
        <ol className="bas-steps relative m-0 flex max-w-[460px] list-none flex-col gap-5 p-0">
          {a.steps.map((step, i) => (
            <li key={step.title} className="flex items-start gap-3.5">
              <span className="bas-steps__num" aria-hidden="true" data-now={i === 0 || undefined}>
                {i + 1}
              </span>
              <div>
                <strong className="block text-base">{step.title}</strong>
                <span className="text-sm opacity-85">{step.text}</span>
              </div>
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

/** The thin white swell lines along the bottom of the panel, as in the design. */
function Waves() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 1440 360"
      preserveAspectRatio="none"
      className="pointer-events-none absolute inset-x-0 bottom-0 h-[360px] w-full"
      fill="none"
      stroke="#FFFFFF"
      strokeWidth="1.25"
    >
      <path opacity=".10" d="M0 250C180 210 320 300 520 262S860 170 1060 214 1320 300 1440 268" />
      <path opacity=".08" d="M0 286C200 246 340 330 540 296S880 210 1080 250 1330 330 1440 304" />
      <path opacity=".06" d="M0 320C220 284 360 356 560 330S900 252 1100 286 1340 356 1440 336" />
      <path opacity=".12" d="M0 214C160 178 300 262 500 226S840 132 1040 178 1310 262 1440 232" />
    </svg>
  );
}
