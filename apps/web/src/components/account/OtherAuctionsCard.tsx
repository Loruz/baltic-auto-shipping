import type { Locale, Messages } from "@bas/i18n";
import { formatDate } from "@/lib/money";
import { requestAccessAction } from "@/server/access-actions";

export interface AccessRequestView {
  id: number;
  auction: string;
  status: "new" | "in_progress" | "granted" | "declined";
  createdAt: Date;
}

/**
 * Screen "Account": other auctions (C10). Customers bid on the broker's US Copart and IAAI
 * accounts; anything else is agreed with support, who may charge for it.
 */
export function OtherAuctionsCard({
  locale,
  t,
  requests,
  sent,
  missing,
}: {
  locale: Locale;
  t: Messages;
  requests: AccessRequestView[];
  sent: boolean;
  missing: boolean;
}) {
  const a = t.account;
  return (
    <section id="access" className="bas-card gap-4" aria-labelledby="access-h">
      <h2 id="access-h" className="text-heading-m">
        {a.accessTitle}
      </h2>
      <p className="m-0 text-body text-ink-muted">{a.accessText}</p>
      {sent && (
        <p
          role="status"
          className="m-0 rounded-md bg-success-soft px-3 py-2 text-body-s text-success"
        >
          {a.accessSent}
        </p>
      )}
      <form action={requestAccessAction} className="grid gap-3">
        <input type="hidden" name="locale" value={locale} />
        <label className="grid gap-1 text-label">
          {a.accessAuction}
          <input
            name="auction"
            required
            maxLength={120}
            placeholder={a.accessAuctionPlaceholder}
            aria-invalid={missing || undefined}
            className="h-11 rounded-md border border-line bg-surface px-3 text-body"
          />
        </label>
        <label className="grid gap-1 text-label">
          {a.accessNote}
          <textarea
            name="note"
            rows={2}
            maxLength={1000}
            className="rounded-md border border-line bg-surface px-3 py-2 text-body"
          />
        </label>
        <button type="submit" className="bas-btn bas-btn--ghost w-fit">
          {a.accessSend}
        </button>
      </form>
      {requests.length > 0 && (
        <ul className="m-0 grid gap-1 p-0 text-body-s">
          {requests.map((request) => (
            <li key={request.id} className="flex justify-between gap-3 border-t border-line pt-1">
              <span>{request.auction}</span>
              <span className="text-ink-muted">
                {a.accessStatus[request.status]} · {formatDate(request.createdAt, locale)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
