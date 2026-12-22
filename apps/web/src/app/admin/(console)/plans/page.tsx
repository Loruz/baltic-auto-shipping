import { adminPresetList, type AdminPresetRow } from "@bas/billing";
import { AdminNotice } from "@/components/admin/AdminNotice";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createPresetAction, savePresetAction } from "@/server/admin-actions";
import { fill } from "@/lib/fill";
import { adminI18n, type AdminMessages } from "@/server/admin-i18n";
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
  const [{ t }, presets] = await Promise.all([adminI18n(), adminPresetList(getDb().db)]);
  const p = t.plans;

  return (
    <section className="flex max-w-5xl flex-col gap-6">
      <div className="flex max-w-3xl flex-col gap-1.5">
        <h1 className="text-heading-l">{p.title}</h1>
        <p className="text-body text-ink-muted">{p.intro}</p>
      </div>
      <AdminNotice error={error} />
      {typeof saved === "string" && !error && (
        <Alert variant="success" className="max-w-3xl">
          <AlertDescription>{p.saved}</AlertDescription>
        </Alert>
      )}

      {presets.map((preset) => (
        <PresetForm key={preset.planId} preset={preset} t={t} />
      ))}

      <Card className="border-dashed [--card-spacing:--spacing(6)]">
        <CardHeader>
          <CardTitle>
            <h2>{p.addTitle}</h2>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form action={createPresetAction} className="space-y-4">
            <PresetFields prefix="new" t={t} />
            <Button size="sm">{p.add}</Button>
          </form>
        </CardContent>
      </Card>
    </section>
  );
}

function PresetForm({ preset, t }: { preset: AdminPresetRow; t: AdminMessages }) {
  const p = t.plans;
  return (
    <Card className={`[--card-spacing:--spacing(6)] ${preset.isActive ? "" : "opacity-70"}`}>
      <CardHeader>
        <CardTitle>
          <h2 className="flex flex-wrap items-center gap-2">
            {preset.name}
            {!preset.isActive && (
              <span className="rounded-sm bg-warning-soft px-2 py-0.5 text-body-s">{p.hidden}</span>
            )}
          </h2>
        </CardTitle>
        <p className="text-body-s text-ink-muted">{fill(p.code, { code: preset.code })}</p>
      </CardHeader>
      <CardContent>
        <form action={savePresetAction} className="space-y-4">
          <input type="hidden" name="planId" value={preset.planId} />
          <PresetFields prefix={`p${preset.planId}`} preset={preset} t={t} />
          <label className="flex items-center gap-2">
            <input type="checkbox" name="isActive" defaultChecked={preset.isActive} />
            {p.offered}
          </label>
          <Button variant="outline" size="sm">
            {p.save}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function PresetFields({
  prefix,
  preset,
  t,
}: {
  prefix: string;
  preset?: AdminPresetRow;
  t: AdminMessages;
}) {
  const p = t.plans;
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
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
      {field("name", p.name, preset?.name, { required: true })}
      {field("limit", p.limit, preset && toDollars(preset.limitUsdCents), {
        required: true,
        inputMode: "numeric",
      })}
      {field("sortOrder", p.order, preset?.sortOrder ?? 0, { type: "number" })}
    </div>
  );
}
