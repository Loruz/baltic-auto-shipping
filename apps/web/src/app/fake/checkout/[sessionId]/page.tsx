import { depositForCheckout, depositIdOfFakeSession } from "@bas/billing";
import { CreditCard, Landmark } from "lucide-react";
import type { Route } from "next";
import { notFound, redirect } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatMoney } from "@/lib/money";
import { safeNextPath } from "@/server/access";
import { getDb } from "@/server/db";
import { fakeCheckoutAction } from "@/server/fake-actions";
import { fakePaymentsEnabled } from "@/server/providers";
import { getSession } from "@/server/session";

/** The fake Stripe Checkout (PAYMENT_PROVIDER=fake). */
export default async function FakeCheckoutPage({
  params,
  searchParams,
}: PageProps<"/fake/checkout/[sessionId]">) {
  if (!fakePaymentsEnabled()) notFound();
  const { sessionId } = await params;
  const query = await searchParams;
  const success = safeNextPath(String(query.success ?? ""), "/");
  const cancel = safeNextPath(String(query.cancel ?? ""), "/");

  const session = await getSession();
  if (!session)
    redirect(`/lt/sign-in?next=${encodeURIComponent(`/fake/checkout/${sessionId}`)}` as Route);
  const depositId = depositIdOfFakeSession(sessionId);
  if (depositId === null) notFound();
  const deposit = await depositForCheckout(getDb().db, sessionId, session.user.id);
  if (!deposit) notFound();

  const amount = formatMoney(deposit.amountEurCents, "EUR", "en", { withCents: true });
  const awaitingTransfer =
    deposit.status === "pending" && deposit.paymentMethod === "bank_transfer";

  const hidden = (
    <>
      <input type="hidden" name="sessionId" value={sessionId} />
      <input type="hidden" name="success" value={success} />
      <input type="hidden" name="cancel" value={cancel} />
    </>
  );
  const button = (
    outcome: string,
    label: React.ReactNode,
    variant: "default" | "outline" | "ghost" | "destructive" = "outline",
  ) => (
    <form action={fakeCheckoutAction}>
      {hidden}
      <input type="hidden" name="outcome" value={outcome} />
      <Button variant={variant} className="w-full">
        {label}
      </Button>
    </form>
  );

  return (
    <Card className="[--card-spacing:--spacing(6)]">
      <CardHeader>
        <CardTitle>
          <h1 className="text-heading-m">Baltic Auto Shipping deposit</h1>
        </CardTitle>
        <CardDescription>
          {formatMoney(deposit.grantsLimitUsdCents, "USD", "en")} bidding limit
          {deposit.planName ? ` (${deposit.planName})` : ""}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <p className="text-display-l">{amount}</p>
        {deposit.status !== "pending" ? (
          <p>
            This checkout is closed.{" "}
            <a className="text-brand underline" href={success}>
              Go back
            </a>
          </p>
        ) : awaitingTransfer ? (
          <div className="space-y-4">
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-md bg-surface-sunken p-4 text-body-s">
              <dt className="text-ink-muted">IBAN</dt>
              <dd className="font-mono">
                LT00 0000 0000 0000 {String(depositId).padStart(4, "0")}
              </dd>
              <dt className="text-ink-muted">Amount</dt>
              <dd>{amount}</dd>
              <dt className="text-ink-muted">Reference</dt>
              <dd className="font-mono">{sessionId.slice(0, 20)}</dd>
            </dl>
            <p className="text-body-s text-ink-muted">
              In real use the money arrives in 1–2 working days. Here you can mark it received.
            </p>
            {button("transfer_received", "Mark the transfer as received", "default")}
            {button("fail", "The transfer failed", "destructive")}
            {button("back", "Back to the site", "ghost")}
          </div>
        ) : (
          <div className="space-y-3">
            {button(
              "card",
              <>
                <CreditCard strokeWidth={1.75} /> Pay by card
              </>,
              "default",
            )}
            {button(
              "transfer",
              <>
                <Landmark strokeWidth={1.75} /> Pay by bank transfer
              </>,
            )}
            {button("fail", "Make the payment fail", "destructive")}
            {button("back", "Cancel and go back", "ghost")}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
