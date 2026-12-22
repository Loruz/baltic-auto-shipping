import { Search } from "lucide-react";
import Image from "next/image";
import { AdminMobileNav } from "@/components/admin/AdminMobileNav";
import { AdminNav, type AdminNavGroup } from "@/components/admin/AdminNav";
import { LocaleSwitch } from "@/components/admin/LocaleSwitch";
import { StaffSignOut } from "@/components/admin/StaffSignOut";
import { adminI18n } from "@/server/admin-i18n";
import { getBiddingOverview } from "@/server/admin-data";
import { requireStaff } from "@/server/session";

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join("");

// Every console page sits behind this guard: staff role + TOTP 2FA (plan §5).
export default async function ConsoleLayout({ children }: LayoutProps<"/admin">) {
  const { user } = await requireStaff();
  const [{ locale, t }, bidding] = await Promise.all([adminI18n(), getBiddingOverview()]);
  const isAdmin = user.role === "admin";

  const groups: AdminNavGroup[] = [
    {
      label: t.nav.groupDaily,
      items: [
        { href: "/admin", label: t.nav.overview, icon: "overview" },
        { href: "/admin/customers", label: t.nav.customers, icon: "customers" },
        {
          href: "/admin/won-cars",
          label: t.nav.wonCars,
          icon: "wonCars",
          count: bidding.overdueCars,
          urgent: true,
        },
        {
          href: "/admin/access-requests",
          label: t.nav.accessRequests,
          icon: "accessRequests",
          count: bidding.newAccessRequests.count,
        },
      ],
    },
  ];
  if (isAdmin) {
    groups.push(
      {
        label: t.nav.groupMoney,
        items: [
          { href: "/admin/deposits", label: t.nav.deposits, icon: "deposits" },
          { href: "/admin/plans", label: t.nav.plans, icon: "plans" },
          { href: "/admin/rates", label: t.nav.rates, icon: "rates" },
        ],
      },
      {
        label: t.nav.groupSystem,
        items: [{ href: "/admin/sync", label: t.nav.sync, icon: "sync" }],
      },
    );
  }
  const name = user.name || user.email;

  const sidebar = (
    <>
      <div className="flex flex-col gap-1.5 px-5 pt-5 pb-2">
        <Image src="/brand/baltic-logo.svg" alt="Baltic Auto Shipping" width={172} height={26} />
        <span className="text-label text-white/55 uppercase">{t.title}</span>
      </div>
      <AdminNav label={t.nav.label} groups={groups} />
      <div className="flex flex-col gap-3 border-t border-white/10 p-4">
        <LocaleSwitch locale={locale} label={t.nav.language} />
        <div className="flex items-center gap-2.5">
          <span
            aria-hidden
            className="flex size-[34px] shrink-0 items-center justify-center rounded-full bg-sea text-[13px] font-semibold"
          >
            {initials(name)}
          </span>
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-[14px] leading-[18px] font-semibold">{name}</span>
            <span className="text-xs text-white/60">
              {isAdmin ? t.nav.roleAdmin : t.nav.roleSupport}
            </span>
          </div>
          <StaffSignOut label={t.nav.signOut} />
        </div>
      </div>
    </>
  );

  return (
    <div className="min-h-dvh bg-surface text-ink md:flex">
      <aside className="sticky top-0 hidden h-dvh w-[248px] shrink-0 flex-col overflow-y-auto bg-harbour text-white md:flex">
        {sidebar}
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-line bg-surface-raised px-4 py-3 md:static md:px-8">
          <AdminMobileNav label={t.nav.label}>{sidebar}</AdminMobileNav>
          <form
            action="/admin/customers"
            role="search"
            className="min-w-0 flex-1 md:ml-auto md:max-w-[520px]"
          >
            <label className="flex h-10 items-center gap-2 rounded-md border border-line-strong bg-surface-raised px-3 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-focus">
              <Search className="size-4 shrink-0 text-ink-subtle" strokeWidth={1.75} aria-hidden />
              <span className="sr-only">{t.search.label}</span>
              <input
                type="search"
                name="q"
                placeholder={t.search.placeholder}
                className="min-w-0 flex-1 bg-transparent text-body outline-none placeholder:text-ink-subtle"
              />
            </label>
          </form>
        </header>
        <main className="w-full p-4 md:p-8">{children}</main>
      </div>
    </div>
  );
}
