import type { Messages } from "@bas/i18n";
import { SORTS, type Sort } from "@bas/search";
import type { Route } from "next";
import Link from "next/link";
import { fill } from "@/lib/fill";
import { FILTER_FORM_ID } from "../FilterForm";
import { FormSelect } from "../FormSelect";

/** Above the results: how many cars, a chip per active filter, and the sort order. */
export function ResultsToolbar({
  total,
  totalText,
  chips,
  sort,
  t,
}: {
  total: number;
  /** `total`, formatted for the reader. */
  totalText: string;
  chips: { label: string; href: Route }[];
  sort: Sort;
  t: Messages;
}) {
  const c = t.catalogue;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">
          {total === 1 ? c.resultOne : fill(c.results, { count: totalText })}
        </span>
        {chips.map((chip) => (
          <Link
            key={chip.href}
            className="bas-chip"
            href={chip.href}
            aria-label={fill(c.removeFilter, { name: chip.label })}
          >
            {chip.label} <span aria-hidden="true">×</span>
          </Link>
        ))}
      </div>
      <div className="flex items-center gap-2">
        <label htmlFor="sort" className="text-sm text-ink-muted">
          {c.sortBy}
        </label>
        {/* Lives outside the filter form, so it names the form and submits it itself. */}
        <FormSelect
          key={sort}
          id="sort"
          name="sort"
          form={FILTER_FORM_ID}
          submitOnChange
          size="sm"
          defaultValue={sort}
          className="w-auto font-semibold"
          options={SORTS.map((s) => ({ value: s, label: c[`sort_${s}`] }))}
        />
      </div>
    </div>
  );
}
