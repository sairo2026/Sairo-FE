"use client";

import { useRef, useState } from "react";
import { cn } from "@/shared/lib/cn";
import { normalizeDialNumber } from "@/shared/lib/phone";
import { useOptionalOfficeAccess } from "@/shared/session/office-access-context";

type Phone = string | null | undefined;

/** 직원이 이미 조회한 번호에만 동작을 붙인다. 가려진 번호를 보완하거나 따로 조회하지 않는다. */
export function CallLink({
  phone,
  name,
  via,
  assistantContact = false,
  className,
}: {
  phone: Phone;
  name?: string | null;
  via?: string;
  assistantContact?: boolean;
  className?: string;
}) {
  const access = useOptionalOfficeAccess();
  const dial = normalizeDialNumber(phone);
  if (
    !dial ||
    (access &&
      (access.context.officeId === null ||
        access.context.officeId === undefined ||
        (assistantContact
          ? access.role !== "DEPUTY"
          : access.role !== "OWNER" && access.role !== "AGENT")))
  )
    return null;
  const target = name?.trim();
  const label = target ? `${target}님께 ${via ? `${via}로 ` : ""}전화` : "전화 걸기";
  return (
    <PhoneActions
      key={dial}
      dial={dial}
      text="전화"
      callLabel={label}
      copyLabel={[target && `${target}님`, via, "번호 복사"].filter(Boolean).join(" ")}
      className={className}
    />
  );
}

/** 비회원 방문 화면에는 해당 링크에서 반환한 사무소 공개 번호만 전달한다. */
export function OfficePhoneLink({ phone, label }: { phone: Phone; label?: string }) {
  const dial = normalizeDialNumber(phone);
  if (!dial) return <span>사무소 전화번호를 확인할 수 없습니다.</span>;
  return (
    <PhoneActions
      key={dial}
      dial={dial}
      text={label ?? phone?.trim() ?? "전화"}
      copyLabel="사무소 번호 복사"
    />
  );
}

function PhoneActions({
  dial,
  text,
  callLabel,
  copyLabel,
  className,
}: {
  dial: string;
  text: string;
  callLabel?: string;
  copyLabel: string;
  className?: string;
}) {
  const [feedback, setFeedback] = useState("");
  const [pending, setPending] = useState(false);
  const writing = useRef(false);
  async function copy() {
    if (writing.current) return;
    writing.current = true;
    setPending(true);
    setFeedback("");
    try {
      await navigator.clipboard.writeText(dial);
      setFeedback("번호를 복사했습니다.");
    } catch {
      setFeedback(
        "번호를 복사하지 못했습니다. 브라우저의 클립보드 권한을 확인하거나 전화 버튼을 이용해 주세요.",
      );
    } finally {
      writing.current = false;
      setPending(false);
    }
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-1 whitespace-normal">
      <button
        type="button"
        disabled={pending}
        aria-label={copyLabel}
        onClick={(event) => {
          event.stopPropagation();
          void copy();
        }}
        className="order-2 inline-flex h-11 min-w-11 shrink-0 items-center justify-center rounded-control border border-transparent px-2 text-caption font-semibold text-primary underline underline-offset-4 sm:order-1 sm:h-8 sm:border-primary sm:bg-primary-soft sm:no-underline"
      >
        번호 복사
      </button>
      <a
        href={`tel:${dial}`}
        aria-label={callLabel}
        onClick={(event) => {
          event.stopPropagation();
          setFeedback("전화 앱이 열리지 않으면 번호를 복사해 주세요.");
        }}
        className={cn(
          "order-1 inline-flex min-h-11 h-11 min-w-11 shrink-0 items-center justify-center rounded-control border border-primary bg-primary-soft px-4 text-caption font-semibold text-primary clickable-link",
          "sm:order-2 sm:h-8 sm:min-h-8 sm:min-w-0 sm:border-transparent sm:bg-transparent sm:px-1.5 sm:underline sm:underline-offset-4",
          className,
        )}
      >
        {text}
      </a>
      {feedback ? (
        <span role="status" className="order-3 basis-full text-caption text-ink-2">
          {feedback}
        </span>
      ) : null}
    </span>
  );
}
