"use client";

import Link from "next/link";
import { useId, useState } from "react";
import type { ReactNode } from "react";
import { AuthFrame, FormAlert } from "@/shared/components/feedback/form-frame";
import { Badge } from "@/shared/components/ui/badge";
import type { BadgeTone } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Modal } from "@/shared/components/ui/modal";
import { Checkbox } from "@/shared/components/ui/select-field";
import { cn } from "@/shared/lib/cn";
import { breakSentencesIn } from "@/shared/lib/sentences";

export function FlowFrame({
  title,
  description,
  width,
  as,
  children,
}: {
  title: string;
  description?: string;
  width?: "sm" | "md";
  as?: "div" | "main";
  children: ReactNode;
}) {
  return (
    <AuthFrame title={title} description={description} width={width} as={as} variant="form">
      {children}
    </AuthFrame>
  );
}

export function StatusBadge({ tone, label }: { tone: BadgeTone; label: string }) {
  return <Badge tone={tone}>{label}</Badge>;
}

/** 라벨과 값은 같은 글자 기준선에 맞춘다. 값이 배지를 품어도 첫 글자 줄이 라벨과 나란하다. */
export function DetailList({
  items,
  layout = "inline",
}: {
  items: Array<{ label: string; value: ReactNode; wide?: boolean; emphasis?: boolean }>;
  layout?: "inline" | "stacked" | "four";
}) {
  const stacked = layout !== "inline";
  return (
    <dl
      className={cn(
        "grid min-w-0 gap-x-6",
        stacked
          ? "grid-cols-1 gap-y-5 sm:grid-cols-2"
          : "items-baseline gap-y-4 sm:grid-cols-[160px_1fr]",
        layout === "four" && "grid-cols-2 lg:grid-cols-4",
      )}
    >
      {items.map((item) => {
        const empty =
          item.value === null ||
          item.value === undefined ||
          item.value === "" ||
          item.value === "-" ||
          item.value === "미입력" ||
          item.value === "미확인";
        return (
          <div
            key={item.label}
            className={cn(
              stacked ? "flex min-w-0 flex-col gap-1" : "contents",
              stacked && item.wide && "col-span-full",
            )}
          >
            <dt className={cn("text-caption text-ink-2", !stacked && "font-semibold")}>
              {item.label}
            </dt>
            <dd
              className={cn(
                "text-body",
                stacked && empty ? "text-ink-2" : "text-ink",
                stacked && !empty && (item.emphasis ? "font-bold" : "font-medium"),
              )}
            >
              {stacked && empty && item.value !== "미확인" ? "미입력" : item.value}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

export function ButtonRow({
  children,
  align = "center",
}: {
  children: ReactNode;
  align?: "center" | "start";
}) {
  return (
    <div
      className={cn(
        "flex flex-wrap gap-4",
        align === "center" ? "justify-center" : "justify-start",
      )}
    >
      {children}
    </div>
  );
}

export function TextLink({
  href,
  children,
  className,
}: {
  href: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Link
      href={href}
      className={cn("text-caption font-semibold text-primary hover:underline", className)}
    >
      {children}
    </Link>
  );
}

export function MutedNote({ children }: { children: ReactNode }) {
  return (
    <p className="whitespace-pre-line text-caption text-ink-2">{breakSentencesIn(children)}</p>
  );
}

export function Checklist({
  id,
  label,
  checked,
  onChange,
  error,
  requirement,
}: {
  id: string;
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  error?: string;
  requirement?: "required" | "optional";
}) {
  return (
    <div className="flex flex-col gap-1">
      <Checkbox
        id={id}
        label={label}
        checked={checked}
        onCheckedChange={onChange}
        isInvalid={Boolean(error)}
        requirement={requirement}
      />
      {error ? (
        <p role="alert" className="text-caption text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export type ReasonDialogProps = {
  isOpen: boolean;
  title: string;
  description?: string;
  label?: string;
  confirmLabel: string;
  isPending: boolean;
  error?: string;
  validate: (value: string) => string | undefined;
  onConfirm: (reason: string) => void;
  onClose: () => void;
};

export function ReasonDialog(props: ReasonDialogProps) {
  return props.isOpen ? <ReasonDialogBody {...props} /> : null;
}

function ReasonDialogBody({
  isOpen,
  title,
  description,
  label = "사유",
  confirmLabel,
  isPending,
  error,
  validate,
  onConfirm,
  onClose,
}: ReasonDialogProps) {
  const [reason, setReason] = useState("");
  const [localError, setLocalError] = useState<string>();
  const fieldId = useId();

  function submit() {
    const problem = validate(reason);
    setLocalError(problem);
    if (!problem) onConfirm(reason.trim());
  }

  return (
    <Modal
      isOpen={isOpen}
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button variant="cancel" onClick={onClose} disabled={isPending}>
            취소
          </Button>
          <Button isLoading={isPending} onClick={submit}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {description ? <p className="text-body text-ink-2">{description}</p> : null}
        <label htmlFor={fieldId} className="text-caption font-semibold text-ink">
          {label}
        </label>
        <textarea
          id={fieldId}
          value={reason}
          onChange={(event) => {
            setReason(event.target.value);
            setLocalError(undefined);
          }}
          rows={4}
          aria-invalid={localError ? true : undefined}
          className="rounded-control border border-line bg-surface p-4 text-body text-ink focus:border-primary focus:bg-white"
        />
        {localError ? (
          <p role="alert" className="text-caption text-danger">
            {localError}
          </p>
        ) : null}
        {error ? <FormAlert>{error}</FormAlert> : null}
      </div>
    </Modal>
  );
}
