"use client";

import { useActionState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { saveTableAction } from "@/server/rate-actions";

/**
 * One rate table as CSV. Drafts get an editable box and a Save button; published cards show the
 * same text read-only, ready to copy into a spreadsheet.
 */
export function RateTableEditor({
  cardId,
  table,
  csv,
  editable,
  labels,
}: {
  cardId: number;
  table: string;
  csv: string;
  editable: boolean;
  /** In the staff member's console language. */
  labels: { csv: string; nothingSaved: string; saved: string; saving: string; save: string };
}) {
  const [state, save, saving] = useActionState(saveTableAction, null);
  return (
    <form action={save} className="space-y-3">
      <input type="hidden" name="cardId" value={cardId} />
      <input type="hidden" name="table" value={table} />
      <textarea
        name="csv"
        aria-label={labels.csv}
        readOnly={!editable}
        defaultValue={state?.csv ?? csv}
        spellCheck={false}
        rows={Math.min(18, csv.split("\n").length + 1)}
        className="w-full rounded-lg border border-line-strong bg-surface-raised p-3 font-mono text-body-s"
      />
      {state?.errors && (
        <Alert variant="destructive">
          <AlertDescription>
            {labels.nothingSaved}
            <ul className="mt-1 list-disc pl-5">
              {state.errors.map((error) => (
                <li key={error}>{error}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}
      {state?.saved !== undefined && (
        <Alert variant="success">
          <AlertDescription>
            {labels.saved.replace("{count}", String(state.saved))}
          </AlertDescription>
        </Alert>
      )}
      {editable && (
        <Button variant="outline" size="sm" disabled={saving}>
          {saving ? labels.saving : labels.save}
        </Button>
      )}
    </form>
  );
}
