import { ApiError } from "@/shared/api/client";
import { describeFieldError } from "@/shared/lib/error-copy";
import {
  CONTACT_MEMO_MAX_LENGTH,
  type ContactMethod,
  type ContactParty,
  type ContactRecordKind,
  type VisitContactRecordCreateRequest,
} from "@/lib/api/contracts/visit-contact.schema";
import { describeVisitError, isApiCode } from "./messages";
import { addDays, toKstIso, todayKst } from "./time";

const MS_DAY = 86_400_000;

/** 방문 예정 일시로 남길 수 있는 범위. 지금부터 7일 전 ~ 30일 뒤다. */
export const CONTACT_VISIT_PAST_DAYS = 7;
export const CONTACT_VISIT_FUTURE_DAYS = 30;

export const CONTACT_KIND_LABEL: Record<ContactRecordKind, string> = {
  EMERGENCY: "긴급 방문",
  WALK_IN: "예약 없는 방문",
  PHONE_AGREED: "전화로 합의한 방문",
};

export const CONTACT_PARTY_LABEL: Record<ContactParty, string> = {
  APPROVER: "승인자",
  CUSTOMER: "고객",
  BOTH: "둘 다",
};

export const CONTACT_METHOD_LABEL: Record<ContactMethod, string> = {
  PHONE: "전화",
  IN_PERSON: "직접 만남",
  MESSAGE: "문자 메시지",
};

export const CONTACT_RECORD_NOTICE = "이 기록은 일정을 바꾸지 않고 남기기만 합니다.";
export const CONTACT_CONSENT_NOTICE =
  "승인자가 거절한 시간대에 방문하려면 승인자에게 동의를 받은 방법과 시각을 남겨야 합니다.";
export const CONTACT_MEMO_NOTICE = "메모에는 전화번호를 적지 마세요.";
export const CONTACT_CANCELLED_NOTICE = "취소된 조율에는 기록을 남길 수 없습니다.";
export const CONTACT_VISIT_RANGE_NOTICE = `방문 예정 일시는 지금부터 ${CONTACT_VISIT_PAST_DAYS}일 전 ~ ${CONTACT_VISIT_FUTURE_DAYS}일 이내만 입력할 수 있습니다.`;

export type ContactFormValues = {
  recordKind: string;
  contactParty: string;
  contactMethod: string;
  visitDate: string;
  visitTime: string;
  propertyId: string;
  outsideApprovedTime: boolean;
  consentMethod: string;
  consentDate: string;
  consentTime: string;
  memo: string;
};

export const EMPTY_CONTACT_FORM: ContactFormValues = {
  recordKind: "",
  contactParty: "",
  contactMethod: "",
  visitDate: "",
  visitTime: "",
  propertyId: "",
  outsideApprovedTime: false,
  consentMethod: "",
  consentDate: "",
  consentTime: "",
  memo: "",
};

/** 서버 요청 필드 이름과 같은 키로 오류를 들고 있어 서버 필드 오류와 같은 자리에 붙는다. */
export type ContactFieldKey =
  | "recordKind"
  | "contactParty"
  | "contactMethod"
  | "visitStartsAt"
  | "propertyId"
  | "outsideApprovedTime"
  | "approverConsentMethod"
  | "approverConsentedAt"
  | "memo";

export type ContactFormErrors = Partial<Record<ContactFieldKey, string>>;

const VISIT_RANGE_ERROR = `방문 예정 일시는 지금부터 ${CONTACT_VISIT_PAST_DAYS}일 전 ~ ${CONTACT_VISIT_FUTURE_DAYS}일 이내로 입력해 주세요.`;
const CONSENT_FUTURE_ERROR = "동의 받은 일시는 지금보다 뒤일 수 없습니다.";

/** 날짜 입력 칸의 선택 가능 범위. 서울 날짜 기준이다. */
export function contactVisitDateRange(now: number): { min: string; max: string } {
  return {
    min: todayKst(new Date(now - CONTACT_VISIT_PAST_DAYS * MS_DAY)),
    max: addDays(todayKst(new Date(now)), CONTACT_VISIT_FUTURE_DAYS),
  };
}

function toMs(date: string, time: string): number {
  return Date.parse(toKstIso(date, time));
}

/** 입력 전 검증. 서버가 다시 검증하지만 사용자가 입력 칸 옆에서 바로 고칠 수 있게 같은 규칙을 먼저 적용한다. */
export function validateContactForm(values: ContactFormValues, now: number): ContactFormErrors {
  const errors: ContactFormErrors = {};
  if (values.recordKind === "") errors.recordKind = "방문 종류를 선택해 주세요.";
  if (values.contactParty === "") errors.contactParty = "연락한 상대를 선택해 주세요.";
  if (values.contactMethod === "") errors.contactMethod = "연락 방법을 선택해 주세요.";

  const visitMs =
    values.visitDate && values.visitTime ? toMs(values.visitDate, values.visitTime) : NaN;
  if (Number.isNaN(visitMs)) {
    errors.visitStartsAt = "방문 예정 날짜와 시각을 입력해 주세요.";
  } else if (
    visitMs < now - CONTACT_VISIT_PAST_DAYS * MS_DAY ||
    visitMs > now + CONTACT_VISIT_FUTURE_DAYS * MS_DAY
  ) {
    errors.visitStartsAt = VISIT_RANGE_ERROR;
  }

  if (values.outsideApprovedTime) {
    if (values.consentMethod === "") {
      errors.approverConsentMethod = "승인자에게 동의를 받은 방법을 선택해 주세요.";
    }
    const consentMs =
      values.consentDate && values.consentTime ? toMs(values.consentDate, values.consentTime) : NaN;
    if (Number.isNaN(consentMs)) {
      errors.approverConsentedAt = "동의를 받은 날짜와 시각을 입력해 주세요.";
    } else if (consentMs > now) {
      errors.approverConsentedAt = CONSENT_FUTURE_ERROR;
    }
  }

  if (values.memo.length > CONTACT_MEMO_MAX_LENGTH) {
    errors.memo = `메모는 ${CONTACT_MEMO_MAX_LENGTH}자 이내로 적어 주세요.`;
  }
  return errors;
}

/**
 * 검증을 통과한 입력으로 요청 본문을 만든다.
 * outsideApprovedTime은 항상 보내고, 시간 밖이 아니면 동의 정보는 남아 있어도 보내지 않는다.
 */
export function buildContactRequest(values: ContactFormValues): VisitContactRecordCreateRequest {
  const memo = values.memo.trim();
  return {
    recordKind: values.recordKind as ContactRecordKind,
    contactParty: values.contactParty as ContactParty,
    contactMethod: values.contactMethod as ContactMethod,
    visitStartsAt: toKstIso(values.visitDate, values.visitTime),
    outsideApprovedTime: values.outsideApprovedTime,
    ...(values.outsideApprovedTime
      ? {
          approverConsentMethod: values.consentMethod as ContactMethod,
          approverConsentedAt: toKstIso(values.consentDate, values.consentTime),
        }
      : {}),
    ...(values.propertyId === "" ? {} : { propertyId: Number(values.propertyId) }),
    ...(memo === "" ? {} : { memo }),
  };
}

/** 이 기능에서만 쓰는 필드 오류 문구. 전역 사전에는 다른 화면과 겹치는 항목 이름을 넣지 않는다. */
const FIELD_COPY: Record<string, string> = {
  "recordKind.REQUIRED": "방문 종류를 선택해 주세요.",
  "contactParty.REQUIRED": "연락한 상대를 선택해 주세요.",
  "contactMethod.REQUIRED": "연락 방법을 선택해 주세요.",
  "visitStartsAt.REQUIRED": "방문 예정 날짜와 시각을 입력해 주세요.",
  "visitStartsAt.OUT_OF_RANGE": VISIT_RANGE_ERROR,
  "outsideApprovedTime.REQUIRED": "승인자가 가능하다고 한 시간 밖인지 확인해 주세요.",
  "approverConsentMethod.REQUIRED": "승인자에게 동의를 받은 방법을 선택해 주세요.",
  "approverConsentedAt.REQUIRED": "동의를 받은 날짜와 시각을 입력해 주세요.",
  "approverConsentedAt.OUT_OF_RANGE": CONSENT_FUTURE_ERROR,
  "propertyId.INVALID_VALUE": "이 조율의 후보 매물만 고를 수 있습니다. 매물을 다시 선택해 주세요.",
  "memo.INVALID_VALUE":
    "메모에 전화번호가 들어 있는 것 같습니다. 전화번호를 지우고 다시 저장해 주세요.",
  "memo.TOO_LONG": `메모는 ${CONTACT_MEMO_MAX_LENGTH}자 이내로 적어 주세요.`,
};

const FIELD_KEYS: readonly ContactFieldKey[] = [
  "recordKind",
  "contactParty",
  "contactMethod",
  "visitStartsAt",
  "propertyId",
  "outsideApprovedTime",
  "approverConsentMethod",
  "approverConsentedAt",
  "memo",
];

/** 서버 필드 오류를 입력 칸에 붙일 문구로 바꾼다. 화면에 없는 필드의 오류는 담지 않는다. */
export function contactFieldErrors(error: unknown): ContactFormErrors {
  const result: ContactFormErrors = {};
  if (!(error instanceof ApiError) || !error.fieldErrors) return result;
  for (const item of error.fieldErrors) {
    const key = FIELD_KEYS.find((candidate) => candidate === item.field);
    if (!key || key in result) continue;
    result[key] = FIELD_COPY[`${item.field}.${item.code}`] ?? describeFieldError(item);
  }
  return result;
}

/** 저장 실패 안내. 취소된 조율(409)은 이 기능에 맞는 문구로, 나머지는 방문 조율의 기존 오류 문구를 쓴다. */
export function describeContactSaveError(error: unknown): string {
  if (isApiCode(error, "INVALID_TRANSITION")) {
    return `${CONTACT_CANCELLED_NOTICE} 화면을 새로 고쳐 현재 상태를 확인해 주세요.`;
  }
  if (isApiCode(error, "INVALID_REQUEST")) {
    return "입력한 내용을 확인해 주세요. 표시된 항목을 고친 뒤 다시 저장해 주세요.";
  }
  return describeVisitError(error, "방문 연락 기록을 저장하지 못했습니다.");
}
