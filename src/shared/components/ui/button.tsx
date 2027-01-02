"use client";

import { useRef } from "react";
import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";
import Link from "next/link";
import { cn } from "@/shared/lib/cn";

export type ButtonVariant = "submit" | "cancel" | "outlined" | "ghost" | "neutral";
type ButtonSize = "md" | "sm" | "action" | "form";

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  /** 처리 중에는 중복 제출을 막고 aria-busy를 알린다. */
  isLoading?: boolean;
  /** 누를 수 없게 막되 키보드 초점은 받게 한다(disabled 속성 없이 aria-disabled만 둔다). */
  isSoftDisabled?: boolean;
  size?: ButtonSize;
  fullWidth?: boolean;
  /** 안내 화면의 긴 단일 버튼. 폭 230을 쓴다. */
  isWide?: boolean;
  /** 서버에 한 번만 보내야 하는 버튼에 쓴다. 더블 클릭의 두 번째 클릭은 처리 중 표시가 그려지기 전이라 무시한다. */
  guardDoubleClick?: boolean;
  ref?: Ref<HTMLButtonElement>;
};

const variantClass: Record<ButtonVariant, string> = {
  submit: "bg-primary text-white hover:bg-primary-hover active:bg-primary-pressed",
  cancel: "bg-primary-soft text-ink-2 hover:bg-primary-line active:bg-primary-line",
  outlined:
    "bg-primary-soft text-primary border border-primary hover:bg-primary-line hover:shadow-[0_2px_8px_rgb(51_53_166/0.18)] active:bg-primary-line active:shadow-none",
  ghost: "bg-white text-ink-2 border border-line clickable-control",
  neutral: "bg-white text-ink border border-line clickable-control",
};
const variantWeight: Record<ButtonVariant, string> = {
  submit: "font-bold",
  cancel: "font-medium",
  outlined: "font-semibold",
  ghost: "font-medium",
  neutral: "font-semibold",
};

const buttonBaseClass =
  "inline-flex items-center justify-center rounded-control text-body transition-[color,background-color,border-color,box-shadow] duration-150";
const buttonSizeClass = {
  md: "h-12 min-w-[120px] gap-2 px-10",
  sm: "h-9 gap-1.5 px-3.5 text-caption",
  action: "h-10 gap-2 px-4",
  form: "h-12 gap-2 px-4",
} as const;

const DOUBLE_CLICK_GUARD_MS = 300;

export function ButtonLink({
  href,
  children,
  variant = "cancel",
  size = "md",
  className,
  "aria-describedby": ariaDescribedBy,
}: {
  href: string;
  children: ReactNode;
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
  "aria-describedby"?: string;
}) {
  return (
    <Link
      href={href}
      aria-describedby={ariaDescribedBy}
      className={cn(
        buttonBaseClass,
        buttonSizeClass[size],
        variantClass[variant],
        size === "action" || size === "form" ? "font-semibold" : variantWeight[variant],
        className,
      )}
    >
      {children}
    </Link>
  );
}

export function Button({
  variant = "submit",
  isLoading = false,
  isSoftDisabled = false,
  size = "md",
  fullWidth = false,
  isWide = false,
  guardDoubleClick = false,
  type = "button",
  disabled,
  className,
  children,
  onClick,
  onKeyDown,
  ...rest
}: ButtonProps) {
  const isBlocked = Boolean(disabled) || isLoading || isSoftDisabled;
  const isWorkSize = size === "action" || size === "form";
  // 같은 더블 클릭(또는 세 번 클릭)의 두 번째 이후 입력은 운영체제 더블 클릭 간격(보통 500ms)과
  // 상관없이 받지 않는다(event.detail > 1). 키보드 입력처럼 detail이 0인 입력을 위해 첫 클릭부터
  // 잠금 시간이 지나야 다시 받는 시간 잠금도 함께 둔다. 처리가 빨리 끝나도 두 잠금은 일찍 풀리지 않는다.
  const lockedUntil = useRef(0);
  return (
    <button
      {...rest}
      type={type}
      disabled={disabled}
      aria-disabled={isBlocked || undefined}
      aria-busy={isLoading || undefined}
      onKeyDown={(event) => {
        // Enter를 누른 채 두면 브라우저가 반복 keydown마다 클릭을 만든다. 한 번만 처리할 버튼은 반복을 받지 않는다.
        if (guardDoubleClick && event.repeat && (event.key === "Enter" || event.key === " ")) {
          event.preventDefault();
          return;
        }
        onKeyDown?.(event);
      }}
      onClick={(event) => {
        if (isBlocked) {
          event.preventDefault();
          return;
        }
        const now = Date.now();
        if (guardDoubleClick && onClick) {
          if (event.detail > 1 || now < lockedUntil.current) {
            event.preventDefault();
            return;
          }
          lockedUntil.current = now + DOUBLE_CLICK_GUARD_MS;
        }
        onClick?.(event);
      }}
      className={cn(
        buttonBaseClass,
        buttonSizeClass[size],
        fullWidth && "w-full",
        isWide && !fullWidth && "w-[230px]",
        !disabled && variantClass[variant],
        !disabled && (isWorkSize ? "font-semibold" : variantWeight[variant]),
        isLoading && "cursor-progress opacity-80",
        isSoftDisabled && "cursor-not-allowed opacity-60",
        disabled &&
          (isWorkSize
            ? "cursor-not-allowed bg-status-neutral-bg font-semibold text-ink-3"
            : "cursor-not-allowed border border-ink-3 bg-white font-semibold text-ink-3"),
        className,
      )}
    >
      {isLoading ? <Spinner /> : null}
      {children}
    </button>
  );
}

function Spinner() {
  return (
    <span
      aria-hidden="true"
      className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent"
    />
  );
}
