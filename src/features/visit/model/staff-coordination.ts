import {
  CONTACT_MEMO_MAX_LENGTH,
  CONTACT_METHODS,
  CONTACT_RECORD_KINDS,
} from "@/lib/api/contracts/visit-contact.schema";
import { fieldErrorMap } from "@/shared/lib/api-messages";
import type { CoordinationDetail } from "../api/coordination-wire";
import type {
  CustomerAvailabilityRequest,
  PhoneConfirmationRequest,
} from "../api/staff-coordination.api";
import { CONTACT_KIND_LABEL, CONTACT_METHOD_LABEL } from "./contact-record";
import { describeVisitError, isApiCode, violatedRuleCodes } from "./messages";
import { kstParts, toKstIso } from "./time";

type Candidate = CoordinationDetail["candidateProperties"][number];

export const STEP_MINUTES = 5;
export const MAX_AVAILABILITY_SLOTS = 50;
export const MAX_COMPANIONS = 5;
const MAX_VISIT_MINUTES = 240;
const CONSENT_PAST_MS = 7 * 86_400_000;
const START_GRACE_MS = STEP_MINUTES * 60_000;

export const METHOD_OPTIONS = CONTACT_METHODS.map((value) => ({
  value,
  label: CONTACT_METHOD_LABEL[value],
}));
export const KIND_OPTIONS = CONTACT_RECORD_KINDS.map((value) => ({
  value,
  label: CONTACT_KIND_LABEL[value],
}));

export const SKIP_REASON_LABEL: Record<string, string> = {
  CUSTOMER_DECLINED: "고객이 보지 않기로 함",
  APPROVER_UNAVAILABLE: "승인자와 시간이 맞지 않음",
  PROPERTY_UNAVAILABLE: "지금 볼 수 없는 매물",
  OTHER: "그 밖의 이유",
};
export const SKIP_REASON_OPTIONS = Object.entries(SKIP_REASON_LABEL).map(([value, label]) => ({
  value,
  label,
}));

/** 전화 확정과 건너뛰기를 할 수 있는 조율 상태. */
const OPEN = ["TIME_COLLECTING", "COORDINATABLE", "FINAL_CONFIRMATION_REQUIRED", "APPLYING"];
const FINISHED = ["CANCELLED", "VISIT_COMPLETED", "VISIT_INCOMPLETE"];
const ACCEPTS_CUSTOMER_TIME = [
  "TIME_COLLECTING",
  "COORDINATABLE",
  "FINAL_CONFIRMATION_REQUIRED",
  "RESCHEDULE_REQUIRED",
];

export const isOpenForStaff = (status: string) => OPEN.includes(status);
export const isFinished = (status: string) => FINISHED.includes(status);
export const acceptsCustomerTime = (status: string) => ACCEPTS_CUSTOMER_TIME.includes(status);

/** 건너뛰기 여부를 알려 주는 서버에만 전화 조율 기능이 있다. 이전 서버에는 묻지 않는다. */
export function knowsStaffCoordination(detail: CoordinationDetail): boolean {
  return detail.candidateProperties.some((candidate) => candidate.skipped !== undefined);
}

export function scheduledItemOf(detail: CoordinationDetail, candidate: Candidate) {
  return (detail.scheduleItems ?? []).find(
    (item) =>
      item.candidatePropertyId === candidate.candidatePropertyId &&
      item.result === "SCHEDULED" &&
      item.scheduledStartAt !== null,
  );
}

export function addMinutes(iso: string, minutes: number): string {
  const { date, time } = kstParts(new Date(Date.parse(iso) + minutes * 60_000).toISOString());
  return toKstIso(date, time);
}

/** 지금 시각을 서울 기준 날짜와 시각으로 돌려준다. stepped면 5분 단위로 내린다. */
export function nowParts(now: number, stepped = false): { date: string; time: string } {
  const step = STEP_MINUTES * 60_000;
  return kstParts(new Date(stepped ? Math.floor(now / step) * step : now).toISOString());
}

/** 고객이 답한 가능 시간 하나가 방문 시간을 모두 덮는지. */
export function isInsideCustomerTime(
  detail: Pick<CoordinationDetail, "customerTimeSlots">,
  startAt: string,
  endAt: string,
): boolean {
  return detail.customerTimeSlots.some(
    (slot) =>
      Date.parse(slot.startsAt) <= Date.parse(startAt) &&
      Date.parse(slot.endsAt) >= Date.parse(endAt),
  );
}

function isStepped(time: string): boolean {
  return Number(time.slice(3, 5)) % STEP_MINUTES === 0;
}

function pastTimeError(date: string, time: string, now: number): string | undefined {
  if (!date || !time) return "날짜와 시각을 입력해 주세요.";
  const at = Date.parse(toKstIso(date, time));
  if (Number.isNaN(at)) return "날짜와 시각을 입력해 주세요.";
  if (at > now) return "지금보다 뒤의 시각은 입력할 수 없습니다.";
  if (at < now - CONSENT_PAST_MS) return "최근 7일 안의 시각을 입력해 주세요.";
  return undefined;
}

const PERIOD_ERROR = "조율의 방문 가능 기간 안에서 정해 주세요.";

function isInPeriod(detail: CoordinationDetail, startAt: string, endAt: string): boolean {
  return (
    Date.parse(startAt) >= Date.parse(toKstIso(detail.periodStartDate, "00:00")) &&
    Date.parse(endAt) <= Date.parse(toKstIso(detail.periodEndDate, "00:00")) + 86_400_000
  );
}

export type PhoneConfirmForm = {
  recordKind: string;
  date: string;
  time: string;
  minutes: string;
  approverMethod: string;
  approverDate: string;
  approverTime: string;
  outsideApprovedTime: boolean;
  customerConfirmed: boolean;
  customerMethod: string;
  customerDate: string;
  customerTime: string;
  memo: string;
};

export type PhoneConfirmErrors = Partial<
  Record<
    | "recordKind"
    | "startAt"
    | "endAt"
    | "approverConsentMethod"
    | "approverConsentedAt"
    | "customerConsent"
    | "customerConsentMethod"
    | "customerConsentedAt"
    | "memo",
    string
  >
>;

export function emptyPhoneConfirmForm(candidate: Candidate): PhoneConfirmForm {
  return {
    recordKind: "PHONE_AGREED",
    date: "",
    time: "",
    minutes: String(candidate.visitDurationMinutes),
    approverMethod: "",
    approverDate: "",
    approverTime: "",
    outsideApprovedTime: false,
    customerConfirmed: false,
    customerMethod: "",
    customerDate: "",
    customerTime: "",
    memo: "",
  };
}

const CUSTOMER_CONSENT_ERROR =
  "고객이 답한 가능 시간 밖이거나 답한 시간이 없습니다. 고객에게 확인한 방법과 시각을 남겨 주세요.";

export function phoneConfirmRange(form: PhoneConfirmForm): { startAt: string; endAt: string } {
  const startAt = toKstIso(form.date, form.time);
  return { startAt, endAt: addMinutes(startAt, Number(form.minutes)) };
}

/** 서버가 다시 검사한다. 여기서는 입력 칸 옆에서 바로 고칠 수 있는 것만 먼저 알려 준다. */
export function validatePhoneConfirm(
  form: PhoneConfirmForm,
  detail: CoordinationDetail,
  now: number,
): PhoneConfirmErrors {
  const errors: PhoneConfirmErrors = {};
  if (form.recordKind === "") errors.recordKind = "방문 종류를 선택해 주세요.";
  const minutes = Number(form.minutes);
  const isMinutesValid =
    Number.isInteger(minutes) &&
    minutes >= STEP_MINUTES &&
    minutes <= MAX_VISIT_MINUTES &&
    minutes % STEP_MINUTES === 0;
  if (!isMinutesValid) errors.endAt = "5분에서 240분 사이를 5분 단위로 입력해 주세요.";
  if (!form.date || !form.time) errors.startAt = "방문 날짜와 시작 시각을 입력해 주세요.";
  else if (!isStepped(form.time)) errors.startAt = "시작 시각은 5분 단위로 입력해 주세요.";
  else if (Date.parse(toKstIso(form.date, form.time)) < now - START_GRACE_MS) {
    errors.startAt = "이미 지난 시각으로는 확정할 수 없습니다.";
  } else if (isMinutesValid) {
    const { startAt, endAt } = phoneConfirmRange(form);
    if (!isInPeriod(detail, startAt, endAt)) errors.startAt = PERIOD_ERROR;
    else if (!form.customerConfirmed && !isInsideCustomerTime(detail, startAt, endAt)) {
      errors.customerConsent = CUSTOMER_CONSENT_ERROR;
    }
  }
  if (form.approverMethod === "") {
    errors.approverConsentMethod = "승인자에게 동의를 받은 방법을 선택해 주세요.";
  }
  const approverAt = pastTimeError(form.approverDate, form.approverTime, now);
  if (approverAt) errors.approverConsentedAt = approverAt;
  if (form.customerConfirmed) {
    if (form.customerMethod === "") {
      errors.customerConsentMethod = "고객에게 확인한 방법을 선택해 주세요.";
    }
    const customerAt = pastTimeError(form.customerDate, form.customerTime, now);
    if (customerAt) errors.customerConsentedAt = customerAt;
  }
  if (form.memo.length > CONTACT_MEMO_MAX_LENGTH) {
    errors.memo = `메모는 ${CONTACT_MEMO_MAX_LENGTH}자 이내로 적어 주세요.`;
  }
  return errors;
}

export function buildPhoneConfirm(
  form: PhoneConfirmForm,
  candidatePropertyId: number,
  replacesScheduleItemId: number | null,
): PhoneConfirmationRequest {
  const memo = form.memo.trim();
  return {
    candidatePropertyId,
    ...phoneConfirmRange(form),
    recordKind: form.recordKind,
    approverConsentMethod: form.approverMethod,
    approverConsentedAt: toKstIso(form.approverDate, form.approverTime),
    customerConsentMethod: form.customerConfirmed ? form.customerMethod : null,
    customerConsentedAt: form.customerConfirmed
      ? toKstIso(form.customerDate, form.customerTime)
      : null,
    outsideApprovedTime: form.outsideApprovedTime,
    replacesScheduleItemId,
    memo: memo === "" ? null : memo,
  };
}

const PHONE_FIELD_COPY: Record<string, string> = {
  startAt: "방문 시작 시각을 다시 확인해 주세요. 지난 시각은 고를 수 없고 5분 단위여야 합니다.",
  endAt: "방문 시간을 다시 확인해 주세요. 5분 단위이고 4시간을 넘을 수 없습니다.",
  recordKind: "방문 종류를 선택해 주세요.",
  approverConsentMethod: "승인자에게 동의를 받은 방법을 선택해 주세요.",
  approverConsentedAt: "승인자에게 동의를 받은 시각을 최근 7일 안에서 입력해 주세요.",
  customerConsentMethod: "고객에게 확인한 방법을 선택해 주세요.",
  customerConsentedAt: "고객에게 확인한 시각을 최근 7일 안에서 입력해 주세요.",
  memo: "메모를 확인해 주세요. 전화번호는 적을 수 없습니다.",
};

export function phoneConfirmFieldErrors(error: unknown): PhoneConfirmErrors {
  const result: PhoneConfirmErrors = {};
  for (const field of Object.keys(fieldErrorMap(error))) {
    const copy = PHONE_FIELD_COPY[field];
    if (copy) result[field as keyof PhoneConfirmErrors] = copy;
  }
  if (violatedRuleCodes(error).includes("CUSTOMER_TIME_MISMATCH")) {
    result.customerConsent = CUSTOMER_CONSENT_ERROR;
  }
  return result;
}

/** 우리 사무소 직원에게만 보이는 자세한 이유. 승인자와 고객 화면의 문구와 다르다. */
const STAFF_RULE_COPY: Record<string, string> = {
  WINDOW_MISMATCH: "승인자가 연 시간 밖입니다",
  MIN_LEAD: "승인자가 정한 사전 알림 시간보다 이릅니다",
  SINGLE_VISIT_MAX: "승인자가 정한 1회 방문 시간보다 깁니다",
  MIN_GAP: "다른 방문과의 간격이 승인자가 정한 것보다 짧습니다",
  MAX_VISITS_PER_DAY: "이 매물의 하루 방문 횟수를 넘습니다",
  CUSTOMER_TIME_MISMATCH: "고객이 답한 가능 시간 밖입니다",
  CUSTOMER_CONFLICT: "고객의 다른 방문과 겹칩니다",
  BROKER_CONFLICT: "담당자의 다른 방문과 겹칩니다",
  PROPERTY_CONFLICT: "이 매물의 다른 방문과 겹칩니다",
  TRAVEL_CONFLICT: "앞뒤 방문 사이의 이동 시간이 부족합니다",
  VALIDITY_PERIOD: "출입승인 기간 밖입니다",
  CONDITION_EXPIRED: "승인자 조건의 적용 기간 밖입니다",
};
const APPROVER_EXCEPTIONS = ["WINDOW_MISMATCH", "MIN_LEAD", "SINGLE_VISIT_MAX"];

export function describeStaffCoordinationError(error: unknown, fallback: string): string {
  const rules = violatedRuleCodes(error);
  if (rules.length > 0) {
    const reasons = [
      ...new Set(rules.map((rule) => STAFF_RULE_COPY[rule] ?? "조건과 맞지 않습니다")),
    ];
    const canAskApprover = rules.some((rule) => APPROVER_EXCEPTIONS.includes(rule));
    return `확정하지 않았습니다. ${reasons.join(", ")}.${
      canAskApprover
        ? " 승인자가 이 시간까지 동의했다면 ‘승인자가 정한 조건을 벗어나는 것까지 동의받았습니다’를 선택해 주세요."
        : " 시간을 바꿔 주세요."
    }`;
  }
  if (isApiCode(error, "FEATURE_NOT_OPEN")) {
    return "지금은 전화로 조율하는 기능을 쓸 수 없습니다. 화면을 새로 고쳐 주세요.";
  }
  if (isApiCode(error, "ACCESS_APPROVAL_MISSING")) {
    return "이 매물에 유효한 대표 승인자 출입승인이 없습니다. 출입승인을 먼저 등록해 주세요.";
  }
  if (isApiCode(error, "APPROVER_CONDITION_MISSING")) {
    return "승인자 조건이 아직 없습니다. 승인자에게 들은 조건을 먼저 대신 입력해 주세요.";
  }
  if (isApiCode(error, "VISIT_REQUEST_DUPLICATE_ACTIVE")) {
    return "이 매물에 승인자의 답을 기다리는 신청이 있습니다. 그 신청을 먼저 철회해 주세요.";
  }
  if (isApiCode(error, "TIME_OUT_OF_RANGE")) return PERIOD_ERROR;
  if (isApiCode(error, "VISIT_REQUEST_INVALID_STATE")) {
    return "지금은 처리할 수 없습니다. 고객 연결, 이미 잡힌 방문, 진행 중인 신청, 남은 매물 수를 확인해 주세요.";
  }
  return describeVisitError(error, fallback);
}

export type AvailabilityRow = { id: number; date: string; start: string; end: string };

export type AvailabilityForm = {
  contactMethod: string;
  heardDate: string;
  heardTime: string;
  rows: AvailabilityRow[];
};

export type AvailabilityErrors = {
  contactMethod?: string;
  heardAt?: string;
  rows: Record<number, string>;
};

export function hasAvailabilityErrors(errors: AvailabilityErrors): boolean {
  return Boolean(
    errors.contactMethod || errors.heardAt || Object.values(errors.rows).some(Boolean),
  );
}

export function validateAvailability(
  form: AvailabilityForm,
  detail: CoordinationDetail,
  now: number,
): AvailabilityErrors {
  const errors: AvailabilityErrors = { rows: {} };
  if (form.contactMethod === "") errors.contactMethod = "고객에게 들은 방법을 선택해 주세요.";
  const heardAt = pastTimeError(form.heardDate, form.heardTime, now);
  if (heardAt) errors.heardAt = heardAt;
  for (const row of form.rows) {
    if (!row.date || !row.start || !row.end) {
      errors.rows[row.id] = "날짜와 시작·종료 시각을 모두 입력해 주세요.";
    } else if (!isStepped(row.start) || !isStepped(row.end)) {
      errors.rows[row.id] = "시각은 5분 단위로 입력해 주세요.";
    } else if (row.end <= row.start) {
      errors.rows[row.id] = "종료 시각은 시작 시각보다 뒤여야 합니다.";
    } else if (!isInPeriod(detail, toKstIso(row.date, row.start), toKstIso(row.date, row.end))) {
      errors.rows[row.id] = PERIOD_ERROR;
    }
  }
  return errors;
}

export function buildAvailability(form: AvailabilityForm): CustomerAvailabilityRequest {
  return {
    contactMethod: form.contactMethod,
    heardAt: toKstIso(form.heardDate, form.heardTime),
    timeSlots: form.rows.map((row) => ({
      startsAt: toKstIso(row.date, row.start),
      endsAt: toKstIso(row.date, row.end),
    })),
  };
}
