"use client";

import { describeWriteOutcomeUnknown, isWriteOutcomeUnknown } from "@/shared/lib/write-outcome";

import { SearchableChoiceField } from "@/shared/components/ui/member-select-field";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { VisitCoordinationDetailResponse } from "@/lib/api/contracts/visit.schema";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Checkbox, SelectField } from "@/shared/components/ui/select-field";
import { DateTimeField } from "@/shared/components/ui/date-time-field";
import { OfficeFieldScope } from "@/shared/components/ui/field-label";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { createConfirmationDelivery } from "../api/follow.api";
import {
  followKeys,
  useConfirmationDeliveries,
  useConfirmationMessages,
} from "../hooks/follow-queries";
import { NOTICE_METHOD_LABEL, NOTICE_RECIPIENT_LABEL, labelOf } from "../model/labels";
import { describeVisitError } from "../model/messages";
import { toKstIso } from "../model/time";

type Detail = VisitCoordinationDetailResponse;

/** 서버가 안내문이 없다고 알리는 이유별 대기 문구. 오류가 아니라 정상 응답이다. */
const UNAVAILABLE_NOTICE: Record<string, string> = {
  NOT_ALL_CONFIRMED: "모든 매물이 확정되면 고객 안내문과 승인자 안내문이 만들어집니다.",
};
const UNAVAILABLE_FALLBACK = "아직 안내문이 만들어지지 않았습니다.";

function MessageBox({
  title,
  recipient,
  text,
}: {
  title: string;
  recipient?: string;
  text: string;
}) {
  const [copied, setCopied] = useState<"idle" | "copied" | "failed">("idle");
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied("copied");
    } catch {
      setCopied("failed");
    }
  }
  return (
    <div className="flex min-h-[240px] min-w-0 flex-col gap-3 rounded-xl bg-surface p-4">
      <div className="flex flex-col gap-0.5">
        <h3 className="text-body font-semibold text-ink">{title}</h3>
        {recipient ? <p className="text-caption text-ink-2">{recipient}</p> : null}
      </div>
      <pre className="flex-1 whitespace-pre-wrap break-words rounded-control border border-line bg-white p-3 font-sans text-caption text-ink">
        {text}
      </pre>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void copy()}
          className="inline-flex h-8 items-center rounded-control border border-primary bg-primary-soft px-3 text-caption font-semibold text-primary transition-colors hover:bg-primary-line"
        >
          안내문 복사
        </button>
        {copied === "copied" ? (
          <span className="text-caption text-ink-2">복사했습니다.</span>
        ) : null}
        {copied === "failed" ? (
          <span className="text-caption text-danger">
            복사하지 못했습니다. 직접 선택해 복사해 주세요.
          </span>
        ) : null}
      </div>
    </div>
  );
}

function DeliveryForm({ detail, scheduleVersion }: { detail: Detail; scheduleVersion: number }) {
  const queryClient = useQueryClient();
  const [recipient, setRecipient] = useState("CUSTOMER");
  const [candidateId, setCandidateId] = useState("");
  const [delivered, setDelivered] = useState(true);
  const [channel, setChannel] = useState("KAKAO");
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [localError, setLocalError] = useState<string>();
  const deliveries = useConfirmationDeliveries(detail.coordinationId, true);
  const mutation = useMutation({
    retry: false,
    onError: async (caught) => {
      if (isWriteOutcomeUnknown(caught)) {
        const queryKey = followKeys.deliveries(detail.coordinationId);
        await queryClient.cancelQueries({ queryKey });
        void queryClient.invalidateQueries({ queryKey });
      }
    },
    mutationFn: () =>
      createConfirmationDelivery(detail.coordinationId, {
        recipientType: recipient as "CUSTOMER" | "APPROVER",
        scheduleVersion,
        delivered,
        channel: delivered ? (channel as "KAKAO" | "SMS" | "PHONE" | "IN_PERSON" | "EMAIL") : null,
        deliveredAt: delivered ? toKstIso(date, time) : null,
        candidatePropertyId: recipient === "APPROVER" ? Number(candidateId) : null,
      }),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: followKeys.deliveries(detail.coordinationId) }),
  });
  const needsReview = mutation.isError && isWriteOutcomeUnknown(mutation.error);
  const approverCandidates = detail.candidateProperties.filter((entry) => !entry.crossOffice);

  function submit() {
    if (mutation.isPending || needsReview) return;
    if (recipient === "APPROVER" && candidateId === "") {
      setLocalError("승인자에게 전달한 매물을 선택해 주세요.");
      return;
    }
    if (delivered && (date === "" || time === "")) {
      setLocalError("실제 전달 날짜와 시각을 입력해 주세요.");
      return;
    }
    setLocalError(undefined);
    mutation.mutate();
  }

  return (
    <OfficeFieldScope>
      <div className="flex flex-col gap-5">
        <h3 className="text-body font-semibold text-ink">전달 기록 추가</h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:flex lg:flex-wrap lg:items-end">
          <SelectField
            label="수신자"
            value={recipient}
            className="lg:w-[120px]"
            options={[
              { value: "CUSTOMER", label: "고객" },
              { value: "APPROVER", label: NOTICE_RECIPIENT_LABEL.APPROVER },
            ]}
            onValueChange={setRecipient}
          />
          {recipient === "APPROVER" ? (
            <SearchableChoiceField
              kind="property"
              label="매물"
              value={candidateId}
              className="lg:w-[160px]"
              options={[
                { value: "", label: "선택" },
                ...approverCandidates.map((entry) => ({
                  value: String(entry.candidatePropertyId),
                  label: entry.propertyName,
                })),
              ]}
              onValueChange={setCandidateId}
            />
          ) : null}
          <SelectField
            label="전달 채널"
            value={channel}
            disabled={!delivered}
            className="lg:w-[140px]"
            options={Object.entries(NOTICE_METHOD_LABEL).map(([value, label]) => ({
              value,
              label,
            }))}
            onValueChange={setChannel}
          />
          {delivered ? (
            <>
              <DateTimeField
                label="실제 전달 날짜"
                kind="date"
                value={date}
                onValueChange={setDate}
                className="lg:min-w-[160px] lg:flex-1"
              />
              <DateTimeField
                label="실제 전달 시각"
                kind="time"
                value={time}
                onValueChange={setTime}
                className="lg:w-[120px]"
              />
            </>
          ) : null}
          <Button
            size="form"
            className="self-end"
            disabled={needsReview}
            isLoading={mutation.isPending}
            onClick={submit}
          >
            기록 저장
          </Button>
        </div>
        <Checkbox
          label="전달했습니다"
          variant="form"
          checked={delivered}
          onCheckedChange={setDelivered}
        />
        {localError ? <FormAlert>{localError}</FormAlert> : null}
        {needsReview ? (
          <>
            <FormAlert>{describeWriteOutcomeUnknown("전달 기록", mutation.error)}</FormAlert>
            <div className="flex flex-wrap items-center gap-3">
              {deliveries.isError ? (
                <Button size="sm" variant="neutral" onClick={() => void deliveries.refetch()}>
                  전달 기록 다시 불러오기
                </Button>
              ) : null}
              <Button
                size="sm"
                variant="outlined"
                disabled={!deliveries.isSuccess || deliveries.fetchStatus !== "idle"}
                onClick={() => mutation.reset()}
              >
                최신 전달 기록을 확인했습니다
              </Button>
            </div>
          </>
        ) : mutation.isError ? (
          <FormAlert>
            {describeVisitError(mutation.error, "전달 기록을 저장하지 못했습니다.")}
          </FormAlert>
        ) : null}
      </div>
    </OfficeFieldScope>
  );
}

/** 확정 안내는 일정이 확정됐거나 확정 직전·방문 종료 상태일 때만 보인다. 재조율 중에는 이전 일정 안내를 보내지 않는다. */
const CONFIRMATION_STATUSES = new Set<Detail["status"]>([
  "FINAL_CONFIRMATION_REQUIRED",
  "APPLYING",
  "CONFIRMED",
  "VISIT_COMPLETED",
  "VISIT_INCOMPLETE",
]);

/** 확정 안내 영역을 보일지. 부모가 빈 카드를 만들지 않도록 같은 조건을 쓴다. */
export function hasConfirmationSection(detail: Detail) {
  return detail.confirmedScheduleVersion !== null && CONFIRMATION_STATUSES.has(detail.status);
}

export function ConfirmationSection({ detail }: { detail: Detail }) {
  const { isReadOnly, role } = useOfficeAccess();
  const enabled = hasConfirmationSection(detail);
  const messages = useConfirmationMessages(detail.coordinationId, enabled);
  const deliveries = useConfirmationDeliveries(detail.coordinationId, enabled);
  if (!enabled) return null;
  const nameOf = (candidateId: number | null) =>
    detail.candidateProperties.find((entry) => entry.candidatePropertyId === candidateId)
      ?.propertyName ?? "";
  const crossCandidates = detail.candidateProperties.filter((entry) => entry.crossOffice);
  const isConfirmed = detail.status === "CONFIRMED" && role !== "DEPUTY";
  return (
    <section className="flex flex-col gap-5" aria-labelledby="confirm-title" id="confirmation">
      <div className="flex flex-col gap-1">
        <h2 id="confirm-title" className="text-h3 font-semibold text-ink">
          확정 안내
        </h2>
        <p className="text-caption text-ink-2">
          안내문을 복사해 직접 보내고, 보낸 채널과 시각을 기록합니다. 일정이 바뀌면 새 버전으로 다시
          안내합니다.
        </p>
      </div>
      {messages.isPending ? (
        <p className="text-caption text-ink-2">안내문을 불러오는 중입니다.</p>
      ) : messages.isError ? (
        <FormAlert>{describeVisitError(messages.error, "안내문을 불러오지 못했습니다.")}</FormAlert>
      ) : !messages.data.available || messages.data.customerMessage === null ? (
        <FormNotice>
          {UNAVAILABLE_NOTICE[messages.data.unavailableReason ?? ""] ?? UNAVAILABLE_FALLBACK}
        </FormNotice>
      ) : (
        <>
          <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
            <MessageBox
              title="고객 안내문"
              recipient={isConfirmed ? detail.customerName : undefined}
              text={messages.data.customerMessage}
            />
            {messages.data.approverMessages.map((entry) => (
              <MessageBox
                key={`${entry.approvalId}-${entry.candidatePropertyId}`}
                title="승인자 안내문"
                recipient={`${entry.approverName} · ${nameOf(entry.candidatePropertyId)}`}
                text={entry.message}
              />
            ))}
          </div>
          {crossCandidates.length > 0 ? (
            <FormNotice>
              허용받은 매물({crossCandidates.map((entry) => entry.propertyName).join(", ")})은
              승인자용 안내문이 만들어지지 않고 승인자 전달 기록도 받지 않습니다.
            </FormNotice>
          ) : null}
          {!isReadOnly ? (
            <>
              <hr className="border-line" />
              <DeliveryForm detail={detail} scheduleVersion={messages.data.scheduleVersion} />
            </>
          ) : null}
        </>
      )}
      <h3 className="text-caption font-semibold text-ink">전달 기록</h3>
      {deliveries.isPending ? (
        <p className="text-caption text-ink-2">전달 기록을 불러오는 중입니다.</p>
      ) : deliveries.isError ? (
        <FormAlert>
          {describeVisitError(deliveries.error, "전달 기록을 불러오지 못했습니다.")}
        </FormAlert>
      ) : deliveries.data.items.length === 0 ? (
        <p className="rounded-xl bg-surface p-4 text-caption text-ink-2">
          아직 남긴 전달 기록이 없습니다.
        </p>
      ) : (
        <ul className="flex flex-col gap-2 rounded-xl bg-surface p-4 text-caption text-ink">
          {deliveries.data.items.map((entry) => (
            <li key={entry.deliveryId} className="flex flex-wrap items-center gap-2">
              <Badge tone="gray" statusGroup={entry.delivered ? "success" : "danger"}>
                {entry.delivered ? "전달함" : "전달 못 함"}
              </Badge>
              <span>
                {entry.recipientType === "CUSTOMER"
                  ? "고객"
                  : `승인자 ${nameOf(entry.candidatePropertyId)}`}
                {" · 일정 v"}
                {entry.scheduleVersion}
                {entry.channel ? ` · ${labelOf(NOTICE_METHOD_LABEL, entry.channel)}` : ""}
                {entry.deliveredAt ? ` · ${formatSeoulDateTime(entry.deliveredAt)}` : ""}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
