import type { ReactNode } from "react";
import { BrandLogo } from "@/shared/components/ui/brand-logo";
import { Card } from "@/shared/components/ui/card";
import { cn } from "@/shared/lib/cn";
import { breakSentencesIn } from "@/shared/lib/sentences";

const AUTH_CONTENT_GAPS = {
  compact: "mt-6",
  passwordRecovery: "mt-14",
  passwordResetComplete: "mt-8",
};

export function AuthFrame({
  title,
  description,
  children,
  width = "md",
  variant = "default",
  contentGap = "default",
  tagline,
  descriptionSize = "body",
  as: Root = "main",
}: {
  title: string;
  description?: string;
  /** caption은 가입 단계 안내처럼 제목보다 한 단계 작게 두는 설명(모바일 12, PC 14)이다. */
  descriptionSize?: "body" | "caption";
  children: ReactNode;
  width?: "sm" | "md";
  /** form은 로고 없이 제목만 둔 가입·비밀번호 카드, login은 로고와 제목·소개를 둔 이메일 로그인 카드다. */
  variant?: "default" | "form" | "login";
  contentGap?: "default" | keyof typeof AUTH_CONTENT_GAPS;
  tagline?: string;
  /** 기본은 화면의 주 영역(main)이다. 이미 main이 있는 작업 틀 안에서 쓸 때만 div로 바꾼다. */
  as?: "div" | "main";
}) {
  if (variant === "login") {
    return (
      <main className="flex flex-1 items-center justify-center bg-surface px-4 py-12 sm:py-16">
        <Card tone="elevated" shadow="login" className="w-full max-w-[624px]">
          <div className="flex flex-col items-center gap-4 text-center">
            <BrandLogo className="w-[220px]" />
            <h1 className="pt-2 text-h1 font-bold text-ink">{title}</h1>
            {tagline ? <p className="text-xs text-ink-2 sm:text-caption">{tagline}</p> : null}
          </div>
          <div className="mt-8 sm:mt-12">{children}</div>
        </Card>
      </main>
    );
  }
  const isForm = variant === "form";
  return (
    <Root className="flex flex-1 items-center justify-center bg-surface px-4 py-12 sm:py-16">
      <Card
        tone="elevated"
        shadow={isForm ? "modal" : "auth"}
        className={width === "sm" ? "w-full max-w-md" : "w-full max-w-[676px]"}
      >
        {isForm ? null : <BrandLogo className="mb-6 w-28" />}
        <h1 className="whitespace-pre-line text-h1 font-bold text-ink">{title}</h1>
        {description ? (
          <p
            className={cn(
              "mt-4 text-ink-2",
              descriptionSize === "caption" ? "text-xs sm:text-caption" : "text-body",
            )}
          >
            {description}
          </p>
        ) : null}
        <div
          className={
            contentGap === "default"
              ? description
                ? "mt-12"
                : "mt-8 sm:mt-12"
              : AUTH_CONTENT_GAPS[contentGap]
          }
        >
          {children}
        </div>
      </Card>
    </Root>
  );
}

export function FormAlert({
  children,
  variant = "default",
}: {
  children: ReactNode;
  variant?: "default" | "notice";
}) {
  return (
    <p
      role="alert"
      className={cn(
        "bg-status-danger-bg px-5 py-4 text-caption text-status-danger-text",
        variant === "notice" ? "rounded-card-flat" : "rounded-control border border-status-error",
      )}
    >
      {children}
    </p>
  );
}

export function FormNotice({
  children,
  variant = "boxed",
  announce = true,
}: {
  children: ReactNode;
  /** inline은 박스 없이 파란 캡션만 둔다. 메일 발송 직후 안내에 쓴다. */
  variant?: "boxed" | "inline";
  /** false면 스스로 알리지 않는다. 이미 마운트된 상태 영역 안에서 글만 갱신할 때 쓴다(안에서 새로 생기는 role=status는 낭독되지 않을 수 있다). */
  announce?: boolean;
}) {
  return (
    <p
      role={announce ? "status" : undefined}
      className={
        variant === "inline"
          ? "whitespace-pre-line text-caption text-primary"
          : "whitespace-pre-line rounded-control bg-primary-soft px-4 py-3 text-caption text-ink-2"
      }
    >
      {breakSentencesIn(children)}
    </p>
  );
}
