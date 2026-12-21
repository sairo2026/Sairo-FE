"use client";

import { useCallback, useEffect, useId, useRef } from "react";
import type { ReactNode } from "react";
import { useFocusTrapDialog } from "@/shared/hooks/use-focus-trap-dialog";
import { useMoreBelow } from "@/shared/hooks/use-more-below";
import { cn } from "@/shared/lib/cn";
import { Button, type ButtonProps } from "./button";
import { MoreBelowHint } from "./scroll-more-hint";

export type ModalProps = {
  isOpen: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  size?: "default" | "wide" | "terms" | "notice" | "form";
  compactTitleGap?: boolean;
  compactFooter?: boolean;
};

/** 포커스를 가두고 ESC로 닫으며 닫을 때 열기 전 요소로 포커스를 돌려주는 대화상자. */
export function Modal({
  isOpen,
  title,
  onClose,
  children,
  footer,
  size = "default",
  compactTitleGap = false,
  compactFooter = false,
}: ModalProps) {
  const titleId = useId();
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);
  const handleEscape = useCallback(() => closeRef.current(), []);
  const dialogRef = useFocusTrapDialog(isOpen, handleEscape);

  if (!isOpen) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/60 px-4">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={cn(
          "w-full rounded-card bg-white px-6 py-8 shadow-modal outline-none sm:px-10 sm:py-12",
          size === "wide" && "flex max-h-[85vh] max-w-3xl flex-col",
          size === "terms" && "flex max-h-[90vh] max-w-[640px] flex-col",
          size === "default" && "max-w-[640px]",
          size === "notice" && "max-w-[587px]",
          size === "form" && "flex max-h-[90vh] max-w-[587px] flex-col",
        )}
      >
        <h2 id={titleId} className="whitespace-pre-line text-h1 font-bold text-ink">
          {title}
        </h2>
        {size === "wide" || size === "form" || size === "terms" ? (
          <ScrollingBody size={size} compactTitleGap={compactTitleGap}>
            {children}
          </ScrollingBody>
        ) : (
          <div
            className={compactTitleGap ? "mt-4 text-body text-ink-2" : "mt-8 text-body text-ink-2"}
          >
            {children}
          </div>
        )}
        {footer ? (
          <div
            className={cn("mt-8 flex flex-wrap justify-center", compactFooter ? "gap-2" : "gap-4")}
          >
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** 높이가 제한된 대화상자 본문. 아래에 내용이 더 있으면 공통 스크롤 안내를 띄운다. */
function ScrollingBody({
  size,
  compactTitleGap,
  children,
}: {
  size: "wide" | "form" | "terms";
  compactTitleGap: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const hasMore = useMoreBelow(ref);
  return (
    <div className={cn("relative flex min-h-0 flex-1 flex-col", compactTitleGap ? "mt-4" : "mt-8")}>
      <div
        ref={ref}
        className={cn(
          "min-h-0 flex-1 overflow-y-auto text-body text-ink-2",
          size === "terms"
            ? "scroll-area-slim h-[400px] rounded-xl border border-line bg-surface py-6 pl-6 pr-8"
            : "scroll-area",
        )}
      >
        {children}
      </div>
      <MoreBelowHint
        isVisible={hasMore}
        tone={size === "terms" ? "surface" : "white"}
        placement="absolute"
        className={size === "terms" ? "rounded-b-xl" : undefined}
      />
    </div>
  );
}

export type ConfirmDialogProps = {
  isOpen: boolean;
  title: string;
  message: ReactNode;
  size?: ModalProps["size"];
  buttonSize?: ButtonProps["size"];
  confirmLabel?: string;
  cancelLabel?: string;
  isPending?: boolean;
  /** 확인 버튼의 아주 빠른 이중 클릭도 한 번으로 친다. 되돌리기 어려운 실행에 쓴다. */
  guardConfirm?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
};

export function ConfirmDialog({
  isOpen,
  title,
  message,
  size,
  buttonSize,
  confirmLabel = "확인",
  cancelLabel = "취소",
  isPending = false,
  guardConfirm = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  return (
    <Modal
      isOpen={isOpen}
      title={title}
      size={size}
      onClose={onCancel}
      compactTitleGap={buttonSize === "form"}
      compactFooter={buttonSize === "form"}
      footer={
        <>
          <Button
            variant={buttonSize === "form" ? "neutral" : "cancel"}
            size={buttonSize}
            onClick={onCancel}
          >
            {cancelLabel}
          </Button>
          <Button
            variant="submit"
            size={buttonSize}
            isLoading={isPending}
            guardDoubleClick={guardConfirm}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      {message}
    </Modal>
  );
}
