"use client";

import { useState } from "react";
import { ApiError } from "@/shared/api/client";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { Modal } from "@/shared/components/ui/modal";
import { Checkbox, SelectField } from "@/shared/components/ui/select-field";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { OpsDetailList } from "../components/common/ops-detail-list";
import { describeOpsError } from "../model/ops-errors";
import { useRecordRequesterNotice, useRequesterNotices } from "./privacy-api";
import {
  REQUESTER_NOTICE_ACTION_LABELS as ACTION_LABELS,
  REQUESTER_NOTICE_CHANNEL_LABELS as CHANNEL_LABELS,
  REQUESTER_NOTICE_OUTCOME_LABELS as OUTCOME_LABELS,
  REQUESTER_NOTICE_REASON_LABELS as REASON_LABELS,
} from "./privacy-model";
import type { RequesterNotice } from "./privacy-model";

const CHANNEL_OPTIONS = [
  { value: "", label: "연락 방법을 선택해 주세요", isDisabled: true },
  { value: "EMAIL", label: CHANNEL_LABELS.EMAIL },
  { value: "PHONE", label: CHANNEL_LABELS.PHONE },
];

const OUTCOME_OPTIONS = [
  { value: "", label: "안내 내용을 선택해 주세요", isDisabled: true },
  ...Object.entries(OUTCOME_LABELS).map(([value, label]) => ({ value, label })),
];
const REASON_OPTIONS = [
  { value: "", label: "사유를 선택해 주세요", isDisabled: true },
  ...Object.entries(REASON_LABELS).map(([value, label]) => ({ value, label })),
];
type Outcome = NonNullable<RequesterNotice["noticeOutcome"]>;
type Reason = NonNullable<RequesterNotice["delayReason"]>;

function RecordNoticeDialog({
  requestId,
  notice,
  onClose,
}: {
  requestId: number;
  notice: RequesterNotice;
  onClose: () => void;
}) {
  const record = useRecordRequesterNotice(requestId);
  const [channel, setChannel] = useState<"EMAIL" | "PHONE" | "">("");
  const [localTime, setLocalTime] = useState("");
  const [outcome, setOutcome] = useState<Outcome | "">("");
  const [reason, setReason] = useState<Reason | "">("");
  const [extendedTime, setExtendedTime] = useState("");
  const [verified, setVerified] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isResultNotice = notice.action === "RESULT_DUE_REQUESTER";
  const hasResultDetails =
    !isResultNotice ||
    (notice.resultDueAt && outcome && reason && (outcome !== "EXTENSION" || extendedTime));

  async function submit() {
    if (!channel || !verified || !hasResultDetails || record.isPending) return;
    const notifiedMs = Date.parse(`${localTime}+09:00`);
    if (!Number.isFinite(notifiedMs)) {
      setError("실제로 안내한 날짜와 시각을 입력해 주세요.");
      return;
    }
    if (notifiedMs < Date.parse(notice.scheduledAt) || notifiedMs > Date.now()) {
      setError("안내 시각은 예정 시각 이후부터 현재 시각까지 입력할 수 있습니다.");
      return;
    }
    let extendedDueAt: string | undefined;
    if (isResultNotice && outcome === "EXTENSION") {
      const end = Date.parse(`${extendedTime}+09:00`);
      if (
        !Number.isFinite(end) ||
        !notice.resultDueAt ||
        end <= Date.parse(notice.resultDueAt) ||
        end <= notifiedMs
      ) {
        setError("연장 기한은 기존 결과 제공 기한과 실제 안내 시각 이후로 입력해 주세요.");
        return;
      }
      extendedDueAt = new Date(end).toISOString();
    }
    setError(null);
    try {
      await record.mutateAsync({
        action: notice.action,
        channel,
        notifiedAt: new Date(notifiedMs).toISOString(),
        ...(isResultNotice && outcome && reason
          ? { noticeOutcome: outcome, delayReason: reason, extendedDueAt }
          : {}),
      });
      onClose();
    } catch (error) {
      setError(
        error instanceof ApiError && error.code === "INVALID_REQUEST"
          ? "승인된 연락 방법과 실제 안내 시각을 확인해 주세요."
          : describeOpsError(error, "안내 이력을 확인하지 못했습니다. 최신 기록을 확인해 주세요."),
      );
    }
  }

  return (
    <Modal
      isOpen
      title={`${ACTION_LABELS[notice.action]} 기록`}
      onClose={() => {
        if (!record.isPending) onClose();
      }}
      footer={
        <>
          <Button variant="cancel" disabled={record.isPending} onClick={onClose}>
            취소
          </Button>
          <Button
            variant="submit"
            isLoading={record.isPending}
            disabled={!channel || !localTime || !verified || !hasResultDetails}
            onClick={() => void submit()}
          >
            안내 이력 저장
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-caption text-ink-2">
          이미 완료한 안내를 기록합니다. 중요 업무 재인증이 필요할 수 있습니다.
        </p>
        {isResultNotice ? (
          <>
            {notice.resultDueAt ? (
              <p className="text-body">
                기존 결과 제공 기한 {formatSeoulDateTime(notice.resultDueAt)}
              </p>
            ) : (
              <FormAlert>
                서버에서 결과 제공 기한을 확인할 수 없습니다. 요청을 다시 확인해 주세요.
              </FormAlert>
            )}
            <SelectField
              label="안내 내용"
              options={OUTCOME_OPTIONS}
              value={outcome}
              disabled={record.isPending}
              onValueChange={(value) => {
                setOutcome(value === "PROGRESS" || value === "EXTENSION" ? value : "");
                setVerified(false);
              }}
            />
            <SelectField
              label="처리 지연·연장 사유"
              options={REASON_OPTIONS}
              value={reason}
              disabled={record.isPending}
              onValueChange={(value) => {
                setReason(Object.hasOwn(REASON_LABELS, value) ? (value as Reason) : "");
                setVerified(false);
              }}
            />
            {outcome === "EXTENSION" ? (
              <label className="flex flex-col gap-1 text-body">
                안내한 연장 기한 (한국시간)
                <input
                  type="datetime-local"
                  step={1}
                  value={extendedTime}
                  disabled={record.isPending}
                  className="h-12 min-w-0 rounded-control border border-control bg-white px-4 text-body"
                  onChange={(event) => {
                    setExtendedTime(event.target.value);
                    setVerified(false);
                  }}
                />
              </label>
            ) : null}
          </>
        ) : null}
        <SelectField
          label="실제 안내 방법"
          options={CHANNEL_OPTIONS}
          value={channel}
          disabled={record.isPending}
          onValueChange={(value) => {
            if (value === "EMAIL" || value === "PHONE") setChannel(value);
            setVerified(false);
          }}
        />
        <label className="flex flex-col gap-1 text-body">
          실제 안내 시각 (한국시간)
          <input
            className="h-12 min-w-0 rounded-control border border-control bg-white px-4 text-body"
            type="datetime-local"
            step={1}
            value={localTime}
            disabled={record.isPending}
            onChange={(event) => {
              setLocalTime(event.target.value);
              setVerified(false);
            }}
          />
        </label>
        <Checkbox
          label="요청자의 본인·권한·연락처를 확인하고 승인된 방법으로 안내를 완료했습니다."
          checked={verified}
          onCheckedChange={setVerified}
          disabled={record.isPending}
        />
        {error ? <FormAlert>{error}</FormAlert> : null}
      </div>
    </Modal>
  );
}

export function RequesterNotices({
  requestId,
  canRecord,
}: {
  requestId: number;
  canRecord: boolean;
}) {
  const query = useRequesterNotices(requestId);
  const [selected, select] = useState<RequesterNotice["action"] | null>(null);
  if (query.error instanceof ApiError) {
    if (query.error.code === "FEATURE_NOT_OPEN" || query.error.status === 404) return null;
  }
  if (query.isError) {
    return (
      <Card title="요청자 후속 안내">
        <div className="flex flex-col items-start gap-3">
          <FormAlert>요청자 안내 이력을 불러오지 못했습니다.</FormAlert>
          <Button variant="outlined" onClick={() => void query.refetch()}>
            다시 시도
          </Button>
        </div>
      </Card>
    );
  }
  if (!query.data?.length) return null;
  const selection = canRecord
    ? query.data.find((notice) => notice.action === selected && !notice.recordedAt)
    : undefined;
  return (
    <Card title="요청자 후속 안내">
      <ul className="flex flex-col gap-4">
        {query.data.map((notice) => (
          <li
            key={notice.action}
            className="flex flex-col items-start gap-3 border-b border-line pb-4"
          >
            <h3 className="text-body font-semibold text-ink">{ACTION_LABELS[notice.action]}</h3>
            <OpsDetailList
              items={[
                { label: "예정 시각", value: formatSeoulDateTime(notice.scheduledAt) },
                {
                  label: "결과 제공 기한",
                  value: notice.resultDueAt ? formatSeoulDateTime(notice.resultDueAt) : null,
                },
                {
                  label: "기록 상태",
                  value: notice.recordedAt ? "안내 기록 완료" : "안내 기록 대기",
                },
                {
                  label: "안내 방법",
                  value: notice.channel ? CHANNEL_LABELS[notice.channel] : null,
                },
                {
                  label: "안내 시각",
                  value: notice.notifiedAt ? formatSeoulDateTime(notice.notifiedAt) : null,
                },
                {
                  label: "기록 시각",
                  value: notice.recordedAt ? formatSeoulDateTime(notice.recordedAt) : null,
                },
                {
                  label: "안내 내용",
                  value: notice.noticeOutcome ? OUTCOME_LABELS[notice.noticeOutcome] : null,
                },
                {
                  label: "처리 지연·연장 사유",
                  value: notice.delayReason ? REASON_LABELS[notice.delayReason] : null,
                },
                {
                  label: "안내한 연장 기한",
                  value: notice.extendedDueAt ? formatSeoulDateTime(notice.extendedDueAt) : null,
                },
              ]}
            />
            {canRecord && !notice.recordedAt ? (
              <Button variant="outlined" onClick={() => select(notice.action)}>
                {ACTION_LABELS[notice.action]} 기록
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {selection ? (
        <RecordNoticeDialog
          key={selection.action}
          requestId={requestId}
          notice={selection}
          onClose={() => select(null)}
        />
      ) : null}
    </Card>
  );
}
