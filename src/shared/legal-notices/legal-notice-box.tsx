"use client";

import { useId } from "react";
import { Button } from "@/shared/components/ui/button";
import { Checkbox } from "@/shared/components/ui/select-field";
import { cn } from "@/shared/lib/cn";
import { LEGAL_NOTICE_MODE } from "./mode";
import type { LegalNoticeMode } from "./mode";
import type { LegalNotice } from "./notices";
import type { LegalNoticeGateState } from "./use-legal-notice-gate";

/**
 * 법적 고지 한 건을 제목·본문과 확인 체크박스로 보여 주는 공용 상자.
 *
 * - 문구는 호출한 화면이 준 값을 줄바꿈 처리 없이 그대로 그린다(서버 카탈로그를 받으면 그 문구, 받기 전에는
 *   DOCS 확정본). 카탈로그를 받지 못했거나 문구가 맞지 않으면 체크박스를 비활성으로 두고 안내와 다시 시도를 보인다.
 * - 체크박스는 늘 해제된 상태로 시작한다(확인 상태는 호출한 화면이 들고 있고, 이 상자는 사전 체크를 하지 않는다).
 * - CONFIRM_REQUIRED에서만 체크박스를 그린다. SHOW_ONLY는 안내만 보여 주며 법적 확인 기록이 아니다.
 * - 제목과 본문은 role="group"의 이름·설명으로 이어져 보조기기에서 체크박스와 함께 읽힌다.
 */
export function LegalNoticeBox({
  notice,
  mode,
  confirmed,
  onConfirmedChange,
  state = "ready",
  failureCopy = null,
  staleNotice = false,
  onRetry,
  className,
}: {
  notice: LegalNotice;
  mode: LegalNoticeMode;
  confirmed: boolean;
  onConfirmedChange: (next: boolean) => void;
  state?: LegalNoticeGateState;
  failureCopy?: string | null;
  /** 서버가 문구가 바뀌었다고 답해 다시 받은 직후. 최신 문구를 다시 읽고 확인하게 한다. */
  staleNotice?: boolean;
  onRetry?: () => void;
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
          disabled={state !== "ready"}
          className="font-medium"
        />
      ) : null}
      {state === "loading" && needsConfirmation ? (
        <p role="status" className="text-caption text-ink-2">
          안내 문구를 확인하는 중입니다.
        </p>
      ) : null}
      {failureCopy ? (
        <div className="flex flex-col items-start gap-2">
          <p role="alert" className="text-caption text-danger">
            {failureCopy}
          </p>
          {onRetry ? (
            <Button type="button" variant="outlined" size="sm" onClick={onRetry}>
              다시 시도
            </Button>
          ) : null}
        </div>
      ) : null}
      {staleNotice ? (
        <p role="status" className="text-caption text-ink-2">
          안내 문구가 바뀌어 다시 불러왔습니다. 최신 내용을 읽고 다시 확인해 주세요.
        </p>
      ) : null}
    </div>
  );
}
