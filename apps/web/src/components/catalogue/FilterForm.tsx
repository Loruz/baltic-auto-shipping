"use client";

import type { Route } from "next";
import { useRouter } from "next/navigation";
import type { ChangeEvent, FormEvent, ReactNode } from "react";
import { ANY } from "./FormSelect";

export const FILTER_FORM_ID = "catalogue-filters";

/**
 * A GET form for catalogue filters (the search panel and the home finder). Nothing applies until
 * the form's submit button is pressed, so several filters can be set in one go.
 */
export function FilterForm({
  action,
  className,
  children,
  id = FILTER_FORM_ID,
}: {
  action: string;
  className?: string;
  children: ReactNode;
  id?: string;
}) {
  const router = useRouter();

  // Blank fields, "any" options and the default sort stay out of the address: shorter links.
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = new URLSearchParams();
    for (const [key, value] of new FormData(event.currentTarget)) {
      const kept = typeof value === "string" && value.trim() && value !== ANY;
      if (kept && !(key === "sort" && value === "sale_soonest")) query.append(key, value.trim());
    }
    router.push(`${action}${query.size ? `?${query}` : ""}` as Route);
  }

  // A new make has other models, so the chosen model no longer applies.
  function onChange(event: ChangeEvent<HTMLFormElement>) {
    const model = event.currentTarget.elements.namedItem("model");
    if (event.target.name === "make" && model instanceof HTMLSelectElement) model.value = "";
  }

  return (
    <form id={id} action={action} className={className} onChange={onChange} onSubmit={onSubmit}>
      {children}
    </form>
  );
}
