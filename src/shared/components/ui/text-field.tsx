"use client";

import { useId, useState } from "react";
import type { InputHTMLAttributes, ReactNode } from "react";
import { cn } from "@/shared/lib/cn";
import { formatPhone } from "@/shared/lib/format";
import { FieldLabel, useFieldGapClass, useIsOfficeField } from "./field-label";

export type TextFieldKind = "text" | "number" | "tel" | "password";

export type TextFieldProps = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "type" | "onChange" | "value" | "defaultValue" | "size"
> & {
  label: string;
  kind?: TextFieldKind;
  value: string;
  onValueChange: (value: string) => void;
  error?: string;
  /** 오류 메시지 오른쪽의 복구 동작. 오류 텍스트와 같은 줄에 둔다. */
  errorAction?: ReactNode;
  unit?: string;
  hint?: string;
  /** 입력창 오른쪽의 작은 버튼(전송·인증·검색 등). */
  actionLabel?: string;
  onAction?: () => void;
  isActionDisabled?: boolean;
  /** secondary는 연한 브랜드 바탕·브랜드 테두리의 보조 버튼이다. 검색처럼 입력을 돕는 동작에 쓴다. */
  actionVariant?: "primary" | "secondary";
  /** 인증 대기 시간 등 오른쪽에 표시할 남은 시간. */
  timerText?: string;
  /** 인증 상태 문구. */
  statusText?: ReactNode;
  required?: boolean;
  /** 로그인·가입 비밀번호 입력에서만 사용한다. */
  showPasswordToggle?: boolean;
  /** 인증용 전화번호 형식으로 변환하지 않고 업무 연락처 입력값을 보존한다. */
  allowInternational?: boolean;
  /** form은 업무 양식의 48px, compact는 필터 막대의 42px 입력 규격이다. */
  size?: "default" | "form" | "compact";
  /** caption은 라벨을 14/20으로 낮춘다. 값(16)보다 라벨이 크지 않아야 하는 화면에서 쓴다. */
  labelSize?: "body" | "caption";
};

const inputTypeByKind: Record<TextFieldKind, string> = {
  text: "text",
  number: "text",
  tel: "tel",
  password: "password",
};

const controlClassBySize = {
  default: "h-[58px] gap-4 rounded-control border px-5",
  form: "h-12 gap-2 rounded-control border px-4",
  compact: "h-[42px] gap-2 rounded-small border px-[10px]",
};

export function TextField({
  label,
  kind = "text",
  value,
  onValueChange,
  error,
  errorAction,
  unit,
  hint,
  actionLabel,
  onAction,
  isActionDisabled,
  actionVariant = "primary",
  timerText,
  statusText,
  required,
  showPasswordToggle = false,
  allowInternational,
  size = "default",
  labelSize,
  id,
  className,
  maxLength,
  ...rest
}: TextFieldProps) {
  const fieldGapClass = useFieldGapClass();
  const isOffice = useIsOfficeField();
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const messageId = `${inputId}-message`;
  const hasMessage = Boolean(error || hint || statusText);
  const [isPasswordVisible, setIsPasswordVisible] = useState(false);
  const isForm = size === "form";

  function handleChange(raw: string) {
    if (kind === "tel") return onValueChange(formatPhone(raw, allowInternational));
    if (kind === "number") return onValueChange(raw.replace(/\D/g, ""));
    return onValueChange(raw);
  }

  return (
    <div className={cn("flex min-w-0 flex-col", isForm ? "gap-2" : fieldGapClass, className)}>
      <FieldLabel
        htmlFor={inputId}
        required={required}
        size={labelSize ?? (isForm ? "caption" : "body")}
        statusRequired={isForm}
      >
        {label}
      </FieldLabel>
      <div
        className={cn(
          "text-field-control flex items-center bg-white focus-within:border-primary",
          controlClassBySize[size],
          "border-control",
          isOffice && size === "default" && "lg:h-12 lg:gap-2 lg:px-4",
        )}
      >
        <input
          {...rest}
          id={inputId}
          type={kind === "password" && isPasswordVisible ? "text" : inputTypeByKind[kind]}
          inputMode={kind === "number" ? "numeric" : kind === "tel" ? "tel" : rest.inputMode}
          autoComplete={
            kind === "password" ? (rest.autoComplete ?? "current-password") : rest.autoComplete
          }
          value={value}
          required={required}
          maxLength={maxLength}
          aria-invalid={error ? true : undefined}
          aria-describedby={hasMessage ? messageId : undefined}
          onChange={(event) => handleChange(event.target.value)}
          className={cn(
            "min-w-0 flex-1 self-stretch bg-transparent text-body text-ink outline-none placeholder:font-normal disabled:cursor-not-allowed disabled:text-ink-3",
            isForm ? "font-normal placeholder:text-ink-2" : "font-medium placeholder:text-muted",
            isOffice && !isForm && "lg:font-normal lg:placeholder:text-ink-2",
          )}
        />
        {unit ? (
          <span aria-hidden="true" className="shrink-0 text-caption text-ink-2">
            {unit}
          </span>
        ) : null}
        {timerText ? (
          <span role="timer" className="text-body font-medium text-danger">
            {timerText}
          </span>
        ) : null}
        {actionLabel ? (
          <button
            type="button"
            onClick={onAction}
            disabled={isActionDisabled}
            className={cn(
              "min-h-8 min-w-14 shrink-0 rounded-control px-3 text-caption font-semibold disabled:cursor-not-allowed disabled:opacity-50",
              actionVariant === "secondary"
                ? "border border-primary bg-primary-soft text-primary hover:bg-primary-line"
                : "bg-primary text-white hover:bg-primary-hover",
            )}
          >
            {actionLabel}
          </button>
        ) : null}
        {kind === "password" && showPasswordToggle ? (
          <button
            type="button"
            onClick={() => setIsPasswordVisible((current) => !current)}
            aria-label={`입력값 ${isPasswordVisible ? "숨기기" : "보기"}: ${label}`}
            className="min-h-8 shrink-0 text-caption font-semibold text-primary hover:text-primary-hover focus-visible:rounded-small focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            {isPasswordVisible ? "숨기기" : "보기"}
          </button>
        ) : null}
      </div>
      {error && errorAction ? (
        <div className="-mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-caption">
          <p id={messageId} role="alert" className="text-danger">
            {error}
          </p>
          {errorAction}
        </div>
      ) : hasMessage ? (
        <p
          id={messageId}
          role={error ? "alert" : undefined}
          className={cn(
            !isForm && "-mt-2",
            "text-caption",
            isOffice && "lg:mt-0",
            error ? "text-danger" : statusText ? "text-primary" : "text-ink-2",
          )}
        >
          {error ?? statusText ?? hint}
        </p>
      ) : null}
    </div>
  );
}
