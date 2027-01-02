"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { describeWriteOutcomeUnknown, isWriteOutcomeUnknown } from "@/shared/lib/write-outcome";
import { QueryGate } from "@/shared/components/feedback/query-gate";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { DateTimeField } from "@/shared/components/ui/date-time-field";
import { Modal } from "@/shared/components/ui/modal";
import { SelectField } from "@/shared/components/ui/select-field";
import { TextField } from "@/shared/components/ui/text-field";
import {
  countCodePoints,
  formatCount,
  formatSeoulDateTime,
  TEXT_LIMITS,
} from "@/shared/lib/format";
import { useWorkFeature } from "@/shared/session/work-features";
import { createConsultation, updateConsultation } from "../api/customer.api";
import type { Consultation } from "../api/wire";
import {
  customerKeys,
  useConsultationRevisions,
  useConsultations,
} from "../hooks/customer-queries";
import {
  CONSULTATION_TYPES,
  CONSULTATION_TYPE_LABEL,
  CONTACT_METHOD_LABEL,
  contactMethodLabel,
  labelOf,
} from "../model/labels";
import { describeCustomerError, fieldErrorMap, isApiCode } from "../model/messages";

const REASON_MAX = 200;

function seoulParts(value: string | Date): { date: string; time: string } {
  const [date = "", time = ""] = formatSeoulDateTime(value).split(" ");
  return { date, time };
}

function toIso(date: string, time: string): string {
  return `${date}T${time}:00+09:00`;
}

/** 상담 방법을 받는 서버인지. 아니면 입력도 보이지 않고 요청에도 넣지 않는다. */
function useHasContactMethod(): boolean {
  return useWorkFeature("contactDetails").status === "on";
}

function ContactMethodField({
  value,
  onValueChange,
}: {
  value: string;
  onValueChange: (value: string) => void;
}) {
  const options = [
    { value: "", label: "적지 않음" },
    ...Object.entries(CONTACT_METHOD_LABEL).map(([key, label]) => ({ value: key, label })),
  ];
  if (!options.some((item) => item.value === value)) {
    options.push({ value, label: contactMethodLabel(value) });
  }
  return (
    <div className="flex flex-col gap-2">
      <SelectField
        label="상담 방법 (선택)"
        value={value}
        options={options}
        onValueChange={onValueChange}
      />
      <p className="text-caption text-ink-2">
        직접 적는 기록입니다. 문자나 메신저 내용을 읽어 오거나 보내지 않습니다.
      </p>
    </div>
  );
}

function ContentField({
  value,
  onValueChange,
  error,
}: {
  value: string;
  onValueChange: (value: string) => void;
  error?: string;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="text-caption font-semibold text-ink">
        상담 내용
      </label>
      <textarea
        id={id}
        rows={4}
        value={value}
        aria-invalid={error ? true : undefined}
        onChange={(event) => onValueChange(event.target.value)}
        className="rounded-control border border-line bg-surface p-4 text-body text-ink focus:border-primary focus:bg-white"
      />
      {error ? (
        <p role="alert" className="text-caption text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

type FormErrors = Partial<Record<"date" | "time" | "content" | "reason", string>>;

function validateForm(input: {
  date: string;
  time: string;
  content: string;
  reason?: string;
}): FormErrors {
  const errors: FormErrors = {};
  if (input.date === "") errors.date = "상담 날짜를 입력해 주세요.";
  if (input.time === "") errors.time = "상담 시각을 입력해 주세요.";
  if (input.content.trim() === "") errors.content = "상담 내용을 입력해 주세요.";
  else if (countCodePoints(input.content) > TEXT_LIMITS.bodyMemo) {
    errors.content = `상담 내용은 ${formatCount(TEXT_LIMITS.bodyMemo)}자 이하로 입력해 주세요.`;
  }
  if (input.reason !== undefined) {
    if (input.reason.trim() === "") errors.reason = "정정 사유를 입력해 주세요.";
    else if (countCodePoints(input.reason) > REASON_MAX) {
      errors.reason = `정정 사유는 ${REASON_MAX}자 이하로 입력해 주세요.`;
    }
  }
  return errors;
}

function CreateForm({
  customerId,
  onCreated,
  onClose,
}: {
  customerId: number;
  onCreated: (message: string) => void;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const initial = seoulParts(new Date());
  const [type, setType] = useState("FOLLOWUP");
  const [date, setDate] = useState(initial.date);
  const [time, setTime] = useState(initial.time);
  const [content, setContent] = useState("");
  const [method, setMethod] = useState("");
  const hasMethod = useHasContactMethod();
  const [errors, setErrors] = useState<FormErrors>({});
  const [formError, setFormError] = useState<string>();

  const mutation = useMutation({
    mutationFn: () =>
      createConsultation(customerId, {
        occurredAt: toIso(date, time),
        content: content.trim(),
        consultationType: type,
        ...(hasMethod ? { contactMethod: method || null } : {}),
      }),
    onSuccess: async () => {
      onCreated("상담 이력을 등록했습니다.");
      await queryClient.invalidateQueries({ queryKey: customerKeys.all });
    },
    onError: async (caught) => {
      if (isWriteOutcomeUnknown(caught)) {
        setFormError(describeWriteOutcomeUnknown("상담 이력", caught));
        // 저장됐으면 목록에서 바로 보이게 한다. 서버는 다시 보낸 등록을 가려내지 못한다.
        await queryClient.invalidateQueries({ queryKey: customerKeys.all });
        return;
      }
      const mapped = fieldErrorMap(caught);
      if (mapped.content) setErrors((existing) => ({ ...existing, content: mapped.content }));
      setFormError(describeCustomerError(caught, "상담 이력을 등록하지 못했습니다."));
    },
  });

  const submit = () => {
    setFormError(undefined);
    const next = validateForm({ date, time, content });
    setErrors(next);
    if (Object.keys(next).length === 0) mutation.mutate();
  };

  return (
    <Modal
      isOpen
      size="form"
      title="상담 이력 등록"
      onClose={onClose}
      footer={
        <>
          <Button variant="cancel" onClick={onClose} disabled={mutation.isPending}>
            취소
          </Button>
          <Button guardDoubleClick isLoading={mutation.isPending} onClick={submit}>
            등록
          </Button>
        </>
      }
    >
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <p className="text-caption text-ink-2">
          작성자는 입력하지 않으며 로그인한 구성원이 자동으로 기록됩니다. 최초문의는 고객당 한 건만
          지정할 수 있습니다.
        </p>
        <SelectField
          label="상담 구분"
          value={type}
          options={CONSULTATION_TYPES.map((value) => ({
            value,
            label: CONSULTATION_TYPE_LABEL[value],
          }))}
          onValueChange={setType}
        />
        {hasMethod ? <ContactMethodField value={method} onValueChange={setMethod} /> : null}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <DateTimeField
            label="상담 날짜"
            kind="date"
            value={date}
            onValueChange={(value) => {
              setDate(value);
              setErrors((existing) => ({ ...existing, date: undefined }));
            }}
            error={errors.date}
          />
          <DateTimeField
            label="상담 시각"
            kind="time"
            value={time}
            onValueChange={(value) => {
              setTime(value);
              setErrors((existing) => ({ ...existing, time: undefined }));
            }}
            error={errors.time}
          />
        </div>
        <ContentField
          value={content}
          onValueChange={(value) => {
            setContent(value);
            setErrors((existing) => ({ ...existing, content: undefined }));
          }}
          error={errors.content}
        />
        {formError ? <FormAlert>{formError}</FormAlert> : null}
      </form>
    </Modal>
  );
}

function CorrectionDialog({
  consultation,
  onClose,
  onCorrected,
}: {
  consultation: Consultation;
  onClose: () => void;
  onCorrected: (message: string) => void;
}) {
  const queryClient = useQueryClient();
  const initial = seoulParts(consultation.occurredAt);
  // 창을 연 때의 내용을 고친 것이므로 그때의 버전으로만 저장한다.
  const [version, setVersion] = useState(consultation.version);
  const [isConflict, setIsConflict] = useState(false);
  const [type, setType] = useState(consultation.consultationType);
  const [date, setDate] = useState(initial.date);
  const [time, setTime] = useState(initial.time);
  const [content, setContent] = useState(consultation.content);
  const [method, setMethod] = useState(consultation.contactMethod ?? "");
  const hasMethod = useHasContactMethod();
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<FormErrors>({});
  const [formError, setFormError] = useState<string>();

  const mutation = useMutation({
    mutationFn: () =>
      updateConsultation(
        consultation.consultationId,
        {
          occurredAt: toIso(date, time),
          content: content.trim(),
          consultationType: type,
          correctionReason: reason.trim(),
          ...(hasMethod ? { contactMethod: method || null } : {}),
        },
        version,
      ),
    onSuccess: async () => {
      onCorrected("상담 내용을 정정했습니다. 이전 값은 정정 이력에 남습니다.");
      await queryClient.invalidateQueries({ queryKey: customerKeys.all });
    },
    onError: async (caught) => {
      if (isApiCode(caught, "VERSION_CONFLICT")) {
        setIsConflict(true);
        await queryClient.invalidateQueries({ queryKey: customerKeys.all });
      }
      setFormError(describeCustomerError(caught, "상담을 정정하지 못했습니다."));
    },
  });

  /** 정정 사유는 남이 고친 값이 아니므로 그대로 둔다. */
  function loadLatest() {
    const latest = seoulParts(consultation.occurredAt);
    setVersion(consultation.version);
    setType(consultation.consultationType);
    setDate(latest.date);
    setTime(latest.time);
    setContent(consultation.content);
    setMethod(consultation.contactMethod ?? "");
    setErrors({});
    setFormError(undefined);
    setIsConflict(false);
  }

  return (
    <Modal
      isOpen
      title="상담 정정"
      onClose={onClose}
      footer={
        <>
          <Button variant="cancel" onClick={onClose} disabled={mutation.isPending}>
            취소
          </Button>
          <Button
            isLoading={mutation.isPending}
            onClick={() => {
              if (isConflict) return loadLatest();
              setFormError(undefined);
              const next = validateForm({ date, time, content, reason });
              setErrors(next);
              if (Object.keys(next).length === 0) mutation.mutate();
            }}
          >
            {isConflict ? "최신 내용 불러오기" : "정정 저장"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <SelectField
          label="상담 구분"
          value={type}
          options={CONSULTATION_TYPES.map((value) => ({
            value,
            label: CONSULTATION_TYPE_LABEL[value],
          }))}
          onValueChange={(value) =>
            setType(value === "FIRST_INQUIRY" ? "FIRST_INQUIRY" : "FOLLOWUP")
          }
        />
        {hasMethod ? <ContactMethodField value={method} onValueChange={setMethod} /> : null}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <DateTimeField
            label="상담 날짜"
            kind="date"
            value={date}
            onValueChange={setDate}
            error={errors.date}
          />
          <DateTimeField
            label="상담 시각"
            kind="time"
            value={time}
            onValueChange={setTime}
            error={errors.time}
          />
        </div>
        <ContentField value={content} onValueChange={setContent} error={errors.content} />
        <TextField
          label="정정 사유"
          required
          value={reason}
          maxLength={REASON_MAX}
          onValueChange={(value) => {
            setReason(value);
            setErrors((existing) => ({ ...existing, reason: undefined }));
          }}
          error={errors.reason}
        />
        {formError ? <FormAlert>{formError}</FormAlert> : null}
      </div>
    </Modal>
  );
}

function RevisionDialog({
  consultationId,
  onClose,
}: {
  consultationId: number;
  onClose: () => void;
}) {
  const query = useConsultationRevisions(consultationId);
  return (
    <Modal
      isOpen
      title="정정 이력"
      onClose={onClose}
      footer={
        <Button variant="cancel" onClick={onClose}>
          닫기
        </Button>
      }
    >
      <QueryGate query={query} loadingLabel="정정 이력을 불러오는 중입니다.">
        {(data) =>
          data.items.length === 0 ? (
            <p>정정 이력이 없습니다.</p>
          ) : (
            <ul className="flex flex-col gap-4">
              {data.items.map((item) => (
                <li
                  key={`${item.correctedAt}-${item.correctionReason}`}
                  className="flex flex-col gap-1 rounded-card-flat border border-line p-3"
                >
                  <p className="text-caption text-ink-2">
                    {formatSeoulDateTime(item.correctedAt)} · {item.correctedBy}
                  </p>
                  <p>사유: {item.correctionReason}</p>
                  <p>
                    이전 구분: {labelOf(CONSULTATION_TYPE_LABEL, item.previousConsultationType)} ·
                    이전 시각: {formatSeoulDateTime(item.previousOccurredAt)}
                    {item.previousContactMethod
                      ? ` · 이전 방법: ${contactMethodLabel(item.previousContactMethod)}`
                      : ""}
                  </p>
                  <p>이전 내용: {item.previousContent}</p>
                </li>
              ))}
            </ul>
          )
        }
      </QueryGate>
    </Modal>
  );
}

export function ConsultationPanel({
  customerId,
  canEdit,
}: {
  customerId: number;
  canEdit: boolean;
}) {
  const query = useConsultations(customerId);
  const [notice, setNotice] = useState<string>();
  const [creating, setCreating] = useState(false);
  const [correcting, setCorrecting] = useState<Consultation | null>(null);
  const [revisionsOf, setRevisionsOf] = useState<number | null>(null);
  return (
    <div className="flex flex-col gap-5">
      {notice ? <FormNotice>{notice}</FormNotice> : null}
      <QueryGate query={query} loadingLabel="상담 이력을 불러오는 중입니다.">
        {(data) =>
          data.items.length === 0 ? (
            <p className="text-caption text-ink-2">등록된 상담 이력이 없습니다.</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {[...data.items]
                .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))
                .map((item) => (
                  <li
                    key={`${item.consultationId}-${item.version}`}
                    className="flex flex-col gap-2 rounded-card-flat border border-line p-4"
                  >
                    <div className="flex flex-wrap items-center gap-3">
                      <Badge
                        tone={item.consultationType === "FIRST_INQUIRY" ? "blue" : "gray"}
                        className="h-8 min-w-[72px] px-3 text-caption"
                      >
                        {labelOf(CONSULTATION_TYPE_LABEL, item.consultationType)}
                      </Badge>
                      <span className="text-caption text-ink-2">
                        {formatSeoulDateTime(item.occurredAt)}
                        {item.contactMethod ? ` · ${contactMethodLabel(item.contactMethod)}` : ""} ·
                        작성 {item.authorName}
                      </span>
                      {item.revisionCount > 0 ? (
                        <button
                          type="button"
                          onClick={() => setRevisionsOf(item.consultationId)}
                          className="text-caption font-semibold text-primary hover:underline"
                        >
                          정정됨 {item.revisionCount}회
                        </button>
                      ) : null}
                    </div>
                    <p className="whitespace-pre-wrap text-body text-ink">{item.content}</p>
                    {canEdit ? (
                      <div>
                        <Button variant="ghost" size="sm" onClick={() => setCorrecting(item)}>
                          정정
                        </Button>
                      </div>
                    ) : null}
                  </li>
                ))}
            </ul>
          )
        }
      </QueryGate>
      {canEdit ? (
        <div>
          <Button size="sm" onClick={() => setCreating(true)}>
            상담 등록
          </Button>
        </div>
      ) : null}
      {creating ? (
        <CreateForm
          customerId={customerId}
          onClose={() => setCreating(false)}
          onCreated={(message) => {
            setCreating(false);
            setNotice(message);
          }}
        />
      ) : null}
      {correcting ? (
        <CorrectionDialog
          // 다른 사람이 먼저 고쳤으면 다시 읽은 목록의 내용으로 이어서 고친다.
          consultation={
            query.data?.items.find((item) => item.consultationId === correcting.consultationId) ??
            correcting
          }
          onClose={() => setCorrecting(null)}
          onCorrected={(message) => {
            setCorrecting(null);
            setNotice(message);
          }}
        />
      ) : null}
      {revisionsOf !== null ? (
        <RevisionDialog consultationId={revisionsOf} onClose={() => setRevisionsOf(null)} />
      ) : null}
    </div>
  );
}
