"use client";

import type { Route } from "next";
import { useRouter } from "next/navigation";
import type { ChangeEvent, FormEvent, ReactNode } from "react";
import { ANY } from "./FormSelect";

export const FILTER_FORM_ID = "catalogue-filters";

/**
 * The catalogue's GET form. Without JavaScript the "Show cars" button submits it; with it, ticking
 * a box or picking from a list applies at once. Typed numbers wait for Enter or the button.
 */
export function FilterForm({
  action,
  className,
  children,
  id = FILTER_FORM_ID,
  applyOnChange = true,
}: {
  action: string;
  className?: string;
  children: ReactNode;
  id?: string;
  /** Apply ticked boxes and picked options at once (the catalogue); off for the home finder. */
  applyOnChange?: boolean;
}) {
  const router = useRouter();
  // Blank fields and the default sort stay out of the address, so links stay short.
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = new URLSearchParams();
    for (const [key, value] of new FormData(event.currentTarget)) {
      if (
        typeof value === "string" &&
        value.trim() &&
        value !== ANY &&
        !(key === "sort" && value === "sale_soonest")
      ) {
        query.append(key, value.trim());
      }
    }
    router.push(`${action}${query.size ? `?${query}` : ""}` as Route);
  }
  function onChange(event: ChangeEvent<HTMLFormElement>) {
    if (!applyOnChange) return;
    const target = event.target as unknown as HTMLInputElement | HTMLSelectElement;
    if (target.type !== "checkbox" && target.tagName !== "SELECT") return;
    const form = event.currentTarget;
    // A new make has other models: drop the old one.
    if (target.name === "make" && form.elements.namedItem("model")) {
      (form.elements.namedItem("model") as HTMLSelectElement).value = "";
    }
    form.requestSubmit();
  }
  return (
    <form id={id} action={action} className={className} onChange={onChange} onSubmit={onSubmit}>
      {children}
    </form>
  );
}
