"use client";

import { useState } from "react";
import { TextAreaField } from "@/shared/components/ui/textarea-field";
import { TextField } from "@/shared/components/ui/text-field";
import { fieldErrorMap } from "@/shared/lib/api-messages";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { OpsDetailList } from "../components/common/ops-detail-list";
import { ActionDialog } from "../content-common/action-dialog";
import {
  HOLD_DAYS_MAX,
  REASON_MAX_LENGTH,
  describeRetentionError,
  dueLabel,
  isHeld,
  isOverdue,
  parseHoldDays,
  retentionTargetLabel,
} from "./file-retention-model";
import type { FileRetentionItem } from "./file-retention-model";

const DAY_MS = 86_400_000;

function TargetFacts({ item }: { item: FileRetentionItem }) {
  return (
    <OpsDetailList
      items={[
        { label: "자료", value: `${retentionTargetLabel(item.targetType)} ${item.targetId}` },
        { label: "삭제 기한", value: dueLabel(item) },
      ]}
    />
  );
}

const REASON_PRIVACY_HINT = "이름, 연락처, 파일 이름은 적지 마세요.";

/** 서버가 사유 항목을 지적하면 입력란에 보이고 창을 유지한다. 그 밖의 오류는 창의 공통 안내로 넘긴다. */
function useReason() {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string>();
  return {
    value,
    error,
    text: value.trim(),
    change: (next: string) => {
      setValue(next);
      setError(undefined);
    },
    async submit(send: () => Promise<boolean>): Promise<boolean> {
      setError(undefined);
      try {
        return await send();
      } catch (caught) {
        const message = fieldErrorMap(caught).reason;
        if (!message) throw caught;
        setError(message);
        return false;
      }
    },
  };
}

function ChangedNotice() {
  return (
    <p role="alert" className="font-semibold text-danger">
      창을 연 뒤 이 자료의 보류나 기한이 바뀌어 아직 처리하지 않았습니다. 최신 내용을 확인하고 다시
      눌러 주세요.
    </p>
  );
}

export function HoldDialog({
  item,
  isChanged,
  onConfirm,
  onClose,
}: {
  item: FileRetentionItem;
  /** 보내기 직전에 최신 내용으로 바꿔 다시 확인받는 중이면 참이다. */
  isChanged: boolean;
  /** false면 보내지 않은 것이므로 입력을 남긴 채 창을 유지한다. */
  onConfirm: (input: { reason: string; days: number }) => Promise<boolean>;
  onClose: () => void;
}) {
  const [openedAt] = useState(() => new Date().getTime());
  const [daysText, setDaysText] = useState("30");
  const reason = useReason();
  const days = parseHoldDays(daysText);
  const held = isHeld(item, openedAt);
  return (
    <ActionDialog
      isOpen
      size="wide"
      title={held ? "보류 기간 변경" : "삭제 보류"}
      confirmLabel={held ? "보류 기간 변경" : "보류"}
      isReady={days !== null && reason.text.length > 0}
      describeError={describeRetentionError}
      onConfirm={() => reason.submit(() => onConfirm({ reason: reason.text, days: days ?? 0 }))}
      onClose={onClose}
    >
      {isChanged ? <ChangedNotice /> : null}
      <TargetFacts item={item} />
      <p>
        {held && item.holdUntil
          ? `지금은 ${formatSeoulDateTime(item.holdUntil)}까지 보류 중입니다(사유: ${item.holdReason ?? "없음"}). 저장하면 오늘부터 센 새 기간과 새 사유로 바뀝니다.`
          : "보류하는 동안에는 기한이 지나도 자동으로 삭제하지 않습니다."}
      </p>
      <TextField
        label="보류 기간"
        kind="number"
        inputMode="numeric"
        maxLength={2}
        unit="일"
        value={daysText}
        onValueChange={setDaysText}
        error={days === null ? `1일에서 ${HOLD_DAYS_MAX}일 사이로 입력해 주세요.` : undefined}
        hint={
          days === null
            ? undefined
            : `약 ${formatSeoulDateTime(new Date(openedAt + days * DAY_MS))}까지 보류합니다.`
        }
      />
      <TextAreaField
        label="보류 사유"
        required
        value={reason.value}
        onValueChange={reason.change}
        maxLength={REASON_MAX_LENGTH}
        rows={4}
        error={reason.error}
        hint={`분쟁, 정산처럼 보존이 필요한 이유를 적어 주세요. ${REASON_PRIVACY_HINT}`}
      />
    </ActionDialog>
  );
}

export function ReleaseDialog({
  item,
  isChanged,
  deleteEnabled,
  onConfirm,
  onClose,
}: {
  item: FileRetentionItem;
  isChanged: boolean;
  deleteEnabled: boolean | undefined;
  /** false면 보내지 않은 것이므로 입력을 남긴 채 창을 유지한다. */
  onConfirm: (reason: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const [openedAt] = useState(() => new Date().getTime());
  const reason = useReason();
  const deletesSoon = isOverdue(item, openedAt) && deleteEnabled !== false;
  return (
    <ActionDialog
      isOpen
      size="wide"
      title="보류 해제"
      confirmLabel="보류 해제"
      isReady={reason.text.length > 0}
      describeError={describeRetentionError}
      onConfirm={() => reason.submit(() => onConfirm(reason.text))}
      onClose={onClose}
    >
      {isChanged ? <ChangedNotice /> : null}
      <TargetFacts item={item} />
      <OpsDetailList
        columns={1}
        items={[
          {
            label: "보류 만료",
            value: item.holdUntil ? formatSeoulDateTime(item.holdUntil) : null,
          },
          { label: "보류 사유", value: item.holdReason },
        ]}
      />
      {deletesSoon ? (
        <p className="font-semibold text-danger">
          삭제 기한이 이미 지났습니다. 해제하면 다음 정리 때 원본이 삭제되고 되돌릴 수 없습니다.
        </p>
      ) : (
        <p>해제하면 삭제 기한에 맞춰 정리 대상이 됩니다.</p>
      )}
      <p className="text-caption">
        해제하면 이 보류 사유는 목록에서 사라집니다. 필요하면 먼저 따로 남겨 두세요.
      </p>
      <TextAreaField
        label="해제 사유"
        required
        value={reason.value}
        onValueChange={reason.change}
        maxLength={REASON_MAX_LENGTH}
        rows={4}
        error={reason.error}
        hint={`더 보존하지 않아도 되는 이유를 적어 주세요. ${REASON_PRIVACY_HINT}`}
      />
    </ActionDialog>
  );
}
