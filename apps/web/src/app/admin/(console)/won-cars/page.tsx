import { adminWonCars, type AdminWonCarRow } from "@bas/bidmanager";
import type { Route } from "next";
import Link from "next/link";
import { AdminNotice } from "@/components/admin/AdminNotice";
import { AdminTabs } from "@/components/admin/AdminTabs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { bidCarTitle } from "@/lib/catalogue";
import { fill } from "@/lib/fill";
import { formatDate, formatMoney } from "@/lib/money";
import { settleWonCarAction } from "@/server/admin-actions";
import { adminI18n, type AdminMessages } from "@/server/admin-i18n";
import { getDb } from "@/server/db";
import { requireStaff } from "@/server/session";

/**
 * Plan §4.5 "Won cars": cars customers won in BidManager. Each one blocks a refund of the
 * customer's deposit until support marks it settled, once the car and everything with it is paid.
 */
export default async function WonCarsPage({ searchParams }: PageProps<"/admin/won-cars">) {
  await requireStaff();
  const { show, error, done } = await searchParams;
  const [{ locale, t }, all] = await Promise.all([adminI18n(), adminWonCars(getDb().db)]);
  const w = t.wonCars;
  const open = all.filter((car) => car.status === "unsettled");
  const rows = show === "all" ? all : open;
  const usd = (cents: number | null) => (cents === null ? "–" : formatMoney(cents, "USD", locale));
  const date = (d: Date) => formatDate(d, locale);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex max-w-3xl flex-col gap-1.5">
        <h1 className="text-heading-l">{w.title}</h1>
        <p className="text-body text-ink-muted">{w.intro}</p>
      </div>
      <AdminNotice error={error} done={done} />
      <AdminTabs
        label={t.customers.filterLabel}
        tabs={[
          { href: "/admin/won-cars", label: w.tabOpen, count: open.length, active: show !== "all" },
          {
            href: "/admin/won-cars?show=all",
            label: w.tabAll,
            count: all.length,
            active: show === "all",
          },
        ]}
      />
      <section className="overflow-hidden rounded-lg border border-line bg-surface-raised">
        {rows.length === 0 ? (
          <p className="px-5 py-4 text-body text-ink-muted">
            {show === "all" ? w.emptyAll : w.emptyOpen}
          </p>
        ) : (
          <>
            <ul className="divide-y divide-line md:hidden">
              {rows.map((car) => (
                <li key={car.id} className="flex flex-col gap-2 px-4 py-3.5">
                  <div className="flex items-baseline gap-2">
                    <span className="min-w-0 flex-1 font-semibold">
                      {bidCarTitle(
                        car,
                        fill(w.lot, { provider: car.provider, lot: car.lotNumber }),
                      )}
                    </span>
                    <span className="text-body-strong tabular-nums">{usd(car.bidUsdCents)}</span>
                  </div>
                  <CustomerLink car={car} />
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge car={car} t={t} date={date} />
                    {car.dueAt && (
                      <span className="text-body-s text-ink-muted">{date(car.dueAt)}</span>
                    )}
                  </div>
                  <SettleButton car={car} label={w.markSettled} />
                </li>
              ))}
            </ul>
            <Table className="hidden min-w-[880px] md:table">
              <TableHeader>
                <TableRow className="bg-surface-sunken text-label text-ink-muted uppercase hover:bg-surface-sunken">
                  <TableHead className="px-4">{w.colCar}</TableHead>
                  <TableHead className="px-4">{w.colCustomer}</TableHead>
                  <TableHead className="px-4 text-right">{w.colBid}</TableHead>
                  <TableHead className="px-4 text-right">{w.colDue}</TableHead>
                  <TableHead className="px-4">{w.colDueDate}</TableHead>
                  <TableHead className="px-4">{w.colStatus}</TableHead>
                  <TableHead className="px-4">
                    <span className="sr-only">{w.markSettled}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody className="text-body">
                {rows.map((car) => (
                  <TableRow key={car.id}>
                    <TableCell className="px-4 py-3">
                      <div className="font-semibold">
                        {bidCarTitle(
                          car,
                          fill(w.lot, { provider: car.provider, lot: car.lotNumber }),
                        )}
                      </div>
                      <div className="font-mono text-body-s text-ink-subtle">
                        {car.provider} · {car.lotNumber}
                        {car.vin && ` · ${car.vin}`}
                      </div>
                    </TableCell>
                    <TableCell className="px-4">
                      <CustomerLink car={car} />
                    </TableCell>
                    <TableCell className="px-4 text-right tabular-nums">
                      {usd(car.bidUsdCents)}
                    </TableCell>
                    <TableCell className="px-4 text-right tabular-nums">
                      {car.invoiceOpen ? usd(car.dueUsdCents) : w.paid}
                    </TableCell>
                    <TableCell className="px-4 text-ink-muted">
                      {car.dueAt ? date(car.dueAt) : "–"}
                    </TableCell>
                    <TableCell className="px-4">
                      <StatusBadge car={car} t={t} date={date} />
                    </TableCell>
                    <TableCell className="px-4 text-right">
                      <SettleButton car={car} label={w.markSettled} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </>
        )}
      </section>
    </div>
  );
}

function CustomerLink({ car }: { car: AdminWonCarRow }) {
  return (
    <div className="flex min-w-0 flex-col">
      <Link
        href={`/admin/customers/${encodeURIComponent(car.userId)}` as Route}
        className="font-semibold text-brand hover:underline"
      >
        {car.customerName || car.customerEmail}
      </Link>
      <span className="truncate text-body-s text-ink-subtle">{car.customerEmail}</span>
    </div>
  );
}

function SettleButton({ car, label }: { car: AdminWonCarRow; label: string }) {
  if (car.status !== "unsettled") return null;
  return (
    <form action={settleWonCarAction}>
      <input type="hidden" name="wonCarId" value={car.id} />
      <Button size="sm" variant="outline">
        {label}
      </Button>
    </form>
  );
}

function StatusBadge({
  car,
  t,
  date,
}: {
  car: AdminWonCarRow;
  t: AdminMessages;
  date: (d: Date) => string;
}) {
  const w = t.wonCars;
  if (car.overdue) return <Badge variant="danger">{w.overdue}</Badge>;
  switch (car.status) {
    case "unsettled":
      return <Badge variant="warning">{w.unsettled}</Badge>;
    case "settled":
      return (
        <Badge variant="success">
          {car.settledAt ? fill(w.settledOn, { date: date(car.settledAt) }) : w.settled}
        </Badge>
      );
    case "closed_forfeit":
      return <Badge>{w.closed_forfeit}</Badge>;
    case "cancelled":
      return <Badge>{w.cancelled}</Badge>;
  }
}
