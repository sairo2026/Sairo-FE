"use client";

import { useState } from "react";

import { isSupportReference } from "@/shared/lib/error-reference";

type CopyState = "idle" | "copied" | "failed";

/** 문의할 때 알려 주는 오류 참조번호와 복사 버튼. 형식이 맞지 않으면 아무것도 보이지 않는다. */
export function ErrorReference({ traceId }: { traceId: string | undefined }) {
  const [copy, setCopy] = useState<CopyState>("idle");
  if (!isSupportReference(traceId)) return null;

  async function copyReference() {
    try {
      await navigator.clipboard.writeText(traceId as string);
      setCopy("copied");
    } catch {
      setCopy("failed");
    }
  }

  return (
    <p className="flex flex-wrap items-center justify-center gap-2 text-caption text-muted">
      <span>오류 참조번호: {traceId}</span>
      <button
        type="button"
        onClick={() => void copyReference()}
        className="rounded-control border border-line px-2 py-0.5 text-caption text-ink-2 clickable-control"
      >
        복사
      </button>
      <span role="status" aria-live="polite" className="w-full text-center">
        {copy === "copied" ? "복사했습니다." : null}
        {copy === "failed" ? "복사하지 못했습니다. 번호를 직접 선택해 복사해 주세요." : null}
      </span>
    </p>
  );
}
