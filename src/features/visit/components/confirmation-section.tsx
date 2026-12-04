"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { VisitCoordinationDetailResponse } from "@/lib/api/contracts/visit.schema";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Checkbox, SelectField } from "@/shared/components/ui/select-field";
import { DateTimeField } from "@/shared/components/ui/date-time-field";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { cn } from "@/shared/lib/cn";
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
    <div className="flex flex-col gap-2 rounded-control border border-line p-4">
      <h3 className="text-body font-semibold text-ink">{title}</h3>
      {recipient ? <p className="text-caption text-ink-2">{recipient}</p> : null}
      <pre className="whitespace-pre-wrap break-words rounded-control bg-surface p-3 font-sans text-caption text-ink-2">
        {text}
      </pre>
      <div className="flex items-center gap-2">
        <Button size="sm" variant="ghost" onClick={() => void copy()}>
          안내문 복사
        </Button>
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
  const mutation = useMutation({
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
  const approverCandidates = detail.candidateProperties.filter((entry) => !entry.crossOffice);

  function submit() {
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
    <div className="flex flex-col gap-3 rounded-control border border-line p-4">
      <h3 className="text-body font-semibold text-ink">전달 기록 추가</h3>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <SelectField
          label="수신자"
          value={recipient}
          options={[
            { value: "CUSTOMER", label: "고객" },
            { value: "APPROVER", label: NOTICE_RECIPIENT_LABEL.APPROVER },
          ]}
          onValueChange={setRecipient}
        />
        {recipient === "APPROVER" ? (
          <SelectField
            label="매물"
            value={candidateId}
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
          options={Object.entries(NOTICE_METHOD_LABEL).map(([value, label]) => ({ value, label }))}
          onValueChange={setChannel}
        />
      </div>
      <Checkbox label="전달했습니다" checked={delivered} onCheckedChange={setDelivered} />
      {delivered ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <DateTimeField label="실제 전달 날짜" kind="date" value={date} onValueChange={setDate} />
          <DateTimeField label="실제 전달 시각" kind="time" value={time} onValueChange={setTime} />
        </div>
      ) : null}
      {localError ? <FormAlert>{localError}</FormAlert> : null}
      {mutation.isError ? (
        <FormAlert>
          {describeVisitError(mutation.error, "전달 기록을 저장하지 못했습니다.")}
        </FormAlert>
      ) : null}
      <div>
        <Button size="sm" isLoading={mutation.isPending} onClick={submit}>
          전달 기록 저장
        </Button>
      </div>
    </div>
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

export function ConfirmationSection({ detail }: { detail: Detail }) {
  const { isReadOnly, role } = useOfficeAccess();
  const enabled =
    detail.confirmedScheduleVersion !== null && CONFIRMATION_STATUSES.has(detail.status);
  const messages = useConfirmationMessages(detail.coordinationId, enabled);
  const deliveries = useConfirmationDeliveries(detail.coordinationId, enabled);
  if (!enabled) return null;
  const nameOf = (candidateId: number | null) =>
    detail.candidateProperties.find((entry) => entry.candidatePropertyId === candidateId)
      ?.propertyName ?? "";
  const crossCandidates = detail.candidateProperties.filter((entry) => entry.crossOffice);
  const isConfirmed = detail.status === "CONFIRMED" && role !== "DEPUTY";
  return (
    <section className="flex flex-col gap-3" aria-labelledby="confirm-title" id="confirmation">
      <h2 id="confirm-title" className="text-h3 font-semibold text-ink">
        확정 안내
      </h2>
      <p className="text-caption text-ink-2">
        확정된 일정의 안내문은 직접 복사해 전달하고, 전달한 채널과 실제 시각을 기록합니다. 일정이
        바뀌면 새 버전으로 다시 안내합니다. 고객에게는 발급한 링크를 다시 열면 확정 일정이 먼저
        보인다고 안내해도 됩니다.
      </p>
      {messages.isPending ? (
        <p className="text-caption text-ink-2">안내문을 불러오는 중입니다.</p>
      ) : messages.isError ? (
        <FormAlert>{describeVisitError(messages.error, "안내문을 불러오지 못했습니다.")}</FormAlert>
      ) : !messages.data.available || messages.data.customerMessage === null ? (
        <FormNotice>
          {UNAVAILABLE_NOTICE[messages.data.unavailableReason ?? ""] ?? UNAVAILABLE_FALLBACK}
        </FormNotice>
      ) : (
        <div className="flex flex-col gap-3">
          <div className={cn("grid min-w-0 grid-cols-1 gap-3", isConfirmed && "sm:grid-cols-2")}>
            <MessageBox
              title="고객 안내문"
              recipient={isConfirmed ? detail.customerName : undefined}
              text={messages.data.customerMessage}
            />
            {messages.data.approverMessages.map((entry) => (
              <MessageBox
                key={entry.approvalId}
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
            <DeliveryForm detail={detail} scheduleVersion={messages.data.scheduleVersion} />
          ) : null}
        </div>
      )}
      <h3 className="text-body font-semibold text-ink">전달 기록</h3>
      {deliveries.isPending ? (
        <p className="text-caption text-ink-2">전달 기록을 불러오는 중입니다.</p>
      ) : deliveries.isError ? (
        <FormAlert>
          {describeVisitError(deliveries.error, "전달 기록을 불러오지 못했습니다.")}
        </FormAlert>
      ) : deliveries.data.items.length === 0 ? (
        <p className="text-caption text-ink-2">기록된 전달이 없습니다.</p>
      ) : (
        <ul className="flex flex-col gap-1 text-caption text-ink">
          {deliveries.data.items.map((entry) => (
            <li key={entry.deliveryId} className="flex flex-wrap items-center gap-2">
              <Badge tone={entry.delivered ? "green" : "gray"}>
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
