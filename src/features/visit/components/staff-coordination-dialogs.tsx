"use client";

import { useMutation } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import { DateTimeField } from "@/shared/components/ui/date-time-field";
import { Modal } from "@/shared/components/ui/modal";
import { Checkbox, RadioGroup } from "@/shared/components/ui/select-field";
import { TextAreaField } from "@/shared/components/ui/textarea-field";
import { TextField } from "@/shared/components/ui/text-field";
import { useResumableWrite } from "@/shared/hooks/use-resumable-write";
import { objectParticle } from "@/shared/lib/korean";
import { isWriteOutcomeUnknown, withWriteReference } from "@/shared/lib/write-outcome";
import type { CoordinationDetail } from "../api/coordination-wire";
import {
  addCompanion,
  confirmByPhone,
  recordCustomerAvailability,
  skipCandidate,
} from "../api/staff-coordination.api";
import type {
  CustomerAvailabilityRequest,
  PhoneConfirmationRequest,
  PhoneConfirmationResult,
} from "../api/staff-coordination.api";
import { CONTACT_MEMO_NOTICE } from "../model/contact-record";
import {
  KIND_OPTIONS,
  MAX_AVAILABILITY_SLOTS,
  METHOD_OPTIONS,
  SKIP_REASON_OPTIONS,
  buildAvailability,
  buildPhoneConfirm,
  describeStaffCoordinationError,
  emptyPhoneConfirmForm,
  hasAvailabilityErrors,
  nowParts,
  phoneConfirmFieldErrors,
  validateAvailability,
  validatePhoneConfirm,
} from "../model/staff-coordination";
import type {
  AvailabilityErrors,
  AvailabilityForm,
  PhoneConfirmErrors,
  PhoneConfirmForm,
} from "../model/staff-coordination";
import { formatVisitRange } from "../model/time";
import { DateTimeGroup } from "./contact-record-form";
import { CustomerPicker, type PickedCustomer } from "./pickers";

type Candidate = CoordinationDetail["candidateProperties"][number];

const UNKNOWN_COPY =
  "저장되었는지 아직 확인하지 못했습니다. 같은 내용으로 ‘결과 다시 확인’을 누르면 두 번 저장되지 않습니다.";

function PastMomentFields({
  legend,
  name,
  date,
  time,
  error,
  onChange,
}: {
  legend: string;
  /** 칸 이름 앞에 붙는 말. 같은 창에 여러 시각이 있어 칸마다 구분한다. */
  name: string;
  date: string;
  time: string;
  error?: string;
  onChange: (date: string, time: string) => void;
}) {
  return (
    <div className="flex flex-col items-start gap-2">
      <DateTimeGroup legend={legend} error={error}>
        <DateTimeField
          label={`${name} 날짜`}
          kind="date"
          value={date}
          onValueChange={(value) => onChange(value, time)}
        />
        <DateTimeField
          label={`${name} 시각`}
          kind="time"
          value={time}
          onValueChange={(value) => onChange(date, value)}
        />
      </DateTimeGroup>
      <Button
        variant="ghost"
        size="sm"
        aria-label={`${name} 시각을 지금으로 입력`}
        onClick={() => {
          const now = nowParts(Date.now());
          onChange(now.date, now.time);
        }}
      >
        지금 시각 넣기
      </Button>
    </div>
  );
}

function WriteDialog({
  title,
  submitLabel,
  isSending,
  isUnknown,
  error,
  attempt = 0,
  onSubmit,
  onClose,
  children,
}: {
  title: string;
  submitLabel: string;
  isSending: boolean;
  isUnknown: boolean;
  error?: string;
  /** 저장하지 못한 횟수. 늘어날 때마다 처음 틀린 칸이 보이게 한다. 본문이 길어 오류가 화면 밖에 있을 수 있다. */
  attempt?: number;
  onSubmit: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const bodyRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (attempt === 0) return;
    bodyRef.current
      ?.querySelector<HTMLElement>('[aria-invalid="true"], [role="alert"]')
      ?.scrollIntoView?.({ block: "center" });
  }, [attempt]);
  return (
    <Modal
      isOpen
      size="form"
      title={title}
      compactTitleGap
      onClose={() => {
        if (!isSending) onClose();
      }}
      footer={
        <>
          <Button variant="cancel" disabled={isSending} onClick={onClose}>
            {isUnknown ? "닫고 최신 내용 보기" : "취소"}
          </Button>
          <Button guardDoubleClick isLoading={isSending} onClick={onSubmit}>
            {isUnknown ? "결과 다시 확인" : submitLabel}
          </Button>
        </>
      }
    >
      <div ref={bodyRef} className="flex flex-col gap-6 pb-2">
        <fieldset disabled={isSending || isUnknown} className="flex min-w-0 flex-col gap-6">
          {children}
        </fieldset>
        {error ? <FormAlert>{error}</FormAlert> : null}
      </div>
    </Modal>
  );
}

/** 승인자와 전화로 정한 시간으로 바로 확정하거나, 이미 잡힌 방문의 시간을 바꾼다. */
export function PhoneConfirmDialog({
  detail,
  candidate,
  replaces,
  onClose,
  onSaved,
}: {
  detail: CoordinationDetail;
  candidate: Candidate;
  replaces?: { itemId: number; startAt: string; endAt: string | null };
  onClose: () => void;
  onSaved: (result: PhoneConfirmationResult) => void;
}) {
  const [form, setForm] = useState<PhoneConfirmForm>(() => emptyPhoneConfirmForm(candidate));
  const [errors, setErrors] = useState<PhoneConfirmErrors>({});
  const [saveError, setSaveError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const write = useResumableWrite<PhoneConfirmationRequest, PhoneConfirmationResult>({
    send: (body, key, signal) => confirmByPhone(detail.coordinationId, body, key, signal),
    onSaved,
    onSessionChange: onClose,
    onFailed: (error, isUnknown) => {
      setErrors(isUnknown ? {} : phoneConfirmFieldErrors(error));
      setSaveError(
        isUnknown
          ? withWriteReference(UNKNOWN_COPY, error)
          : describeStaffCoordinationError(error, "방문을 확정하지 못했습니다."),
      );
      setAttempt((current) => current + 1);
    },
  });

  function set(partial: Partial<PhoneConfirmForm>, ...clears: Array<keyof PhoneConfirmErrors>) {
    setForm((current) => ({ ...current, ...partial }));
    setErrors((current) => {
      const next = { ...current };
      for (const key of clears) delete next[key];
      return next;
    });
  }

  function submit() {
    if (write.isUnknown) {
      write.recheck();
      return;
    }
    const found = validatePhoneConfirm(form, detail, Date.now());
    setErrors(found);
    setSaveError(undefined);
    if (Object.keys(found).length > 0) {
      setAttempt((current) => current + 1);
      return;
    }
    write.submit(buildPhoneConfirm(form, candidate.candidatePropertyId, replaces?.itemId ?? null));
  }

  return (
    <WriteDialog
      title={replaces ? "전화로 방문 시간 바꾸기" : "전화로 방문 확정하기"}
      submitLabel={replaces ? "시간 바꾸기" : "방문 확정"}
      isSending={write.isSending}
      isUnknown={write.isUnknown}
      error={saveError}
      attempt={attempt}
      onSubmit={submit}
      onClose={onClose}
    >
      <FormNotice announce={false}>
        {`${candidate.propertyName}의 방문을 바로 확정합니다. 승인자에게 이 시간의 동의를 받은 뒤에 저장해 주세요.`}
      </FormNotice>
      {replaces ? (
        <p className="text-caption text-ink-2">
          지금 잡힌 방문 {formatVisitRange(replaces.startAt, replaces.endAt)}은 취소되고 새 시간의
          방문으로 바뀝니다.
        </p>
      ) : null}
      <RadioGroup
        legend="방문 종류"
        name="phone-confirm-kind"
        required
        value={form.recordKind}
        options={KIND_OPTIONS}
        error={errors.recordKind}
        onValueChange={(value) => set({ recordKind: value }, "recordKind")}
      />
      <div className="flex flex-col items-start gap-2">
        <DateTimeGroup legend="방문 시작" error={errors.startAt}>
          <DateTimeField
            label="방문 날짜"
            kind="date"
            min={detail.periodStartDate}
            max={detail.periodEndDate}
            value={form.date}
            onValueChange={(date) => set({ date }, "startAt", "customerConsent")}
          />
          <DateTimeField
            label="시작 시각"
            kind="time"
            value={form.time}
            onValueChange={(time) => set({ time }, "startAt", "customerConsent")}
          />
        </DateTimeGroup>
        <Button
          variant="ghost"
          size="sm"
          aria-label="방문 시작을 지금으로 입력"
          onClick={() => set(nowParts(Date.now(), true), "startAt", "customerConsent")}
        >
          지금 바로 방문
        </Button>
      </div>
      <TextField
        label="방문 시간 (분)"
        kind="number"
        value={form.minutes}
        hint="5분 단위로 입력합니다."
        error={errors.endAt}
        onValueChange={(minutes) => set({ minutes }, "endAt", "customerConsent")}
      />
      <RadioGroup
        legend="승인자 동의 방법"
        name="phone-confirm-approver"
        required
        value={form.approverMethod}
        options={METHOD_OPTIONS}
        error={errors.approverConsentMethod}
        onValueChange={(approverMethod) => set({ approverMethod }, "approverConsentMethod")}
      />
      <PastMomentFields
        legend="승인자 동의를 받은 때"
        name="승인자 동의"
        date={form.approverDate}
        time={form.approverTime}
        error={errors.approverConsentedAt}
        onChange={(approverDate, approverTime) =>
          set({ approverDate, approverTime }, "approverConsentedAt")
        }
      />
      <Checkbox
        label="승인자가 정한 조건을 벗어나는 것까지 동의받았습니다"
        checked={form.outsideApprovedTime}
        onCheckedChange={(outsideApprovedTime) => set({ outsideApprovedTime })}
      />
      <div className="flex flex-col gap-2">
        <Checkbox
          label="고객에게도 이 시간을 직접 확인했습니다"
          checked={form.customerConfirmed}
          isInvalid={Boolean(errors.customerConsent)}
          onCheckedChange={(customerConfirmed) =>
            set(
              { customerConfirmed },
              "customerConsent",
              "customerConsentMethod",
              "customerConsentedAt",
            )
          }
        />
        <p className="text-caption text-ink-2">
          고객이 답한 가능 시간 안의 방문이면 선택하지 않아도 됩니다.
        </p>
        {errors.customerConsent ? (
          <p role="alert" className="text-caption text-danger">
            {errors.customerConsent}
          </p>
        ) : null}
      </div>
      {form.customerConfirmed ? (
        <div className="flex flex-col gap-6 rounded-card-flat border border-line p-4">
          <RadioGroup
            legend="고객 확인 방법"
            name="phone-confirm-customer"
            required
            value={form.customerMethod}
            options={METHOD_OPTIONS}
            error={errors.customerConsentMethod}
            onValueChange={(customerMethod) => set({ customerMethod }, "customerConsentMethod")}
          />
          <PastMomentFields
            legend="고객에게 확인한 때"
            name="고객 확인"
            date={form.customerDate}
            time={form.customerTime}
            error={errors.customerConsentedAt}
            onChange={(customerDate, customerTime) =>
              set({ customerDate, customerTime }, "customerConsentedAt")
            }
          />
        </div>
      ) : null}
      <TextAreaField
        label="메모 (선택)"
        rows={3}
        value={form.memo}
        hint={CONTACT_MEMO_NOTICE}
        error={errors.memo}
        onValueChange={(memo) => set({ memo }, "memo")}
      />
    </WriteDialog>
  );
}

/** 고객이 전화·대면·문자로 알려 준 가능 시간을 대신 적는다. */
export function AvailabilityDialog({
  detail,
  onClose,
  onSaved,
}: {
  detail: CoordinationDetail;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState<AvailabilityForm>({
    contactMethod: "",
    heardDate: "",
    heardTime: "",
    rows: [{ id: 1, date: "", start: "", end: "" }],
  });
  const [errors, setErrors] = useState<AvailabilityErrors>({ rows: {} });
  const [saveError, setSaveError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const nextId = useRef(2);
  const write = useResumableWrite<CustomerAvailabilityRequest, unknown>({
    send: (body, key, signal) =>
      recordCustomerAvailability(detail.coordinationId, body, key, signal),
    onSaved,
    onSessionChange: onClose,
    onFailed: (error, isUnknown) => {
      setSaveError(
        isUnknown
          ? withWriteReference(UNKNOWN_COPY, error)
          : describeStaffCoordinationError(error, "고객 가능 시간을 기록하지 못했습니다."),
      );
      setAttempt((current) => current + 1);
    },
  });

  function setRow(id: number, partial: Partial<AvailabilityForm["rows"][number]>) {
    setForm((current) => ({
      ...current,
      rows: current.rows.map((row) => (row.id === id ? { ...row, ...partial } : row)),
    }));
    setErrors((current) => ({ ...current, rows: { ...current.rows, [id]: "" } }));
  }

  function submit() {
    if (write.isUnknown) {
      write.recheck();
      return;
    }
    const found = validateAvailability(form, detail, Date.now());
    setErrors(found);
    setSaveError(undefined);
    if (hasAvailabilityErrors(found)) {
      setAttempt((current) => current + 1);
      return;
    }
    write.submit(buildAvailability(form));
  }

  return (
    <WriteDialog
      title="고객 가능 시간 대신 적기"
      submitLabel="가능 시간 저장"
      isSending={write.isSending}
      isUnknown={write.isUnknown}
      error={saveError}
      attempt={attempt}
      onSubmit={submit}
      onClose={onClose}
    >
      <p className="text-caption text-ink-2">
        저장하면 지금 쓰고 있는 고객 가능 시간을 바꿉니다. 고객이 나중에 링크로 직접 답하면 고객의
        답을 씁니다.
      </p>
      <RadioGroup
        legend="들은 방법"
        name="availability-method"
        required
        value={form.contactMethod}
        options={METHOD_OPTIONS}
        error={errors.contactMethod}
        onValueChange={(contactMethod) => {
          setForm((current) => ({ ...current, contactMethod }));
          setErrors((current) => ({ ...current, contactMethod: undefined }));
        }}
      />
      <PastMomentFields
        legend="고객에게 들은 때"
        name="들은"
        date={form.heardDate}
        time={form.heardTime}
        error={errors.heardAt}
        onChange={(heardDate, heardTime) => {
          setForm((current) => ({ ...current, heardDate, heardTime }));
          setErrors((current) => ({ ...current, heardAt: undefined }));
        }}
      />
      <ul aria-label="고객이 가능한 시간" className="flex flex-col gap-3">
        {form.rows.map((row, index) => (
          <li key={row.id} className="flex flex-col gap-3 rounded-card-flat border border-line p-4">
            <DateTimeField
              label={`가능한 날짜 ${index + 1}`}
              kind="date"
              min={detail.periodStartDate}
              max={detail.periodEndDate}
              value={row.date}
              onValueChange={(date) => setRow(row.id, { date })}
            />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <DateTimeField
                label={`시작 시각 ${index + 1}`}
                kind="time"
                value={row.start}
                onValueChange={(start) => setRow(row.id, { start })}
              />
              <DateTimeField
                label={`종료 시각 ${index + 1}`}
                kind="time"
                value={row.end}
                onValueChange={(end) => setRow(row.id, { end })}
              />
            </div>
            {errors.rows[row.id] ? (
              <p role="alert" className="text-caption text-danger">
                {errors.rows[row.id]}
              </p>
            ) : null}
            {form.rows.length > 1 ? (
              <Button
                variant="ghost"
                size="sm"
                className="self-start"
                aria-label={`가능한 시간 ${index + 1} 지우기`}
                onClick={() =>
                  setForm((current) => ({
                    ...current,
                    rows: current.rows.filter((item) => item.id !== row.id),
                  }))
                }
              >
                지우기
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      <Button
        variant="outlined"
        size="sm"
        className="self-start"
        disabled={form.rows.length >= MAX_AVAILABILITY_SLOTS}
        onClick={() => {
          const id = nextId.current++;
          setForm((current) => ({
            ...current,
            rows: [...current.rows, { id, date: "", start: "", end: "" }],
          }));
        }}
      >
        시간 더 적기
      </Button>
    </WriteDialog>
  );
}

/**
 * 조율 버전을 함께 보내는 짧은 변경. 같은 요청을 다시 보내도 결과가 같아 결과를 모르면 최신 상태를 보고 다시 누르게 한다.
 */
export function describeVersionedFailure(error: unknown, fallback: string): string {
  return isWriteOutcomeUnknown(error)
    ? withWriteReference(
        "저장되었는지 확인하지 못했습니다. 최신 내용을 확인하고, 바뀌지 않았다면 다시 눌러 주세요.",
        error,
      )
    : describeStaffCoordinationError(error, fallback);
}

export function SkipDialog({
  detail,
  candidate,
  onClose,
  onSaved,
  onRefresh,
}: {
  detail: CoordinationDetail;
  candidate: Candidate;
  onClose: () => void;
  onSaved: () => void;
  onRefresh: () => void;
}) {
  const [reason, setReason] = useState("");
  const [fieldError, setFieldError] = useState<string>();
  const skip = useMutation({
    retry: false,
    mutationFn: () =>
      skipCandidate(detail.coordinationId, candidate.candidatePropertyId, reason, detail.version),
    onSuccess: onSaved,
    onError: onRefresh,
  });
  return (
    <WriteDialog
      title="이번 조율에서 건너뛰기"
      submitLabel="건너뛰기"
      isSending={skip.isPending}
      isUnknown={false}
      error={
        skip.isError
          ? describeVersionedFailure(skip.error, "매물을 건너뛰지 못했습니다.")
          : undefined
      }
      onSubmit={() => {
        if (reason === "") setFieldError("건너뛰는 이유를 선택해 주세요.");
        else skip.mutate();
      }}
      onClose={onClose}
    >
      <p className="text-caption text-ink-2">
        {objectParticle(candidate.propertyName)} 고객 링크와 일정 구성, 방문 신청에서 뺍니다. 남은
        매물이 모두 확정되어 있으면 조율이 확정 완료로 바뀌고, 그 뒤에는 되돌릴 수 없습니다.
      </p>
      <RadioGroup
        legend="건너뛰는 이유"
        name="skip-reason"
        required
        value={reason}
        options={SKIP_REASON_OPTIONS}
        error={fieldError}
        onValueChange={(value) => {
          setReason(value);
          setFieldError(undefined);
        }}
      />
    </WriteDialog>
  );
}

export function CompanionDialog({
  detail,
  onClose,
  onSaved,
  onRefresh,
}: {
  detail: CoordinationDetail;
  onClose: () => void;
  onSaved: () => void;
  onRefresh: () => void;
}) {
  const [picked, setPicked] = useState<PickedCustomer | null>(null);
  const [fieldError, setFieldError] = useState<string>();
  const add = useMutation({
    retry: false,
    mutationFn: (customerId: number) =>
      addCompanion(detail.coordinationId, customerId, detail.version),
    onSuccess: onSaved,
    onError: onRefresh,
  });
  return (
    <WriteDialog
      title="함께 볼 고객 추가"
      submitLabel="추가"
      isSending={add.isPending}
      isUnknown={false}
      error={
        add.isError
          ? describeVersionedFailure(add.error, "함께 볼 고객을 추가하지 못했습니다.")
          : undefined
      }
      onSubmit={() => {
        if (!picked) setFieldError("함께 볼 고객을 선택해 주세요.");
        else if (picked.customerId === detail.customerId) {
          setFieldError("이미 이 조율의 대표 고객입니다. 다른 고객을 선택해 주세요.");
        } else add.mutate(picked.customerId);
      }}
      onClose={onClose}
    >
      <p className="text-caption text-ink-2">
        이 고객의 다른 방문과 겹치지 않는지 함께 확인합니다. 링크는 대표 고객에게만 전달하고,
        승인자와 다른 사무소에는 함께 볼 고객이 보이지 않습니다.
      </p>
      <CustomerPicker
        value={picked}
        error={fieldError}
        onChange={(customer) => {
          setPicked(customer);
          setFieldError(undefined);
        }}
        onClear={() => setPicked(null)}
      />
    </WriteDialog>
  );
}
