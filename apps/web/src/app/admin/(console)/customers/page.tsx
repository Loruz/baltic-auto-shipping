import { CUSTOMER_STATES, customerTable, type CustomerState } from "@bas/bidmanager";
import { Download, Search } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { fill } from "@/lib/fill";
import { formatDate, formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { adminI18n } from "@/server/admin-i18n";
import { getDb } from "@/server/db";
import { requireStaff } from "@/server/session";
import { BiddingBadge, StateBadge } from "@/components/admin/CustomerBadges";

const isState = (value: unknown): value is CustomerState =>
  typeof value === "string" && (CUSTOMER_STATES as readonly string[]).includes(value);

/** Plan §5 "Customers": every customer with their state, limit and BidManager account. */
export default async function CustomersPage({ searchParams }: PageProps<"/admin/customers">) {
  const { user } = await requireStaff();
  const params = await searchParams;
  const query = typeof params.q === "string" ? params.q : "";
  const state = isState(params.state) ? params.state : undefined;
  const [{ locale, t }, table] = await Promise.all([
    adminI18n(),
    customerTable(getDb().db, { query, state }),
  ]);
  const c = t.customers;

  const tabHref = (tab?: CustomerState) => {
    const search = new URLSearchParams({
      ...(query ? { q: query } : {}),
      ...(tab ? { state: tab } : {}),
    });
    return `/admin/customers${search.size ? `?${search}` : ""}` as Route;
  };
  const tabs: { key?: CustomerState; label: string; count: number }[] = [
    { label: c.all, count: table.counts.all },
    ...(["ready", "kyc_pending", "onboarding", "awaiting_transfer", "suspended"] as const).map(
      (key) => ({ key, label: t.states[key], count: table.counts[key] }),
    ),
  ];

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end gap-4">
        <div className="flex flex-1 flex-col gap-1">
          <h1 className="text-heading-l">{c.title}</h1>
          <p className="text-body text-ink-muted">
            {fill(c.subtitle, { count: table.counts.all })}
          </p>
        </div>
      </div>

      <nav
        aria-label={c.filterLabel}
        className="flex flex-wrap gap-1 self-start rounded-[10px] bg-surface-sunken p-1"
      >
        {tabs.map((tab) => {
          const current = tab.key === state;
          return (
            <Link
              key={tab.key ?? "all"}
              href={tabHref(tab.key)}
              aria-current={current ? "page" : undefined}
              className={cn(
                "flex h-[34px] items-center gap-1.5 rounded-[7px] px-3.5 text-[14px] leading-5 font-medium text-ink-muted hover:text-ink",
                current &&
                  "bg-surface-raised font-semibold text-ink shadow-[var(--ds-shadow-card)]",
              )}
            >
              {tab.label}
              <span className="text-ink-subtle tabular-nums">{tab.count}</span>
            </Link>
          );
        })}
      </nav>

      <section className="overflow-hidden rounded-lg border border-line bg-surface-raised">
        <form
          role="search"
          className="flex flex-wrap items-center gap-2.5 border-b border-line px-4 py-3"
        >
          {state && <input type="hidden" name="state" value={state} />}
          <label className="flex h-9 max-w-[360px] flex-[1_1_260px] items-center gap-2 rounded-md border border-line-strong px-3 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-focus">
            <Search className="size-4 text-ink-subtle" strokeWidth={1.75} aria-hidden />
            <span className="sr-only">{t.search.label}</span>
            <input
              type="search"
              name="q"
              defaultValue={query}
              placeholder={t.search.placeholder}
              className="min-w-0 flex-1 bg-transparent text-body outline-none placeholder:text-ink-subtle"
            />
          </label>
          <Button variant="outline" size="sm">
            {c.searchButton}
          </Button>
          <span className="ml-auto text-body-s text-ink-subtle">
            {fill(c.shown, { count: table.rows.length })}
          </span>
        </form>

        {table.rows.length === 0 ? (
          <p className="px-4 py-6 text-body text-ink-muted">{c.empty}</p>
        ) : (
          <>
            <ul className="divide-y divide-line md:hidden">
              {table.rows.map((row) => (
                <li key={row.id}>
                  <Link
                    href={`/admin/customers/${encodeURIComponent(row.id)}` as Route}
                    className="flex items-start gap-3 px-4 py-3.5 hover:bg-brand-soft/50"
                  >
                    <Initials name={row.name} />
                    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                      <div className="flex items-baseline gap-2">
                        <span className="min-w-0 flex-1 truncate font-semibold text-brand">
                          {row.type === "company" && row.companyName ? row.companyName : row.name}
                        </span>
                        <span className="text-body-strong tabular-nums">
                          {formatMoney(row.limitUsdCents, "USD", locale)}
                        </span>
                      </div>
                      <span className="truncate text-body-s text-ink-subtle">{row.email}</span>
                      <div className="flex flex-wrap gap-1.5">
                        <StateBadge state={row.state} t={t} />
                        <BiddingBadge bidding={row.bidding} t={t} />
                      </div>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
            <Table className="hidden min-w-[760px] md:table">
              <TableHeader>
                <TableRow className="bg-surface-sunken text-label text-ink-muted uppercase hover:bg-surface-sunken">
                  <TableHead className="px-4">{c.colCustomer}</TableHead>
                  <TableHead className="px-4">{c.colState}</TableHead>
                  <TableHead className="px-4 text-right">{c.colLimit}</TableHead>
                  <TableHead className="px-4">{c.colBidManager}</TableHead>
                  <TableHead className="px-4">{c.colSignedUp}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody className="text-body">
                {table.rows.map((row) => (
                  <TableRow key={row.id} className="relative cursor-pointer hover:bg-brand-soft/50">
                    <TableCell className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <Initials name={row.name} />
                        <div className="flex min-w-0 flex-col">
                          <Link
                            href={`/admin/customers/${encodeURIComponent(row.id)}` as Route}
                            className="font-semibold text-brand hover:underline after:absolute after:inset-0 after:content-['']"
                          >
                            {row.type === "company" && row.companyName ? row.companyName : row.name}
                          </Link>
                          <span className="text-body-s text-ink-subtle">
                            {row.email} · {row.type === "company" ? c.company : c.individual}
                          </span>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="px-4">
                      <StateBadge state={row.state} t={t} />
                    </TableCell>
                    <TableCell className="px-4 text-right tabular-nums">
                      {formatMoney(row.limitUsdCents, "USD", locale)}
                    </TableCell>
                    <TableCell className="px-4">
                      <BiddingBadge bidding={row.bidding} t={t} />
                    </TableCell>
                    <TableCell className="px-4 text-ink-muted">
                      {formatDate(row.createdAt, locale)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </>
        )}
      </section>

      {user.role === "admin" && (
        <form
          action="/admin/export/invoice-details"
          method="post"
          className="flex max-w-3xl flex-col gap-3 rounded-lg border border-line bg-surface-raised p-5"
        >
          <h2 className="text-heading-s">{c.exportTitle}</h2>
          <p className="text-body-s text-ink-muted">{c.exportText}</p>
          <label className="flex items-center gap-2 text-body">
            <input type="checkbox" name="onlyNew" defaultChecked /> {c.exportOnlyNew}
          </label>
          <label className="flex items-center gap-2 text-body">
            <input type="checkbox" name="lock" /> {c.exportLock}
          </label>
          <Button variant="outline" size="sm" className="self-start">
            <Download strokeWidth={1.75} aria-hidden />
            {c.exportButton}
          </Button>
        </form>
      )}
    </div>
  );
}

function Initials({ name }: { name: string }) {
  const letters = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join("");
  return (
    <span
      aria-hidden
      className="flex size-[34px] shrink-0 items-center justify-center rounded-full bg-sea-soft text-[13px] font-semibold text-sea"
    >
      {letters}
    </span>
  );
}
