"use client";

import { useRef } from "react";
import type { ReactNode } from "react";
import { useMoreBelow, useWindowMoreBelow } from "@/shared/hooks/use-more-below";
import { cn } from "@/shared/lib/cn";

type HintTone = "white" | "surface";

const GRADIENT: Record<HintTone, string> = {
  white: "bg-gradient-to-t from-white via-white/85 to-transparent",
  surface: "bg-gradient-to-t from-surface via-surface/85 to-transparent",
};

/** 글자 없는 화살표. 문서 표시는 본문 바깥 여백(좁은 화면 20px, 그 밖 32px)보다 작게 두어 글을 가리지 않는다. */
function HintArrow({ isFixed }: { isFixed: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex items-center justify-center text-ink-2",
        isFixed
          ? "mb-2 size-5 rounded-full border border-line bg-white shadow-popup sm:mr-0.5 sm:size-7"
          : "h-4",
      )}
    >
      <svg
        viewBox="0 0 16 16"
        width="12"
        height="12"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="motion-safe:animate-bounce"
      >
        <path d="M3 6l5 5 5-5" />
      </svg>
    </span>
  );
}

/** 장식용 표시다. 스크린리더에는 숨기고 마우스·터치를 가로채지 않는다. */
export function MoreBelowHint({
  isVisible,
  tone = "white",
  placement,
  className,
}: {
  isVisible: boolean;
  tone?: HintTone;
  placement: "fixed" | "absolute";
  className?: string;
}) {
  return (
    <div
      aria-hidden="true"
      data-testid="more-below-hint"
      data-scroll-hint={placement}
      data-visible={isVisible}
      className={cn(
        // 인쇄할 때는 스크롤 영역을 모두 펼쳐 찍으므로 안내를 감춘다.
        "pointer-events-none inset-x-0 flex items-end transition-opacity duration-150 print:hidden",
        placement === "fixed"
          ? "fixed bottom-[var(--bottom-bar)] z-30 justify-end"
          : "absolute bottom-0 z-10 h-6 justify-center",
        placement === "absolute" && GRADIENT[tone],
        isVisible ? "opacity-100" : "opacity-0",
        className,
      )}
    >
      <HintArrow isFixed={placement === "fixed"} />
    </div>
  );
}

/** 문서 아래쪽에 내용이 더 있을 때만 화면 아래에 안내를 띄우고, 맨 아래에 닿으면 감춘다. */
export function WindowScrollHint({ className }: { className?: string }) {
  const hasMore = useWindowMoreBelow();
  return <MoreBelowHint isVisible={hasMore} placement="fixed" className={className} />;
}

export type ScrollAreaProps = {
  /** 키보드로 스크롤할 수 있도록 알리는 이름. */
  label: string;
  children: ReactNode;
  className?: string;
  tone?: HintTone;
};

/**
 * 높이가 제한된 안쪽 스크롤 영역. 항상 보이는 얇은 스크롤바, 항목 단위 스크롤 맞춤,
 * 아래에 내용이 더 있을 때의 안내를 함께 준다. 높이 제한은 className으로 정한다.
 */
export function ScrollArea({ label, children, className, tone = "white" }: ScrollAreaProps) {
  const ref = useRef<HTMLDivElement>(null);
  const hasMore = useMoreBelow(ref);
  return (
    <div className="relative">
      <div
        ref={ref}
        role="group"
        aria-label={label}
        tabIndex={0}
        className={cn("scroll-area overflow-y-auto overscroll-contain", className)}
      >
        {children}
      </div>
      <MoreBelowHint isVisible={hasMore} tone={tone} placement="absolute" />
    </div>
  );
}
