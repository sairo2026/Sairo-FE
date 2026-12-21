"use client";

import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import type { GuestPrivacyIntakeResponse } from "@/lib/api/contracts/visit.schema";
import { ApiError } from "@/shared/api/client";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import { Modal } from "@/shared/components/ui/modal";
import { RadioGroup } from "@/shared/components/ui/select-field";
import { TextAreaField } from "@/shared/components/ui/textarea-field";
import { TextField } from "@/shared/components/ui/text-field";
import { describeApiError } from "@/shared/lib/error-copy";
import { formatSeoulDate, formatSeoulDateTime } from "@/shared/lib/format";
import { countCodePoints } from "@/shared/lib/format";
import { submitGuestPrivacyIntake } from "../api/guest-privacy.api";
import type { GuestRightsTarget } from "../api/guest-privacy.api";
import { useGuestConsentStatus } from "../hooks/guest-consent-queries";
import {
  CONSENT_WITHDRAWAL_UNAVAILABLE,
  GUEST_RECEIPT_COPY as RECEIPT_COPY,
  GUEST_RIGHTS_REQUEST_COPY as COPY,
  LINK_COMMON_COPY,
  linkRightsFooter,
} from "../model/legal-copy";
import type { LinkNoticeContext } from "../model/legal-copy";
import { GuestIntakeStatusLookup } from "./guest-intake-status";

const BASE_REQUEST_TYPES = [
  { value: "ACCESS", label: "열람" },
  { value: "CORRECTION", label: "정정" },
  { value: "DELETION", label: "삭제" },
  { value: "SUSPENSION", label: "처리정지" },
];
const CONSENT_WITHDRAWAL_TYPE = { value: "CONSENT_WITHDRAWAL", label: "동의 철회" };
const ROLES = [
  { value: "SELF", label: "본인" },
  { value: "AGENT", label: "대리인" },
];
const CHANNELS = [
  { value: "EMAIL", label: "이메일" },
  { value: "PHONE", label: "전화번호" },
];

const NOTE_MAX = 1000;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SENSITIVE_PATTERN = /\d{6}[-\s]?\d{7}/;

const MESSAGE_BY_CODE: Record<string, string> = {
  GUEST_CONTACT_INVALID: COPY.errors.contact,
  SENSITIVE_DATA_DETECTED: COPY.errors.sensitiveNumber,
  NOTICE_VERSION_CHANGED: LINK_COMMON_COPY.noticeChanged,
  PUBLIC_LINK_NOT_FOUND: "이 링크는 사용할 수 없습니다. 아래 연락처로 요청해 주세요.",
};

function describeError(error: unknown): string {
  if (error instanceof ApiError && error.status === 429) return COPY.errors.rateLimited;
  return describeApiError(
    error,
    "요청을 접수하지 못했습니다. 잠시 뒤에 다시 시도해 주세요.",
    MESSAGE_BY_CODE,
  );
}

export function isContactValid(channel: string, contact: string): boolean {
  const value = contact.trim();
  if (channel === "EMAIL") return EMAIL_PATTERN.test(value);
  const digits = value.replace(/\D/g, "");
  return /^[\d\-\s+]+$/.test(value) && digits.length >= 9 && digits.length <= 11;
}

/** 접수 직후 한 번만 보여 주는 확인 코드. 저장소·주소·로그에 남기지 않고 이 화면의 메모리에만 있다. */
function ReceiptCode({ code }: { code: string }) {
  const [copyState, setCopyState] = useState<"idle" | "done" | "failed">("idle");
  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopyState("done");
    } catch {
      setCopyState("failed");
    }
  }
  return (
    <div className="flex flex-col gap-2 rounded-control border border-line bg-surface px-4 py-3">
      <label htmlFor="guest-receipt-code" className="text-caption font-semibold text-ink">
        {RECEIPT_COPY.codeLabel}
      </label>
      <input
        id="guest-receipt-code"
        readOnly
        value={code}
        autoComplete="off"
        spellCheck={false}
        onFocus={(event) => event.currentTarget.select()}
        className="w-full rounded-control border border-line bg-white px-3.5 py-3 font-mono text-body text-ink"
      />
      <p className="text-caption text-ink-2">{RECEIPT_COPY.codeNotice}</p>
      <div className="flex items-center gap-3">
        <Button size="sm" variant="outlined" onClick={() => void copy()}>
          {RECEIPT_COPY.copy}
        </Button>
        <span role="status" className="text-caption text-ink-2">
          {copyState === "done"
            ? RECEIPT_COPY.copied
            : copyState === "failed"
              ? RECEIPT_COPY.copyFailed
              : ""}
        </span>
      </div>
    </div>
  );
}

function RequestForm({
  target,
  context,
  isWithdrawalOpen,
  onClose,
}: {
  target: GuestRightsTarget;
  context: LinkNoticeContext;
  /** 서버가 선택 동의 기능을 켠 경우에만 동의 철회 요청 종류를 고를 수 있다. */
  isWithdrawalOpen: boolean;
  onClose: () => void;
}) {
  const [requestType, setRequestType] = useState("ACCESS");
  const [isWithdrawalClosed, setIsWithdrawalClosed] = useState(false);
  const [view, setView] = useState<"form" | "lookup">("form");
  const [role, setRole] = useState("SELF");
  const [channel, setChannel] = useState("EMAIL");
  const [contact, setContact] = useState("");
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<GuestPrivacyIntakeResponse>();

  const mutation = useMutation({
    mutationFn: submitGuestPrivacyIntake,
    // 응답의 확인 코드를 쿼리 캐시에 남기지 않는다. 이 화면의 상태에만 둔다.
    gcTime: 0,
    onSuccess: (result) => setDone(result),
    onError: (caught) => {
      if (
        requestType === "CONSENT_WITHDRAWAL" &&
        caught instanceof ApiError &&
        caught.code === "FEATURE_NOT_OPEN"
      ) {
        setIsWithdrawalClosed(true);
        setRequestType("ACCESS");
        setError(CONSENT_WITHDRAWAL_UNAVAILABLE);
        return;
      }
      setError(describeError(caught));
    },
  });
  const requestTypes =
    isWithdrawalOpen && !isWithdrawalClosed
      ? [...BASE_REQUEST_TYPES, CONSENT_WITHDRAWAL_TYPE]
      : BASE_REQUEST_TYPES;

  function submit() {
    const next: Record<string, string> = {};
    if (!isContactValid(channel, contact)) next.contact = COPY.errors.contact;
    if (countCodePoints(note) > NOTE_MAX)
      next.note = `요청 내용은 ${NOTE_MAX}자까지 입력할 수 있습니다.`;
    else if (SENSITIVE_PATTERN.test(note)) next.note = COPY.errors.sensitiveNumber;
    setErrors(next);
    setError(undefined);
    if (Object.keys(next).length > 0) return;
    mutation.mutate({
      target,
      input: {
        requestType,
        requesterRole: role,
        contactChannel: channel,
        contact: contact.trim(),
        requestNote: note.trim() === "" ? null : note.trim(),
      },
    });
  }

  if (view === "lookup") {
    return (
      <GuestIntakeStatusLookup initialCode={done?.receiptCode} onBack={() => setView("form")} />
    );
  }

  if (done) {
    const receiptCode = done.receiptCode;
    return (
      <div className="flex flex-col gap-4">
        <FormNotice>
          {receiptCode
            ? COPY.receivedWithCode(
                formatSeoulDateTime(done.receivedAt),
                formatSeoulDate(done.resultDueAt),
              )
            : COPY.received}
        </FormNotice>
        {receiptCode ? null : (
          <dl className="flex flex-col gap-1 text-caption text-ink-2">
            <div className="flex gap-2">
              <dt className="font-semibold">{COPY.receivedAtLabel}</dt>
              <dd>{formatSeoulDateTime(done.receivedAt)}</dd>
            </div>
            <div className="flex gap-2">
              <dt className="font-semibold">{COPY.requestTypeLabel}</dt>
              <dd>
                {[...BASE_REQUEST_TYPES, CONSENT_WITHDRAWAL_TYPE].find(
                  (type) => type.value === requestType,
                )?.label ?? requestType}
              </dd>
            </div>
            <div className="flex gap-2">
              <dt className="font-semibold">{COPY.resultTargetLabel}</dt>
              <dd>{formatSeoulDate(done.resultDueAt)}</dd>
            </div>
          </dl>
        )}
        {receiptCode ? <ReceiptCode code={receiptCode} /> : null}
        {receiptCode && done.receiptExpiresAt ? (
          <p className="text-caption text-ink-2">
            확인 코드 사용 기한 {formatSeoulDateTime(done.receiptExpiresAt)}
          </p>
        ) : null}
        <p className="text-caption text-ink-2">
          결과는 {done.maskedContact}({done.contactChannel === "EMAIL" ? "이메일" : "전화번호"})로
          알려 드립니다.
        </p>
        <div className="flex gap-3">
          {receiptCode ? (
            <Button variant="outlined" onClick={() => setView("lookup")}>
              {RECEIPT_COPY.checkStatus}
            </Button>
          ) : null}
          <Button onClick={onClose}>닫기</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-caption text-ink-2">{COPY.description(context)}</p>
      <RadioGroup
        legend="요청 종류"
        name="guest-request-type"
        value={requestType}
        options={requestTypes}
        onValueChange={setRequestType}
      />
      <RadioGroup
        legend="요청자 구분"
        name="guest-request-role"
        value={role}
        options={ROLES}
        onValueChange={setRole}
      />
      {role === "AGENT" ? <p className="text-caption text-ink-2">{COPY.agentGuide}</p> : null}
      <RadioGroup
        legend="연락 방법"
        name="guest-request-channel"
        value={channel}
        options={CHANNELS}
        onValueChange={(value) => {
          setChannel(value);
          setErrors((current) => ({ ...current, contact: "" }));
        }}
      />
      <TextField
        label={channel === "EMAIL" ? "이메일" : "전화번호"}
        kind={channel === "EMAIL" ? "text" : "tel"}
        value={contact}
        onValueChange={(value) => {
          setContact(value);
          setErrors((current) => ({ ...current, contact: "" }));
        }}
        error={errors.contact || undefined}
        autoComplete="off"
        required
      />
      <TextAreaField
        label="요청 내용 (선택)"
        value={note}
        onValueChange={(value) => {
          setNote(value);
          setErrors((current) => ({ ...current, note: "" }));
        }}
        error={errors.note || undefined}
        rows={4}
      />
      <p className="text-caption text-ink-2">{COPY.inputGuide}</p>
      <p className="text-caption text-ink-2">{linkRightsFooter(context)}</p>
      {error ? <FormAlert>{error}</FormAlert> : null}
      <div className="flex flex-wrap gap-3">
        <Button isLoading={mutation.isPending} onClick={submit}>
          요청 접수
        </Button>
        {isWithdrawalOpen ? (
          <Button variant="outlined" onClick={() => setView("lookup")}>
            {RECEIPT_COPY.lookupOpen}
          </Button>
        ) : null}
        <Button variant="cancel" onClick={onClose}>
          닫기
        </Button>
      </div>
    </div>
  );
}

export function GuestRightsRequestButton({
  target,
  context,
}: {
  target: GuestRightsTarget;
  context: LinkNoticeContext;
}) {
  const [isOpen, setIsOpen] = useState(false);
  // 선택 동의 기능이 켜졌는지는 고객 링크에서만 알 수 있다. 모르면 동의 철회 선택지와 상태 조회를 숨긴다.
  const consent = useGuestConsentStatus(target.kind === "CUSTOMER" ? target.token : null);
  const isWithdrawalOpen = consent.data?.enabled === true;
  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        className="font-semibold text-primary underline clickable-link"
      >
        {LINK_COMMON_COPY.rightsRequestLabel}
      </button>
      <Modal isOpen={isOpen} title={COPY.title} size="wide" onClose={() => setIsOpen(false)}>
        {isOpen ? (
          <RequestForm
            target={target}
            context={context}
            isWithdrawalOpen={isWithdrawalOpen}
            onClose={() => setIsOpen(false)}
          />
        ) : null}
      </Modal>
    </>
  );
}
