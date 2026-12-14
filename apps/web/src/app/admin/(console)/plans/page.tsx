import { adminPresetList, type AdminPresetRow } from "@bas/billing";
import { AdminNotice } from "@/components/admin/AdminNotice";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createPresetAction, savePresetAction } from "@/server/admin-actions";
import { getDb } from "@/server/db";
import { requireAdmin } from "@/server/session";

/** Cents → the whole dollars staff type back: 1000000 → "10000". */
const toDollars = (cents: number) => String(Math.round(cents / 100));

/**
 * Plan §5 "Plans": the preset limits customers pick from. The deposit percentage, the exchange
 * rate margin and the custom-limit range are site settings, not part of a preset.
 */
export default async function AdminPlansPage({ searchParams }: PageProps<"/admin/plans">) {
  await requireAdmin();
  const { error, saved } = await searchParams;
  const presets = await adminPresetList(getDb().db);

  return (
    <section className="max-w-5xl space-y-6">
      <div className="space-y-2">
        <h1 className="text-heading-l">Plans</h1>
        <p className="text-ink-muted">
          Presets are the limits offered on the plans page. A customer can also type their own
          limit. Deposits already paid keep the limit and price they were paid at, so an edit only
          changes what new customers see. A preset&apos;s &quot;cars at once&quot; applies to every
          customer whose limit is at or above it.
        </p>
      </div>
      <AdminNotice error={error} />
      {typeof saved === "string" && !error && (
        <Alert variant="success" className="max-w-3xl">
          <AlertDescription>Preset saved.</AlertDescription>
        </Alert>
      )}

      {presets.map((preset) => (
        <PresetForm key={preset.planId} preset={preset} />
      ))}

      <Card className="border-dashed [--card-spacing:--spacing(6)]">
        <CardHeader>
          <CardTitle>
            <h2>Add a preset</h2>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form action={createPresetAction} className="space-y-4">
            <PresetFields prefix="new" />
            <Button>Add preset</Button>
          </form>
        </CardContent>
      </Card>
    </section>
  );
}

function PresetForm({ preset }: { preset: AdminPresetRow }) {
  return (
    <Card className={`[--card-spacing:--spacing(6)] ${preset.isActive ? "" : "opacity-70"}`}>
      <CardHeader>
        <CardTitle>
          <h2 className="flex flex-wrap items-center gap-2">
            {preset.name}
            {!preset.isActive && (
              <span className="rounded-sm bg-warning-soft px-2 py-0.5 text-body-s">Hidden</span>
            )}
          </h2>
        </CardTitle>
        <p className="text-body-s text-ink-muted">Code {preset.code}</p>
      </CardHeader>
      <CardContent>
        <form action={savePresetAction} className="space-y-4">
          <input type="hidden" name="planId" value={preset.planId} />
          <PresetFields prefix={`p${preset.planId}`} preset={preset} />
          <label className="flex items-center gap-2">
            <input type="checkbox" name="isActive" defaultChecked={preset.isActive} />
            Offered to customers
          </label>
          <Button variant="outline">Save</Button>
        </form>
      </CardContent>
    </Card>
  );
}

function PresetFields({ prefix, preset }: { prefix: string; preset?: AdminPresetRow }) {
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
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {field("name", "Name", preset?.name, { required: true })}
      {field("limit", "Limit (USD)", preset && toDollars(preset.limitUsdCents), {
        required: true,
        inputMode: "numeric",
      })}
      {field("activeLots", "Cars at once", preset?.activeLotsCountLimit ?? undefined, {
        type: "number",
        min: 1,
        placeholder: "No cap",
      })}
      {field("sortOrder", "Order on the plans page", preset?.sortOrder ?? 0, { type: "number" })}
    </div>
  );
}
