import { adminDepositList, type AdminDepositRow } from "@bas/billing";
import type { Route } from "next";
import Link from "next/link";
import { randomUUID } from "node:crypto";
import { AdminNotice } from "@/components/admin/AdminNotice";
import { AdminTabs } from "@/components/admin/AdminTabs";
import { DEPOSIT_TONE, paymentMethodKey } from "@/components/admin/deposit-labels";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatDateTime, formatMoney } from "@/lib/money";
import { recordManualPaymentAction } from "@/server/admin-actions";
import { adminI18n, type AdminMessages } from "@/server/admin-i18n";
import { getDb } from "@/server/db";
import { requireAdmin } from "@/server/session";

/** Plan §5 "Deposits & payments": bank transfers still expected first, then everything else. */
export default async function DepositsPage({ searchParams }: PageProps<"/admin/deposits">) {
  await requireAdmin();
  const { show, error } = await searchParams;
  const [{ locale, t }, all] = await Promise.all([adminI18n(), adminDepositList(getDb().db)]);
  const d = t.deposits;
  const attention = all.filter((row) => row.needsAction);
  const rows = show === "all" ? all : attention;
  const eur = (cents: number) => formatMoney(cents, "EUR", locale, { withCents: true });
  const usd = (cents: number) => formatMoney(cents, "USD", locale);
  const href = (row: AdminDepositRow) => `/admin/deposits/${row.id}` as Route;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex max-w-3xl flex-col gap-1.5">
        <h1 className="text-heading-l">{d.title}</h1>
        <p className="text-body text-ink-muted">{d.intro}</p>
      </div>
      <AdminNotice error={error} />
      <AdminTabs
        label={t.customers.filterLabel}
        tabs={[
          {
            href: "/admin/deposits",
            label: d.tabAttention,
            count: attention.length,
            active: show !== "all",
          },
          {
            href: "/admin/deposits?show=all",
            label: d.tabAll,
            count: all.length,
            active: show === "all",
          },
        ]}
      />
      <section className="overflow-hidden rounded-lg border border-line bg-surface-raised">
        {rows.length === 0 ? (
          <p className="px-5 py-4 text-body text-ink-muted">
            {show === "all" ? d.emptyAll : d.emptyAttention}
          </p>
        ) : (
          <>
            <ul className="divide-y divide-line md:hidden">
              {rows.map((row) => (
                <li key={row.id}>
                  <Link
                    href={href(row)}
                    className="flex flex-col gap-1.5 px-4 py-3.5 hover:bg-brand-soft/50"
                  >
                    <div className="flex items-baseline gap-2">
                      <span className="min-w-0 flex-1 truncate font-semibold text-brand">
                        #{row.id} · {row.customerName}
                      </span>
                      <span className="text-body-strong tabular-nums">
                        {eur(row.amountEurCents)}
                      </span>
                    </div>
                    <span className="text-body-s text-ink-subtle">
                      {usd(row.grantsLimitUsdCents)} · {t.paymentMethod[paymentMethodKey(row)]} ·{" "}
                      {formatDateTime(row.succeededAt ?? row.createdAt, locale)}
                    </span>
                    <StatusBadge row={row} t={t} />
                  </Link>
                </li>
              ))}
            </ul>
            <Table className="hidden min-w-[900px] md:table">
              <TableHeader>
                <TableRow className="bg-surface-sunken text-label text-ink-muted uppercase hover:bg-surface-sunken">
                  <TableHead className="px-4">#</TableHead>
                  <TableHead className="px-4">{d.colCustomer}</TableHead>
                  <TableHead className="px-4 text-right">{d.colLimit}</TableHead>
                  <TableHead className="px-4 text-right">{d.colAmount}</TableHead>
                  <TableHead className="px-4">{d.colMethod}</TableHead>
                  <TableHead className="px-4">{d.colStatus}</TableHead>
                  <TableHead className="px-4 text-right">{d.colLeft}</TableHead>
                  <TableHead className="px-4">{d.colDate}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody className="text-body">
                {rows.map((row) => (
                  <TableRow key={row.id} className="relative cursor-pointer hover:bg-brand-soft/50">
                    <TableCell className="px-4 py-3">
                      <Link
                        href={href(row)}
                        className="font-semibold text-brand hover:underline after:absolute after:inset-0 after:content-['']"
                      >
                        {row.id}
                      </Link>
                    </TableCell>
                    <TableCell className="px-4">
                      <Link
                        href={`/admin/customers/${encodeURIComponent(row.userId)}` as Route}
                        className="relative z-10 font-semibold text-ink hover:text-brand hover:underline"
                      >
                        {row.customerName}
                      </Link>
                      <div className="text-body-s text-ink-subtle">{row.customerEmail}</div>
                    </TableCell>
                    <TableCell className="px-4 text-right tabular-nums">
                      {usd(row.grantsLimitUsdCents)}
                      {row.planName && (
                        <div className="text-body-s text-ink-subtle">{row.planName}</div>
                      )}
                    </TableCell>
                    <TableCell className="px-4 text-right tabular-nums">
                      {eur(row.amountEurCents)}
                    </TableCell>
                    <TableCell className="px-4">{t.paymentMethod[paymentMethodKey(row)]}</TableCell>
                    <TableCell className="px-4">
                      <StatusBadge row={row} t={t} />
                    </TableCell>
                    <TableCell className="px-4 text-right tabular-nums">
                      {row.status === "succeeded" ? eur(row.remainingEurCents) : "–"}
                    </TableCell>
                    <TableCell className="px-4 text-ink-muted">
                      {formatDateTime(row.succeededAt ?? row.createdAt, locale)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </>
        )}
      </section>
      <ManualPaymentForm t={t} />
    </div>
  );
}

function StatusBadge({ row, t }: { row: AdminDepositRow; t: AdminMessages }) {
  return <Badge variant={DEPOSIT_TONE[row.status]}>{t.depositStatus[row.status]}</Badge>;
}

/** Plan §4.3 "Manual payment": money received outside Stripe grants its limit at once. */
function ManualPaymentForm({ t }: { t: AdminMessages }) {
  const d = t.deposits;
  return (
    <form
      action={recordManualPaymentAction}
      className="flex max-w-3xl flex-col gap-4 rounded-lg border border-line bg-surface-raised p-5"
    >
      <div className="flex flex-col gap-1">
        <h2 className="text-heading-s">{d.manualTitle}</h2>
        <p className="text-body-s text-ink-muted">{d.manualText}</p>
      </div>
      <input type="hidden" name="idempotencyKey" value={randomUUID()} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field id="manual-email" name="email" label={d.manualEmail} type="email" />
        <Field id="manual-reference" name="reference" label={d.manualReference} />
        <Field id="manual-limit" name="limit" label={d.manualLimit} placeholder="10000" />
        <Field id="manual-amount" name="amount" label={d.manualAmount} placeholder="969,00" />
      </div>
      <Button size="sm" className="self-start">
        {d.manualButton}
      </Button>
    </form>
  );
}

function Field({
  id,
  label,
  ...input
}: { id: string; label: string } & React.ComponentProps<typeof Input>) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} required {...input} />
    </div>
  );
}
