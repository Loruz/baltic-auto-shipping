"use client";

import type { ComponentProps, ReactNode } from "react";
import { Controller, type Control, type FieldPath, type FieldValues } from "react-hook-form";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

type InputProps = Omit<
  ComponentProps<typeof Input>,
  "name" | "value" | "defaultValue" | "onChange" | "onBlur" | "ref"
>;

interface TextFieldProps<T extends FieldValues> extends InputProps {
  control: Control<T>;
  name: FieldPath<T>;
  label: string;
  /** The rule, in words ("At least 10 characters"); replaced by the error when invalid. */
  description?: string;
  /** Shown at the end of the label row, e.g. a "Forgot password?" link. */
  labelAside?: ReactNode;
}

/**
 * Design system "Field": visible label above the input, one line of help that turns into the
 * error (danger) on failure, linked with aria-describedby.
 */
export function TextField<T extends FieldValues>({
  control,
  name,
  label,
  description,
  labelAside,
  ...input
}: TextFieldProps<T>) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => {
        const helpId = `${field.name}-help`;
        const hasHelp = fieldState.invalid || Boolean(description);
        return (
          <Field data-invalid={fieldState.invalid}>
            {labelAside ? (
              <div className="flex items-baseline justify-between gap-3">
                <FieldLabel htmlFor={field.name}>{label}</FieldLabel>
                {labelAside}
              </div>
            ) : (
              <FieldLabel htmlFor={field.name}>{label}</FieldLabel>
            )}
            <Input
              {...input}
              {...field}
              id={field.name}
              aria-invalid={fieldState.invalid}
              aria-describedby={hasHelp ? helpId : undefined}
            />
            {fieldState.invalid ? (
              <FieldError id={helpId} errors={[fieldState.error]} />
            ) : (
              description && <FieldDescription id={helpId}>{description}</FieldDescription>
            )}
          </Field>
        );
      }}
    />
  );
}
