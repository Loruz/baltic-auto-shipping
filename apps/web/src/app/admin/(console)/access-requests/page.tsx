import {
  adminAccessRequests,
  isUsAccount,
  type AdminAccessRequestRow,
  type BmAccount,
} from "@bas/bidmanager";
import Link from "next/link";
import { AdminNotice } from "@/components/admin/AdminNotice";
import { AdminTabs } from "@/components/admin/AdminTabs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fill } from "@/lib/fill";
import { formatDate } from "@/lib/money";
import { answerAccessRequestAction } from "@/server/admin-actions";
import { adminI18n, type AdminMessages } from "@/server/admin-i18n";
import { getDb } from "@/server/db";
import { getBiddingProvider } from "@/server/providers";
import { requireStaff } from "@/server/session";

const STATUS_TONE = {
  new: "info",
  in_progress: "warning",
  granted: "success",
  declined: "neutral",
} as const satisfies Record<AdminAccessRequestRow["status"], string>;

/**
 * Plan §5 "Access requests" (C10): customers ask for other auctions. Support agrees terms and any
 * fee outside the platform, then assigns a BidManager auction account or declines.
 */
export default async function AccessRequestsPage({
  searchParams,
}: PageProps<"/admin/access-requests">) {
  await requireStaff();
  const { show, error, done } = await searchParams;
  const [{ locale, t }, all] = await Promise.all([adminI18n(), adminAccessRequests(getDb().db)]);
  const a = t.access;
  const open = all.filter((r) => r.status === "new" || r.status === "in_progress");
  const rows = show === "all" ? all : open;
  // The US auction accounts the broker's API key sees; Canadian ones are never assigned (C12).
  const accounts =
    open.length > 0 ? (await getBiddingProvider().listAccounts()).filter(isUsAccount) : [];

  return (
    <div className="flex flex-col gap-5">
      <div className="flex max-w-3xl flex-col gap-1.5">
        <h1 className="text-heading-l">{a.title}</h1>
        <p className="text-body text-ink-muted">{a.intro}</p>
      </div>
      <AdminNotice error={error} done={done} />
      <AdminTabs
        label={t.customers.filterLabel}
        tabs={[
          {
            href: "/admin/access-requests",
            label: a.tabOpen,
            count: open.length,
            active: show !== "all",
          },
          {
            href: "/admin/access-requests?show=all",
            label: a.tabAll,
            count: all.length,
            active: show === "all",
          },
        ]}
      />
      {rows.length === 0 ? (
        <p className="rounded-lg border border-line bg-surface-raised px-5 py-4 text-body text-ink-muted">
          {show === "all" ? a.emptyAll : a.emptyOpen}
        </p>
      ) : (
        <ul className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {rows.map((request) => (
            <li
              key={request.id}
              className="min-w-0 rounded-lg border border-line bg-surface-raised p-5"
            >
              <RequestCard
                request={request}
                accounts={accounts}
                t={t}
                date={(d) => formatDate(d, locale)}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function RequestCard({
  request,
  accounts,
  t,
  date,
}: {
  request: AdminAccessRequestRow;
  accounts: BmAccount[];
  t: AdminMessages;
  date: (d: Date) => string;
}) {
  const a = t.access;
  const isOpen = request.status === "new" || request.status === "in_progress";
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="flex-1 text-heading-s">{request.auction}</h2>
        <Badge variant={STATUS_TONE[request.status]}>{a.status[request.status]}</Badge>
        <span className="text-body-s text-ink-muted">
          {fill(a.asked, { date: date(request.createdAt) })}
        </span>
      </div>
      <p>
        <Link
          href={`/admin/customers/${encodeURIComponent(request.userId)}`}
          className="font-semibold text-brand hover:underline"
        >
          {request.customerName || request.customerEmail}
        </Link>{" "}
        <span className="text-body-s text-ink-muted">{request.customerEmail}</span>
      </p>
      {request.note && <p className="text-body-s">“{request.note}”</p>}
      {request.staffNotes && (
        <p className="text-body-s text-ink-muted">
          {fill(a.staffNotesShown, { notes: request.staffNotes })}
        </p>
      )}
      {request.grantedAccountId &&
        (isOpen ? (
          <p className="text-body-s text-warning">
            {fill(a.grantUnresolved, { account: request.grantedAccountId })}
          </p>
        ) : (
          <p className="text-body-s">{fill(a.assigned, { account: request.grantedAccountId })}</p>
        ))}
      {isOpen && (
        <form
          action={answerAccessRequestAction}
          className="flex flex-col gap-3 border-t border-line pt-3"
        >
          <input type="hidden" name="requestId" value={request.id} />
          <Input
            name="staffNotes"
            aria-label={a.staffNotes}
            placeholder={a.notesPlaceholder}
            defaultValue={request.staffNotes ?? ""}
          />
          <div className="flex flex-wrap items-center gap-2">
            {request.hasBidManagerCustomer ? (
              <select
                name="accountId"
                aria-label={a.accountLabel}
                className="h-9 max-w-full rounded-md border border-line-strong bg-surface-raised px-2 text-body"
                defaultValue={request.grantedAccountId ?? ""}
              >
                <option value="">{a.accountPlaceholder}</option>
                {accounts.map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.provider} {account.region} · {account.username}
                  </option>
                ))}
              </select>
            ) : (
              <span className="text-body-s text-ink-muted">{a.noCustomer}</span>
            )}
            <Button
              name="status"
              value="granted"
              size="sm"
              disabled={!request.hasBidManagerCustomer}
            >
              {a.grant}
            </Button>
            <Button name="status" value="in_progress" variant="outline" size="sm">
              {a.saveNotes}
            </Button>
            <Button name="status" value="declined" variant="ghost" size="sm">
              {a.decline}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
