import {
  adminAccessRequests,
  isUsAccount,
  type AdminAccessRequestRow,
  type BmAccount,
} from "@bas/bidmanager";
import Link from "next/link";
import { AdminNotice } from "@/components/admin/AdminNotice";
import { AdminTabs } from "@/components/admin/AdminTabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDate } from "@/lib/money";
import { answerAccessRequestAction } from "@/server/admin-actions";
import { getDb } from "@/server/db";
import { getBiddingProvider } from "@/server/providers";
import { requireStaff } from "@/server/session";

const STATUS: Record<AdminAccessRequestRow["status"], string> = {
  new: "New",
  in_progress: "In progress",
  granted: "Granted",
  declined: "Declined",
};

/**
 * Plan §5 "Access requests" (C10): customers ask for other auctions. Support agrees terms and any
 * fee outside the platform, then assigns a BidManager auction account or declines.
 */
export default async function AccessRequestsPage({
  searchParams,
}: PageProps<"/admin/access-requests">) {
  await requireStaff();
  const { show, error, done } = await searchParams;
  const all = await adminAccessRequests(getDb().db);
  const open = all.filter((r) => r.status === "new" || r.status === "in_progress");
  const rows = show === "all" ? all : open;
  // The US auction accounts the broker's API key sees; Canadian ones are never assigned (C12).
  const accounts =
    open.length > 0 ? (await getBiddingProvider().listAccounts()).filter(isUsAccount) : [];

  return (
    <section className="space-y-4">
      <h1 className="text-heading-l">Access requests</h1>
      <AdminNotice error={error} done={done} />
      <AdminTabs
        tabs={[
          {
            href: "/admin/access-requests",
            label: `Open (${open.length})`,
            active: show !== "all",
          },
          {
            href: "/admin/access-requests?show=all",
            label: `All (${all.length})`,
            active: show === "all",
          },
        ]}
      />
      {rows.length === 0 ? (
        <p className="text-ink-muted">
          {show === "all" ? "No requests yet." : "No open requests."}
        </p>
      ) : (
        <ul className="space-y-4">
          {rows.map((request) => (
            <li key={request.id} className="rounded-md border border-line bg-surface p-4">
              <RequestCard request={request} accounts={accounts} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function RequestCard({
  request,
  accounts,
}: {
  request: AdminAccessRequestRow;
  accounts: BmAccount[];
}) {
  const isOpen = request.status === "new" || request.status === "in_progress";
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-heading-s">{request.auction}</h2>
        <span className="text-body-s text-ink-muted">
          {STATUS[request.status]} · asked {formatDate(request.createdAt, "en")}
        </span>
      </div>
      <p>
        <Link
          href={`/admin/customers/${encodeURIComponent(request.userId)}`}
          className="text-brand underline"
        >
          {request.customerName || request.customerEmail}
        </Link>{" "}
        <span className="text-body-s text-ink-muted">{request.customerEmail}</span>
      </p>
      {request.note && <p className="text-body-s">“{request.note}”</p>}
      {request.staffNotes && (
        <p className="text-body-s text-ink-muted">Staff notes: {request.staffNotes}</p>
      )}
      {request.grantedAccountId &&
        (isOpen ? (
          <p className="text-body-s text-warning">
            A grant of <span className="font-mono">{request.grantedAccountId}</span> may have gone
            through: BidManager did not answer. Grant it again; it can&apos;t be declined until
            then.
          </p>
        ) : (
          <p className="text-body-s">
            Account assigned: <span className="font-mono">{request.grantedAccountId}</span>
          </p>
        ))}
      {isOpen && (
        <form action={answerAccessRequestAction} className="space-y-3 border-t border-line pt-3">
          <input type="hidden" name="requestId" value={request.id} />
          <Input
            name="staffNotes"
            aria-label="Staff notes"
            placeholder="Notes: terms agreed, fee paid…"
            defaultValue={request.staffNotes ?? ""}
          />
          <div className="flex flex-wrap items-center gap-2">
            {request.hasBidManagerCustomer ? (
              <select
                name="accountId"
                aria-label="Auction account to assign"
                className="h-9 rounded-md border border-line bg-surface px-2"
                defaultValue={request.grantedAccountId ?? ""}
              >
                <option value="">Auction account to assign…</option>
                {accounts.map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.provider} {account.region} · {account.username}
                  </option>
                ))}
              </select>
            ) : (
              <span className="text-body-s text-ink-muted">
                No BidManager account yet: the customer has no paid deposit.
              </span>
            )}
            <Button name="status" value="granted" disabled={!request.hasBidManagerCustomer}>
              Grant
            </Button>
            <Button name="status" value="in_progress" variant="outline">
              Save notes
            </Button>
            <Button name="status" value="declined" variant="ghost">
              Decline
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
