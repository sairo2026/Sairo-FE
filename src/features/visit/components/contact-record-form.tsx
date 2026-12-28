"use client";

import { SearchableChoiceField } from "@/shared/components/ui/member-select-field";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { VisitCoordinationDetailResponse } from "@/lib/api/contracts/visit.schema";
import {
  CONTACT_MEMO_MAX_LENGTH,
  CONTACT_METHODS,
  CONTACT_PARTIES,
  CONTACT_RECORD_KINDS,
} from "@/lib/api/contracts/visit-contact.schema";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { describeWriteOutcomeUnknown, isWriteOutcomeUnknown } from "@/shared/lib/write-outcome";
import { Button } from "@/shared/components/ui/button";
import { DateTimeField } from "@/shared/components/ui/date-time-field";
import { FieldLabel } from "@/shared/components/ui/field-label";
import { Modal } from "@/shared/components/ui/modal";
import { Checkbox, RadioGroup } from "@/shared/components/ui/select-field";
import { TextAreaField } from "@/shared/components/ui/textarea-field";
import { createContactRecord } from "../api/contact-record.api";
import { contactRecordKeys } from "../hooks/contact-record-queries";
import { visitKeys } from "../hooks/visit-queries";
import {
  CONTACT_CONSENT_NOTICE,
  CONTACT_KIND_LABEL,
  CONTACT_MEMO_NOTICE,
  CONTACT_METHOD_LABEL,
  CONTACT_PARTY_LABEL,
  CONTACT_RECORD_NOTICE,
  CONTACT_VISIT_RANGE_NOTICE,
  EMPTY_CONTACT_FORM,
  buildContactRequest,
  contactFieldErrors,
  contactVisitDateRange,
  describeContactSaveError,
  validateContactForm,
} from "../model/contact-record";
import type {
  ContactFieldKey,
  ContactFormErrors,
  ContactFormValues,
} from "../model/contact-record";
import { isApiCode } from "../model/messages";
import { todayKst } from "../model/time";
import { LISTING_CLOSED_LABEL, isListingClosed } from "./listing-closed";

type Detail = VisitCoordinationDetailResponse;

const KIND_OPTIONS = CONTACT_RECORD_KINDS.map((value) => ({
  value,
  label: CONTACT_KIND_LABEL[value],
}));
const PARTY_OPTIONS = CONTACT_PARTIES.map((value) => ({
  value,
  label: CONTACT_PARTY_LABEL[value],
}));
const METHOD_OPTIONS = CONTACT_METHODS.map((value) => ({
  value,
  label: CONTACT_METHOD_LABEL[value],
}));

/** 날짜와 시각 입력 두 칸을 한 묶음으로 읽히게 하고 오류는 묶음 아래 한 곳에 보인다. */
function DateTimeGroup({
  legend,
  hint,
  error,
  children,
}: {
  legend: string;
  hint?: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-2" aria-invalid={error ? true : undefined}>
      <FieldLabel as="legend" required>
        {legend}
      </FieldLabel>
      {hint ? <p className="-mt-1 text-caption text-ink-2">{hint}</p> : null}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">{children}</div>
      {error ? (
        <p role="alert" className="text-caption text-danger">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}

/** 방문 연락 기록을 남기는 대화상자. 열릴 때마다 새 입력으로 시작하도록 부모가 열린 동안에만 그린다. */
export function ContactRecordFormModal({
  detail,
  onClose,
  onSaved,
  onUnconfirmed,
}: {
  detail: Detail;
  onClose: () => void;
  onSaved: () => void;
  onUnconfirmed?: () => void;
}) {
  const queryClient = useQueryClient();
  const [values, setValues] = useState<ContactFormValues>(EMPTY_CONTACT_FORM);
  const [errors, setErrors] = useState<ContactFormErrors>({});
  const [saveError, setSaveError] = useState<string>();
  // 응답을 받지 못해 서버가 기록을 남겼는지 모르는 상태. 같은 내용을 다시 저장하면 기록이 중복될 수 있다.
  const [isUnconfirmed, setIsUnconfirmed] = useState(false);
  // 저장 요청이 나간 뒤 응답이 끝날 때까지 참이다. ref는 같은 순간의 닫기·재입력을 바로 막고, 상태는 버튼 표시에 쓴다.
  const saving = useRef(false);
  const [isSaving, setIsSaving] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [openedAt] = useState(() => Date.now());
  const bodyRef = useRef<HTMLDivElement>(null);
  const range = contactVisitDateRange(openedAt);

  const mutation = useMutation({
    // 연락 기록은 같은 요청을 알아보는 키가 없어 자동으로 다시 보내면 기록이 하나 더 남는다.
    retry: false,
    mutationFn: () => createContactRecord(detail.coordinationId, buildContactRequest(values)),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: contactRecordKeys.list(detail.coordinationId),
      });
      onSaved();
    },
    onError: async (caught) => {
      if (isWriteOutcomeUnknown(caught)) {
        // 서버가 거절한 것이 아니라 결과를 모르는 실패다. 기록 목록을 먼저 새로 받아 두고 확인하게 한다.
        setErrors({});
        const queryKey = contactRecordKeys.list(detail.coordinationId);
        await queryClient.cancelQueries({ queryKey });
        setIsUnconfirmed(true);
        onUnconfirmed?.();
        setSaveError(describeWriteOutcomeUnknown("연락 기록 목록", caught));
        // 목록 조회를 기다리지 않는다. 조회가 느려도 안내를 읽은 사용자가 창을 닫을 수 있어야 한다.
        void queryClient.invalidateQueries({ queryKey });
        return;
      }
      setErrors(contactFieldErrors(caught));
      setSaveError(describeContactSaveError(caught));
      // 이미 취소된 조율이면 상세를 새로 불러와 추가 버튼이 사라지게 한다.
      if (isApiCode(caught, "INVALID_TRANSITION")) {
        void queryClient.invalidateQueries({ queryKey: visitKeys.all });
      }
    },
    onSettled: () => {
      saving.current = false;
      setIsSaving(false);
    },
  });

  // 검증이나 저장에 실패하면 가장 먼저 틀린 칸으로 시선을 옮긴다. 모바일에서는 대화상자 본문이 길어 오류가 화면 밖에 있을 수 있다.
  useEffect(() => {
    if (attempt === 0) return;
    const target = bodyRef.current?.querySelector<HTMLElement>(
      '[aria-invalid="true"], [role="alert"]',
    );
    if (!target) return;
    if (
      target instanceof HTMLInputElement ||
      target instanceof HTMLSelectElement ||
      target instanceof HTMLTextAreaElement
    ) {
      target.focus();
    } else {
      target.scrollIntoView?.({ block: "center" });
    }
  }, [attempt]);

  function update<K extends keyof ContactFormValues>(
    key: K,
    value: ContactFormValues[K],
    clears: ContactFieldKey,
  ) {
    setValues((current) => ({ ...current, [key]: value }));
    setErrors((current) => {
      if (!(clears in current)) return current;
      const next = { ...current };
      delete next[clears];
      return next;
    });
  }

  function toggleOutside(checked: boolean) {
    // 체크를 풀면 동의 입력을 비워 두어 이전에 적은 값이 본문에 섞이지 않게 한다.
    setValues((current) => ({
      ...current,
      outsideApprovedTime: checked,
      ...(checked ? {} : { consentMethod: "", consentDate: "", consentTime: "" }),
    }));
    setErrors((current) => {
      const next = { ...current };
      delete next.outsideApprovedTime;
      if (!checked) {
        delete next.approverConsentMethod;
        delete next.approverConsentedAt;
      }
      return next;
    });
  }

  function closeUnlessSaving() {
    if (!saving.current) onClose();
  }

  function submit() {
    if (saving.current || isUnconfirmed) return;
    const found = validateContactForm(values, Date.now());
    setErrors(found);
    setSaveError(undefined);
    setIsUnconfirmed(false);
    if (Object.keys(found).length > 0) {
      setAttempt((current) => current + 1);
      return;
    }
    saving.current = true;
    setIsSaving(true);
    mutation.mutate(undefined, { onError: () => setAttempt((current) => current + 1) });
  }

  const propertyOptions = [
    { value: "", label: "선택 안 함" },
    ...detail.candidateProperties.map((candidate) => ({
      value: String(candidate.propertyId),
      label: isListingClosed(candidate)
        ? `${candidate.propertyName} · ${LISTING_CLOSED_LABEL}`
        : candidate.propertyName,
    })),
  ];
  const today = todayKst(new Date(openedAt));

  return (
    <Modal
      isOpen
      size="form"
      title="방문 연락 기록 남기기"
      compactTitleGap
      // 저장 응답을 기다리는 동안에는 닫지 못하게 한다. 닫고 다시 열면 앞선 요청이 끝나기 전에 같은 기록을 또 보낼 수 있다.
      onClose={closeUnlessSaving}
      footer={
        <>
          <Button variant="cancel" onClick={closeUnlessSaving} disabled={isSaving}>
            취소
          </Button>
          <Button
            guardDoubleClick
            disabled={isUnconfirmed}
            isLoading={mutation.isPending}
            onClick={submit}
          >
            연락 기록 저장
          </Button>
        </>
      }
    >
      <div ref={bodyRef} className="flex flex-col gap-6 pb-2">
        <p className="rounded-control bg-primary-soft px-4 py-3 text-caption text-ink-2">
          {CONTACT_RECORD_NOTICE}
        </p>
        <RadioGroup
          legend="방문 종류"
          name="contact-record-kind"
          required
          value={values.recordKind}
          options={KIND_OPTIONS}
          error={errors.recordKind}
          onValueChange={(value) => update("recordKind", value, "recordKind")}
        />
        <RadioGroup
          legend="연락한 상대"
          name="contact-record-party"
          required
          value={values.contactParty}
          options={PARTY_OPTIONS}
          error={errors.contactParty}
          onValueChange={(value) => update("contactParty", value, "contactParty")}
        />
        <RadioGroup
          legend="연락 방법"
          name="contact-record-method"
          required
          value={values.contactMethod}
          options={METHOD_OPTIONS}
          error={errors.contactMethod}
          onValueChange={(value) => update("contactMethod", value, "contactMethod")}
        />
        <DateTimeGroup
          legend="방문 예정 일시"
          hint={CONTACT_VISIT_RANGE_NOTICE}
          error={errors.visitStartsAt}
        >
          <DateTimeField
            label="방문 예정 날짜"
            kind="date"
            min={range.min}
            max={range.max}
            value={values.visitDate}
            onValueChange={(value) => update("visitDate", value, "visitStartsAt")}
          />
          <DateTimeField
            label="방문 예정 시각"
            kind="time"
            value={values.visitTime}
            onValueChange={(value) => update("visitTime", value, "visitStartsAt")}
          />
        </DateTimeGroup>
        <SearchableChoiceField
          kind="property"
          label="방문할 매물 (선택)"
          value={values.propertyId}
          options={propertyOptions}
          error={errors.propertyId}
          onValueChange={(value) => update("propertyId", value, "propertyId")}
        />
        <div className="flex flex-col gap-2">
          <Checkbox
            label="승인자가 가능하다고 한 시간 밖입니다"
            checked={values.outsideApprovedTime}
            isInvalid={Boolean(errors.outsideApprovedTime)}
            aria-describedby="contact-record-consent-notice"
            onCheckedChange={toggleOutside}
          />
          <p id="contact-record-consent-notice" className="text-caption text-ink-2">
            {CONTACT_CONSENT_NOTICE}
          </p>
          {errors.outsideApprovedTime ? (
            <p role="alert" className="text-caption text-danger">
              {errors.outsideApprovedTime}
            </p>
          ) : null}
        </div>
        {values.outsideApprovedTime ? (
          <div className="flex flex-col gap-6 rounded-card-flat border border-line p-4">
            <RadioGroup
              legend="승인자 동의 방법"
              name="contact-record-consent-method"
              required
              value={values.consentMethod}
              options={METHOD_OPTIONS}
              error={errors.approverConsentMethod}
              onValueChange={(value) => update("consentMethod", value, "approverConsentMethod")}
            />
            <DateTimeGroup
              legend="동의 받은 일시"
              hint="지금보다 뒤의 일시는 입력할 수 없습니다."
              error={errors.approverConsentedAt}
            >
              <DateTimeField
                label="동의 받은 날짜"
                kind="date"
                max={today}
                value={values.consentDate}
                onValueChange={(value) => update("consentDate", value, "approverConsentedAt")}
              />
              <DateTimeField
                label="동의 받은 시각"
                kind="time"
                value={values.consentTime}
                onValueChange={(value) => update("consentTime", value, "approverConsentedAt")}
              />
            </DateTimeGroup>
          </div>
        ) : null}
        <div className="flex flex-col gap-1">
          <TextAreaField
            label="메모 (선택)"
            rows={3}
            maxLength={CONTACT_MEMO_MAX_LENGTH}
            value={values.memo}
            hint={CONTACT_MEMO_NOTICE}
            error={errors.memo}
            onValueChange={(value) => update("memo", value, "memo")}
          />
          <p className="text-right text-caption text-ink-2" aria-live="polite">
            {values.memo.length}/{CONTACT_MEMO_MAX_LENGTH}자
          </p>
        </div>
        {saveError ? <FormAlert>{saveError}</FormAlert> : null}
        {isUnconfirmed ? (
          <div>
            <Button variant="outlined" size="sm" onClick={closeUnlessSaving} disabled={isSaving}>
              목록에서 확인하기
            </Button>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
