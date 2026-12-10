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
}: {
  cardId: number;
  table: string;
  csv: string;
  editable: boolean;
}) {
  const [state, save, saving] = useActionState(saveTableAction, null);
  return (
    <form action={save} className="space-y-3">
      <input type="hidden" name="cardId" value={cardId} />
      <input type="hidden" name="table" value={table} />
      <textarea
        name="csv"
        aria-label={`${table} as CSV`}
        readOnly={!editable}
        defaultValue={state?.csv ?? csv}
        spellCheck={false}
        rows={Math.min(18, csv.split("\n").length + 1)}
        className="w-full rounded-md border border-input bg-surface-raised p-3 font-mono text-body-s"
      />
      {state?.errors && (
        <Alert variant="destructive">
          <AlertDescription>
            Nothing was saved. Fix these lines and save again:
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
          <AlertDescription>Saved {state.saved} rows.</AlertDescription>
        </Alert>
      )}
      {editable && (
        <Button variant="outline" disabled={saving}>
          {saving ? "Saving…" : "Save table"}
        </Button>
      )}
    </form>
  );
}
