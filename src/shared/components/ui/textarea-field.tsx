"use client";

import { useId } from "react";
import type { TextareaHTMLAttributes } from "react";
import { cn } from "@/shared/lib/cn";
import { FieldLabel, useFieldGapClass, useIsOfficeField } from "./field-label";

export type TextAreaFieldProps = Omit<
  TextareaHTMLAttributes<HTMLTextAreaElement>,
  "onChange" | "value"
> & {
  label: string;
  value: string;
  onValueChange: (value: string) => void;
  error?: string;
  hint?: string;
};

export function TextAreaField({
  label,
  value,
  onValueChange,
  error,
  hint,
  id,
  rows = 5,
  className,
  ...rest
}: TextAreaFieldProps) {
  const fieldGapClass = useFieldGapClass();
  const isOffice = useIsOfficeField();
  const generatedId = useId();
  const fieldId = id ?? generatedId;
  const messageId = `${fieldId}-message`;
  return (
    <div className={cn("flex flex-col", fieldGapClass)}>
      <FieldLabel htmlFor={fieldId} required={rest.required}>
        {label}
      </FieldLabel>
      <textarea
        {...rest}
        id={fieldId}
        rows={rows}
        value={value}
        aria-invalid={error ? true : undefined}
        aria-describedby={error || hint ? messageId : undefined}
        onChange={(event) => onValueChange(event.target.value)}
        className={cn(
          "rounded-control border bg-white px-5 py-4 text-body font-medium text-ink focus:border-primary disabled:cursor-not-allowed disabled:text-ink-3",
          error ? "border-danger" : "border-control",
          isOffice && "lg:min-h-[120px] lg:resize-y lg:px-4 lg:py-3 lg:font-normal",
          className,
        )}
      />
      {error ? (
        <p id={messageId} role="alert" className="text-caption text-danger">
          {error}
        </p>
      ) : hint ? (
        <p id={messageId} className="text-caption text-ink-2">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
