"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import type {
  VisitCoordinationDetailResponse,
  VisitCoordinationRescheduleResponse,
} from "@/lib/api/contracts/visit.schema";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import { DateTimeField } from "@/shared/components/ui/date-time-field";
import { Modal } from "@/shared/components/ui/modal";
import { TextField } from "@/shared/components/ui/text-field";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import {
  cancelCoordination,
  cloneCoordination,
  recordAccessRevocation,
  rescheduleCoordination,
} from "../api/follow.api";
import { visitKeys } from "../hooks/visit-queries";
import { describeVisitError } from "../model/messages";
import { toKstIso, todayKst, validatePeriod } from "../model/time";

type Detail = VisitCoordinationDetailResponse;

const REASON_LIMIT = 500;

function useRefreshAll() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: visitKeys.all });
}

function RescheduleBlock({ detail, isReadOnly }: { detail: Detail; isReadOnly: boolean }) {
  const refresh = useRefreshAll();
  const [reason, setReason] = useState("");
  const [isOpen, setOpen] = useState(false);
  const [result, setResult] = useState<VisitCoordinationRescheduleResponse | null>(null);
  const mutation = useMutation({
    mutationFn: () =>
      rescheduleCoordination(detail.coordinationId, detail.version, reason.trim() || null),
    onSuccess: async (response) => {
      setResult(response);
      setOpen(false);
      await refresh();
    },
  });
  const nameOf = (candidateId: number) =>
    detail.candidateProperties.find((entry) => entry.candidatePropertyId === candidateId)
      ?.propertyName ?? "";
  // 재조율 전환은 확정 완료 상태에서만 받는다(백엔드 CoordinationDisruptionService).
  const canStart = detail.status === "CONFIRMED";
  return (
    <div className="flex flex-col gap-3">
      {canStart ? (
        <>
          <p className="text-caption text-ink-2">
            끝난 방문과 영향 없는 확정 방문은 그대로 두고, 바꿔야 하는 방문만 다시 구성합니다.
          </p>
          <Button
            size="action"
            variant="neutral"
            fullWidth
            disabled={isReadOnly}
            onClick={() => {
              mutation.reset();
              setOpen(true);
            }}
          >
            재조율 필요로 전환
          </Button>
          <p className="text-caption text-ink-2">누르면 재조율 사유를 입력하는 창이 열립니다.</p>
          <Modal
            isOpen={isOpen}
            title="재조율 필요로 전환"
            onClose={() => {
              if (!mutation.isPending) setOpen(false);
            }}
            footer={
              <>
                <Button
                  variant="cancel"
                  disabled={mutation.isPending}
                  onClick={() => setOpen(false)}
                >
                  돌아가기
                </Button>
                <Button
                  isLoading={mutation.isPending}
                  disabled={isReadOnly}
                  onClick={() => mutation.mutate()}
                >
                  재조율 필요로 전환
                </Button>
              </>
            }
          >
            <TextField
              label="재조율이 필요한 이유"
              value={reason}
              maxLength={REASON_LIMIT}
              onValueChange={setReason}
              disabled={mutation.isPending}
            />
            {mutation.isError ? (
              <FormAlert>
                {describeVisitError(mutation.error, "재조율로 전환하지 못했습니다.")}
              </FormAlert>
            ) : null}
          </Modal>
        </>
      ) : (
        <p className="text-caption text-ink-2">
          재조율이 필요한 상태입니다. 변경이 필요한 방문은 일정 구성에서 다시 정하고 확정합니다.
        </p>
      )}
      {result ? (
        <div className="flex flex-col gap-2" role="status">
          <FormNotice>재조율 필요로 전환했습니다. 변경이 필요한 방문을 확인해 주세요.</FormNotice>
          <ul className="flex flex-col gap-1 text-caption text-ink">
            {result.affectedItems.map((entry) => (
              <li key={entry.scheduleItemId}>
                {nameOf(entry.candidatePropertyId)} · 재조율 필요 · {entry.reason}
                {result.noAlternativeScheduleItemIds.includes(entry.scheduleItemId)
                  ? " · 대안 없음, 이번 조율에서 제외하려면 방문 결과를 취소로 기록해 주세요."
                  : ""}
              </li>
            ))}
            {result.affectedItems.length === 0 ? <li>영향을 받는 방문이 없습니다.</li> : null}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function RevocationDialog({ detail, onClose }: { detail: Detail; onClose: () => void }) {
  const refresh = useRefreshAll();
  const [approvalId, setApprovalId] = useState(
    detail.rescheduleAlert?.approvalId ? String(detail.rescheduleAlert.approvalId) : "",
  );
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Partial<Record<string, string>>>({});
  const mutation = useMutation({
    mutationFn: () =>
      recordAccessRevocation(detail.coordinationId, detail.version, {
        approvalId: Number(approvalId),
        revokedAt: toKstIso(date, time),
        revocationReason: reason.trim(),
      }),
    onSuccess: async () => {
      await refresh();
      onClose();
    },
  });

  function submit() {
    const next: Partial<Record<string, string>> = {};
    if (!/^\d+$/.test(approvalId.trim())) next.approvalId = "출입승인 번호를 숫자로 입력해 주세요.";
    if (date === "" || time === "") next.date = "철회 날짜와 시각을 입력해 주세요.";
    else if (Date.parse(toKstIso(date, time)) > Date.now())
      next.date = "미래 시각은 입력할 수 없습니다.";
    if (reason.trim() === "") next.reason = "철회 사유를 입력해 주세요.";
    setErrors(next);
    if (Object.keys(next).length === 0) mutation.mutate();
  }

  return (
    <Modal
      isOpen
      title="출입승인 철회 접수"
      onClose={onClose}
      footer={
        <>
          <Button variant="cancel" onClick={onClose} disabled={mutation.isPending}>
            취소
          </Button>
          <Button isLoading={mutation.isPending} onClick={submit}>
            철회 접수
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-caption text-ink-2">
          승인자가 출입승인을 철회했다는 사실을 접수합니다. 접수하면 그 출입승인의 신청 허용이
          만료되고 허용 근거 신청 대기 신청이 종결됩니다.
        </p>
        <TextField
          label="출입승인 번호"
          kind="number"
          value={approvalId}
          onValueChange={setApprovalId}
          error={errors.approvalId}
        />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <DateTimeField
            label="철회 날짜"
            kind="date"
            value={date}
            onValueChange={setDate}
            error={errors.date}
          />
          <DateTimeField label="철회 시각" kind="time" value={time} onValueChange={setTime} />
        </div>
        <TextField
          label="철회 사유"
          value={reason}
          onValueChange={setReason}
          error={errors.reason}
        />
        {mutation.isError ? (
          <FormAlert>{describeVisitError(mutation.error, "철회를 접수하지 못했습니다.")}</FormAlert>
        ) : null}
      </div>
    </Modal>
  );
}

function CancelDialog({
  detail,
  isPartial,
  onClose,
}: {
  detail: Detail;
  isPartial: boolean;
  onClose: () => void;
}) {
  const refresh = useRefreshAll();
  const [reason, setReason] = useState("");
  const mutation = useMutation({
    mutationFn: () =>
      cancelCoordination(detail.coordinationId, detail.version, reason.trim() || null),
    onSuccess: async () => {
      await refresh();
      onClose();
    },
  });
  return (
    <Modal
      isOpen
      title={isPartial ? "남은 일정 취소" : "조율 전체 취소"}
      onClose={onClose}
      footer={
        <>
          <Button variant="cancel" onClick={onClose} disabled={mutation.isPending}>
            돌아가기
          </Button>
          <Button isLoading={mutation.isPending} onClick={() => mutation.mutate()}>
            {isPartial ? "남은 일정 취소" : "전체 취소"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-caption text-ink-2">
          {isPartial
            ? "이미 방문 완료·불참·취소로 기록한 결과는 유지하고 아직 결과가 없는 남은 일정만 취소합니다."
            : "아직 결과가 기록되지 않은 조율 전체를 취소합니다. 취소한 조율을 다시 진행하려면 새 기간을 입력해 복제합니다."}{" "}
          취소된 자리에 있던 이전 대기자는 자동으로 올라가지 않고 최신 조건을 다시 확인해
          승인받습니다.
        </p>
        <TextField
          label="취소 사유 (선택)"
          value={reason}
          maxLength={REASON_LIMIT}
          onValueChange={setReason}
        />
        {mutation.isError ? (
          <FormAlert>{describeVisitError(mutation.error, "취소하지 못했습니다.")}</FormAlert>
        ) : null}
      </div>
    </Modal>
  );
}

function CloneDialog({ detail, onClose }: { detail: Detail; onClose: () => void }) {
  const refresh = useRefreshAll();
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [errors, setErrors] = useState<{ start?: string; end?: string }>({});
  const mutation = useMutation({
    mutationFn: () =>
      cloneCoordination(detail.coordinationId, { periodStartDate: start, periodEndDate: end }),
    onSuccess: async () => {
      await refresh();
    },
  });

  function submit() {
    const next = validatePeriod(start, end, todayKst());
    setErrors(next);
    if (!next.start && !next.end) mutation.mutate();
  }

  return (
    <Modal
      isOpen
      title="새 기간으로 복제"
      onClose={onClose}
      footer={
        mutation.isSuccess ? (
          <Button onClick={onClose}>닫기</Button>
        ) : (
          <>
            <Button variant="cancel" onClick={onClose} disabled={mutation.isPending}>
              취소
            </Button>
            <Button isLoading={mutation.isPending} onClick={submit}>
              복제해서 새 조율 만들기
            </Button>
          </>
        )
      }
    >
      {mutation.isSuccess ? (
        <div className="flex flex-col gap-3">
          <FormNotice>새 조율을 만들었습니다.</FormNotice>
          <Link
            href={`/coordinations/${mutation.data.coordinationId}`}
            className="text-body font-semibold text-primary hover:underline"
          >
            새 조율 열기
          </Link>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <p className="text-caption text-ink-2">
            취소된 조율의 고객과 후보 매물을 그대로 가져옵니다. 방문 가능 기간은 오늘부터 30일
            안에서 새로 입력합니다.
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <DateTimeField
              label="방문 가능 시작일"
              kind="date"
              value={start}
              onValueChange={setStart}
              error={errors.start}
            />
            <DateTimeField
              label="방문 가능 종료일"
              kind="date"
              value={end}
              onValueChange={setEnd}
              error={errors.end}
            />
          </div>
          {mutation.isError ? (
            <FormAlert>{describeVisitError(mutation.error, "복제하지 못했습니다.")}</FormAlert>
          ) : null}
        </div>
      )}
    </Modal>
  );
}

// 시연 빌드는 디자인에 없는 출입승인 철회 접수 링크를 숨긴다.
const IS_DEMO_BUILD = process.env.NEXT_PUBLIC_DEMO_MODE === "enabled";

export function LifecycleSection({ detail }: { detail: Detail }) {
  const { isReadOnly, role } = useOfficeAccess();
  const [dialog, setDialog] = useState<"cancel" | "revoke" | "clone" | null>(null);
  if (role === "DEPUTY") return null;
  const items = detail.scheduleItems ?? [];
  const isCancelled = detail.status === "CANCELLED";
  const isClosed =
    isCancelled || detail.status === "VISIT_COMPLETED" || detail.status === "VISIT_INCOMPLETE";
  const isPartial = items.some((item) => item.result !== "SCHEDULED");
  const canReschedule = detail.status === "RESCHEDULE_REQUIRED" || detail.status === "CONFIRMED";
  // 끝난 조율에서 할 수 있는 일이 없으면 빈 카드를 그리지 않는다.
  if (isClosed && !canReschedule && !isCancelled) return null;
  const textButton =
    "inline-flex h-8 items-center text-caption font-semibold clickable-link disabled:cursor-not-allowed disabled:text-ink-3";
  return (
    <section
      className="flex min-w-0 flex-col gap-3 rounded-card-flat border border-line bg-white p-6"
      aria-labelledby="lifecycle-title"
      id="lifecycle"
    >
      <h2 id="lifecycle-title" className="text-body font-bold text-ink">
        {detail.status === "CONFIRMED" ? "조율 관리" : "재조율과 취소"}
      </h2>
      {isReadOnly ? (
        <FormNotice>
          구독이 제한된 상태입니다. 새 조율, 복제, 외부 링크 발급은 할 수 없고 기존 방문 취소,
          출입승인 철회 접수, 방문 결과 기록만 할 수 있습니다.
        </FormNotice>
      ) : null}
      {canReschedule ? <RescheduleBlock detail={detail} isReadOnly={isReadOnly} /> : null}
      {isCancelled && !isReadOnly ? (
        <Button size="action" variant="neutral" fullWidth onClick={() => setDialog("clone")}>
          새 기간으로 복제
        </Button>
      ) : null}
      {!isClosed ? (
        <>
          <hr className="border-line" />
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {IS_DEMO_BUILD ? null : (
              <button
                type="button"
                className={`${textButton} text-primary`}
                onClick={() => setDialog("revoke")}
              >
                출입승인 철회 접수
              </button>
            )}
            <button
              type="button"
              className={`${textButton} text-status-danger-text`}
              onClick={() => setDialog("cancel")}
            >
              {isPartial ? "남은 일정 취소" : "조율 전체 취소"}
            </button>
          </div>
        </>
      ) : null}
      {dialog === "revoke" ? (
        <RevocationDialog detail={detail} onClose={() => setDialog(null)} />
      ) : null}
      {dialog === "cancel" ? (
        <CancelDialog detail={detail} isPartial={isPartial} onClose={() => setDialog(null)} />
      ) : null}
      {dialog === "clone" ? <CloneDialog detail={detail} onClose={() => setDialog(null)} /> : null}
    </section>
  );
}
