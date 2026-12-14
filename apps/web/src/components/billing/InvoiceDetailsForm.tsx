"use client";

import { EU_COUNTRIES, invoiceDetailsSchema } from "@bas/customers/invoice-details";
import { zodResolver } from "@hookform/resolvers/zod";
import type { Locale, Messages } from "@bas/i18n";
import type { Route } from "next";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Controller, useForm, type FieldErrors, type Resolver } from "react-hook-form";
import { ChoiceSelect } from "@/components/forms/ChoiceSelect";
import { TextField } from "@/components/forms/TextField";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { saveInvoiceDetailsAction } from "@/server/billing-actions";

/** Every field of both customer types; the schema keeps the ones the chosen type needs. */
export interface InvoiceFormValues {
  type: "individual" | "company";
  firstName: string;
  lastName: string;
  companyName: string;
  companyCode: string;
  vatNumber: string;
  contactPerson: string;
  street: string;
  city: string;
  postcode: string;
  country: string;
  phone: string;
}

interface InvoiceDetailsFormProps {
  locale: Locale;
  t: Pick<Messages, "access" | "validation" | "billingErrors">;
  initial: InvoiceFormValues;
  /** Where to go once saved: the next step. */
  nextHref: string;
}

type ValidationCode = keyof Messages["validation"];

/** The schema reports codes (`required`, `invalidVat`, …); show the locale's sentence instead. */
function translatedResolver(v: Messages["validation"]): Resolver<InvoiceFormValues> {
  const base = zodResolver(invoiceDetailsSchema) as unknown as Resolver<InvoiceFormValues>;
  return async (values, context, options) => {
    const result = await base(values, context, options);
    if (Object.keys(result.errors).length === 0) return result;
    const errors: FieldErrors<InvoiceFormValues> = {};
    for (const [field, error] of Object.entries(result.errors)) {
      const code = error?.message as ValidationCode | undefined;
      errors[field as keyof InvoiceFormValues] = {
        ...error,
        message: code && code in v ? v[code] : v.required,
      } as never;
    }
    return { values: {}, errors };
  };
}

/** Plan §4.2 step 4 (C8): a private person's or a company's invoice details. */
export function InvoiceDetailsForm({ locale, t, initial, nextHref }: InvoiceDetailsFormProps) {
  const m = t.access;
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const form = useForm<InvoiceFormValues>({
    resolver: translatedResolver(t.validation),
    defaultValues: initial,
  });
  const type = form.watch("type");
  const countryNames = new Intl.DisplayNames([locale === "lt" ? "lt-LT" : "en-GB"], {
    type: "region",
  });
  const countries = EU_COUNTRIES.map((code) => ({
    value: code,
    label: countryNames.of(code) ?? code,
  })).sort((a, b) => a.label.localeCompare(b.label, locale));

  async function onSubmit(values: InvoiceFormValues) {
    setError(null);
    const result = await saveInvoiceDetailsAction(locale, { ...values });
    if ("error" in result) {
      const code = result.error as keyof Messages["billingErrors"];
      return setError(t.billingErrors[code] ?? t.billingErrors.generic);
    }
    router.push(nextHref as Route);
    router.refresh();
  }

  const text = (name: keyof InvoiceFormValues, label: string, autoComplete?: string) => (
    <TextField control={form.control} name={name} label={label} autoComplete={autoComplete} />
  );

  return (
    <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="flex flex-col gap-5">
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <div
        role="group"
        aria-label={m.whoIsBuying}
        className="inline-flex w-fit overflow-hidden rounded-md border border-line-strong"
      >
        {(["individual", "company"] as const).map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={type === option}
            onClick={() => form.setValue("type", option)}
            className="flex h-11 items-center px-[18px] text-body-strong text-ink-muted aria-pressed:bg-brand aria-pressed:text-on-brand focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus"
          >
            {m[option]}
          </button>
        ))}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        {type === "individual" ? (
          <>
            {text("firstName", m.firstName, "given-name")}
            {text("lastName", m.lastName, "family-name")}
          </>
        ) : (
          <>
            {text("companyName", m.companyName, "organization")}
            {text("companyCode", m.companyCode)}
            <TextField
              control={form.control}
              name="vatNumber"
              label={m.vatNumber}
              description={m.vatHelp}
            />
            {text("contactPerson", m.contactPerson, "name")}
          </>
        )}
        <div className="sm:col-span-2">
          {text("street", type === "company" ? m.registeredStreet : m.street, "street-address")}
        </div>
        {text("city", m.city, "address-level2")}
        {text("postcode", m.postcode, "postal-code")}
        <Controller
          control={form.control}
          name="country"
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor="country">{m.country}</FieldLabel>
              <ChoiceSelect
                id="country"
                value={field.value}
                onChange={field.onChange}
                choices={countries}
              />
              {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
            </Field>
          )}
        />
        {text("phone", m.phone, "tel")}
      </div>

      <p className="m-0 text-body-s text-ink-subtle">{m.editableNote}</p>
      <Button type="submit" className="w-fit" disabled={form.formState.isSubmitting}>
        {m.saveContinue}
      </Button>
    </form>
  );
}
