"use client";

import { useRef } from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";

/** Radix items can't have an empty value: "any" options use this, and forms drop it on submit. */
export const ANY = "__any";

export interface SelectOption {
  value: string;
  label: string;
}

/**
 * shadcn Select inside a GET form. Radix keeps a hidden native select with `name`, so the value is
 * submitted like any field, and its change event bubbles to the form.
 * `submitOnChange` is for a select that sits outside its form and names it with `form`.
 */
export function FormSelect({
  id,
  name,
  defaultValue,
  options,
  anyLabel,
  currentLabel,
  form,
  submitOnChange,
  disabled,
  label,
  size = "default",
  className,
}: {
  id: string;
  name: string;
  defaultValue?: string;
  options: SelectOption[];
  /** Adds a first "any" option with this label. */
  anyLabel?: string;
  /**
   * Label for a current value the options no longer list (other filters left it with no lots), so
   * it stays chosen instead of falling back to "any" and being dropped on the next submit.
   */
  currentLabel?: string;
  form?: string;
  submitOnChange?: boolean;
  disabled?: boolean;
  /** For a select without a visible <label htmlFor>. */
  label?: string;
  size?: "default" | "sm";
  className?: string;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const shown =
    defaultValue && !options.some((o) => o.value === defaultValue)
      ? [{ value: defaultValue, label: currentLabel ?? defaultValue }, ...options]
      : options;
  return (
    <Select
      name={name}
      form={form}
      disabled={disabled}
      defaultValue={defaultValue ?? (anyLabel ? ANY : undefined)}
      onValueChange={() => {
        if (!submitOnChange) return;
        const owner = form ? document.getElementById(form) : trigger.current?.closest("form");
        // After Radix has written the hidden select, so the new value is in the form data.
        setTimeout(() => (owner as HTMLFormElement | null)?.requestSubmit());
      }}
    >
      <SelectTrigger
        ref={trigger}
        id={id}
        size={size}
        aria-label={label}
        className={cn("w-full min-w-0", className)}
      >
        <SelectValue placeholder={anyLabel} />
      </SelectTrigger>
      <SelectContent className="max-h-80">
        {anyLabel && <SelectItem value={ANY}>{anyLabel}</SelectItem>}
        {shown.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
