"use client";

import { useId } from "react";
import { Checkbox } from "@/shared/components/ui/select-field";
import { cn } from "@/shared/lib/cn";
import { LEGAL_NOTICE_MODE } from "./mode";
import type { LegalNoticeMode } from "./mode";
import type { LegalNotice } from "./notices";

/**
 * 법적 고지 한 건을 제목·본문과 확인 체크박스로 보여 주는 공용 상자.
 *
 * - 문구는 notices.ts의 값을 줄바꿈 처리 없이 그대로 그린다.
 * - 체크박스는 늘 해제된 상태로 시작한다(확인 상태는 호출한 화면이 들고 있고, 이 상자는 사전 체크를 하지 않는다).
 * - CONFIRM_REQUIRED에서만 체크박스를 그린다. SHOW_ONLY는 안내만 보여 주며 법적 확인 기록이 아니다.
 * - 제목과 본문은 role="group"의 이름·설명으로 이어져 보조기기에서 체크박스와 함께 읽힌다.
 */
export function LegalNoticeBox({
  notice,
  mode,
  confirmed,
  onConfirmedChange,
  className,
}: {
  notice: LegalNotice;
  mode: LegalNoticeMode;
  confirmed: boolean;
  onConfirmedChange: (next: boolean) => void;
  className?: string;
}) {
  const titleId = useId();
  const bodyId = useId();
  const needsConfirmation = mode === LEGAL_NOTICE_MODE.CONFIRM_REQUIRED && notice.checkLabel;
  return (
    <div
      role="group"
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      data-legal-notice-path={notice.path}
      data-legal-notice-version={notice.version}
      className={cn(
        "flex min-w-0 flex-col gap-3 rounded-control border border-line bg-surface px-4 py-4",
        className,
      )}
    >
      <p id={titleId} className="text-body font-semibold text-ink">
        {notice.title}
      </p>
      <p id={bodyId} className="text-body text-ink-2">
        {notice.body}
      </p>
      {needsConfirmation ? (
        <Checkbox
          variant="form"
          checked={confirmed}
          onCheckedChange={onConfirmedChange}
          aria-describedby={bodyId}
          label={notice.checkLabel}
          className="font-medium"
        />
      ) : null}
    </div>
  );
}
