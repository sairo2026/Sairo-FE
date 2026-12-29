"use client";

import { useState } from "react";
import { TextAreaField } from "@/shared/components/ui/textarea-field";
import { TextField } from "@/shared/components/ui/text-field";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { OpsDetailList } from "../components/common/ops-detail-list";
import { ActionDialog } from "../content-common/action-dialog";
import {
  HOLD_DAYS_MAX,
  HOLD_REASON_MAX_LENGTH,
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

export function HoldDialog({
  item,
  onConfirm,
  onClose,
}: {
  item: FileRetentionItem;
  /** false면 재인증을 취소한 것이므로 입력을 남긴 채 창을 유지한다. */
  onConfirm: (input: { reason: string; days: number }) => Promise<boolean>;
  onClose: () => void;
}) {
  const [openedAt] = useState(() => new Date().getTime());
  const [daysText, setDaysText] = useState("30");
  const [reason, setReason] = useState("");
  const days = parseHoldDays(daysText);
  const held = isHeld(item, openedAt);
  return (
    <ActionDialog
      isOpen
      size="wide"
      title={held ? "보류 기간 변경" : "삭제 보류"}
      confirmLabel={held ? "보류 기간 변경" : "보류"}
      isReady={days !== null && reason.trim().length > 0}
      describeError={describeRetentionError}
      onConfirm={() => onConfirm({ reason: reason.trim(), days: days ?? 0 })}
      onClose={onClose}
    >
      <TargetFacts item={item} />
      <p>
        {held && item.holdUntil
          ? `지금은 ${formatSeoulDateTime(item.holdUntil)}까지 보류 중입니다. 저장하면 오늘부터 센 새 기간과 새 사유로 바뀝니다.`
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
        value={reason}
        onValueChange={setReason}
        maxLength={HOLD_REASON_MAX_LENGTH}
        rows={4}
        hint="분쟁, 정산처럼 보존이 필요한 이유를 적어 주세요. 이름, 연락처 같은 개인정보는 적지 마세요."
      />
    </ActionDialog>
  );
}

export function ReleaseDialog({
  item,
  deleteEnabled,
  onConfirm,
  onClose,
}: {
  item: FileRetentionItem;
  deleteEnabled: boolean | undefined;
  onConfirm: () => Promise<boolean>;
  onClose: () => void;
}) {
  const [openedAt] = useState(() => new Date().getTime());
  const deletesSoon = isOverdue(item, openedAt) && deleteEnabled !== false;
  return (
    <ActionDialog
      isOpen
      size="wide"
      title="보류 해제"
      confirmLabel="보류 해제"
      describeError={describeRetentionError}
      onConfirm={onConfirm}
      onClose={onClose}
    >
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
    </ActionDialog>
  );
}
