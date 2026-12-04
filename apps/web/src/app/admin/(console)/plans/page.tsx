import { adminPlanList, type AdminPlanRow } from "@bas/billing";
import { AdminNotice } from "@/components/admin/AdminNotice";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatDateTime } from "@/lib/money";
import { createPlanAction, savePlanAction } from "@/server/admin-actions";
import { getDb } from "@/server/db";
import { requireAdmin } from "@/server/session";

/** Cents → the plain number staff type back: 135000 → "1350", 135050 → "1350.50". */
const toInput = (cents: number | null) =>
  cents === null ? "" : cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2);

/** Plan §5 "Plans": public and custom plans. New terms create a new version. */
export default async function AdminPlansPage({ searchParams }: PageProps<"/admin/plans">) {
  await requireAdmin();
  const { error, saved } = await searchParams;
  const plans = await adminPlanList(getDb().db);

  return (
    <section className="max-w-5xl space-y-6">
      <div className="space-y-2">
        <h1 className="text-heading-l">Plans</h1>
        <p className="text-ink-muted">
          Changing the deposit, buying power or bid limits starts a new version from now on.
          Customers who already paid keep the terms they paid for. Renaming, reordering or hiding a
          plan does not create a version.
        </p>
      </div>
      <AdminNotice error={error} />
      {typeof saved === "string" && !error && (
        <Alert variant="success" className="max-w-3xl">
          <AlertDescription>Plan saved.</AlertDescription>
        </Alert>
      )}

      {plans.map((plan) => (
        <PlanForm key={plan.planId} plan={plan} />
      ))}

      <Card className="border-dashed [--card-spacing:--spacing(6)]">
        <CardHeader>
          <CardTitle>
            <h2>Add a plan</h2>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form action={createPlanAction} className="space-y-4">
            <TermsFields prefix="new" />
            <div className="max-w-md space-y-1">
              <Label htmlFor="new-assigned">Only for this customer (email)</Label>
              <Input
                id="new-assigned"
                name="assignedUserEmail"
                type="email"
                placeholder="Leave empty for a public plan"
              />
              <p className="text-body-s text-ink-muted">
                A custom plan, for example for a dealer, is shown only to this customer.
              </p>
            </div>
            <Button>Add plan</Button>
          </form>
        </CardContent>
      </Card>
    </section>
  );
}

function PlanForm({ plan }: { plan: AdminPlanRow }) {
  return (
    <Card className={`[--card-spacing:--spacing(6)] ${plan.isActive ? "" : "opacity-70"}`}>
      <CardHeader>
        <CardTitle>
          <h2 className="flex flex-wrap items-center gap-2">
            {plan.name}
            <span className="rounded-sm bg-surface-sunken px-2 py-0.5 text-body-s text-ink-muted">
              {plan.assignedUserEmail ? `Custom: ${plan.assignedUserEmail}` : "Public"}
            </span>
            {!plan.isActive && (
              <span className="rounded-sm bg-warning-soft px-2 py-0.5 text-body-s">Hidden</span>
            )}
          </h2>
        </CardTitle>
        <p className="text-body-s text-ink-muted">
          Code {plan.code} · version {plan.version} since {formatDateTime(plan.versionFrom, "en")}
        </p>
      </CardHeader>
      <CardContent>
        <form action={savePlanAction} className="space-y-4">
          <input type="hidden" name="planId" value={plan.planId} />
          <TermsFields prefix={`p${plan.planId}`} plan={plan} />
          <label className="flex items-center gap-2">
            <input type="checkbox" name="isActive" defaultChecked={plan.isActive} />
            Offered to customers
          </label>
          <Button variant="outline">Save</Button>
        </form>
      </CardContent>
    </Card>
  );
}

function TermsFields({ prefix, plan }: { prefix: string; plan?: AdminPlanRow }) {
  const field = (
    name: string,
    label: string,
    value: string | number | undefined,
    extra: React.ComponentProps<typeof Input> = {},
  ) => (
    <div className="space-y-1">
      <Label htmlFor={`${prefix}-${name}`}>{label}</Label>
      <Input id={`${prefix}-${name}`} name={name} defaultValue={value} {...extra} />
    </div>
  );
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {field("name", "Name", plan?.name, { required: true })}
      {field("deposit", "Deposit (EUR)", plan && toInput(plan.depositEurCents), {
        required: true,
        inputMode: "decimal",
      })}
      {field("buyingPower", "Buying power (USD)", plan && toInput(plan.buyingPowerUsdCents), {
        required: true,
        inputMode: "decimal",
      })}
      {field("maxActiveBids", "Active bids at once", plan?.maxActiveBids, {
        required: true,
        type: "number",
        min: 1,
      })}
      {field("perLotCap", "Max bid per lot (USD)", plan && toInput(plan.maxBidPerLotUsdCents), {
        inputMode: "decimal",
        placeholder: "No cap",
      })}
      {field("sortOrder", "Order on the plans page", plan?.sortOrder ?? 0, { type: "number" })}
    </div>
  );
}
