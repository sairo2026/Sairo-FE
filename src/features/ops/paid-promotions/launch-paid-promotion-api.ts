import { supportsFirstPurchaseMonths } from "@/features/billing/model/promotion-period";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { apiFetch } from "@/shared/api/client";

const root = "/api/ops/launch-paid-promotion-policies";
export const paidPolicyKey = ["ops", "launch-paid-promotion-policies"] as const;

export const PAID_POLICY_ACTIONS = [
  "SCHEDULE",
  "REVISE",
  "PAUSE",
  "RESUME",
  "EXTEND",
  "END",
] as const;
export type PaidPolicyAction = (typeof PAID_POLICY_ACTIONS)[number];

export const PAID_POLICY_ACTION_NAMES: Record<PaidPolicyAction, string> = {
  SCHEDULE: "새 일정 예약",
  REVISE: "조건 개정",
  PAUSE: "일시 중지",
  RESUME: "재개",
  EXTEND: "연장",
  END: "종료",
};

/** 서버가 조치마다 받아 주는 조건. 제안은 조건이 어긋나도 등록되지만 승인 단계에서 거절되므로 미리 알려 준다. */
export const PAID_POLICY_ACTION_HINTS: Record<PaidPolicyAction, string> = {
  SCHEDULE:
    "이전 개정이 없거나, 종료됐거나, 이전 신청 마감이 지난 뒤에만 새 일정을 예약할 수 있습니다.",
  REVISE:
    "적용 중인 정책의 조건을 바꿉니다. 첫 결제 기한은 지금보다 앞당길 수 없고, 기한이 없는 정책에는 새로 기한을 둘 수 없습니다.",
  PAUSE: "적용 중인 정책과 같은 조건으로만 일시 중지할 수 있습니다.",
  RESUME: "일시 중지된 정책과 같은 조건으로만 재개할 수 있습니다.",
  EXTEND:
    "신청 마감, 첫 결제 기한, 정원만 늘릴 수 있고 적어도 하나는 늘어야 합니다. 할인율·무료 개월·대상 요금제는 그대로 둡니다.",
  END: "적용 중인 정책과 같은 조건으로만 종료할 수 있습니다.",
};

export const PAID_PROGRAM_STATUSES = [
  "NOT_SCHEDULED",
  "SCHEDULED",
  "OPEN",
  "FULL",
  "PAUSED",
  "CLOSED",
  "ENDED",
] as const;
export type PaidProgramStatus = (typeof PAID_PROGRAM_STATUSES)[number];

export const PAID_PROGRAM_STATUS_LABELS: Record<PaidProgramStatus, string> = {
  NOT_SCHEDULED: "예약된 정책 없음",
  SCHEDULED: "신청 시작 전",
  OPEN: "신청 받는 중",
  FULL: "정원 마감",
  PAUSED: "일시 중지",
  CLOSED: "신청 마감",
  ENDED: "종료",
};

export const PAID_PLAN_CODES = ["PERSONAL", "PRO", "BUSINESS"] as const;
export type PaidPlanCode = (typeof PAID_PLAN_CODES)[number];
export const PAID_PLAN_NAMES: Record<PaidPlanCode, string> = {
  PERSONAL: "개인",
  PRO: "프로",
  BUSINESS: "비즈니스",
};

export function paidPlanName(code: string): string {
  return (PAID_PLAN_CODES as readonly string[]).includes(code)
    ? PAID_PLAN_NAMES[code as PaidPlanCode]
    : code;
}

/** 서버가 준 값 그대로 읽는다. 승인할 때 같은 값을 다시 보내므로 변환하지 않는다. */
const paidPolicyView = z.object({
  id: z.number().int().positive(),
  programCode: z.string(),
  action: z.enum(PAID_POLICY_ACTIONS),
  status: z.enum(["PROPOSED", "APPROVED"]),
  effectiveAt: z.string(),
  applicationStartsAt: z.string(),
  applicationEndsAt: z.string(),
  firstPaymentDiscountPercent: z.number().int(),
  freeMonthsAfterFirstPayment: z.number().int(),
  eligiblePlanCodes: z.array(z.string()),
  capacity: z.number().int().nullish(),
  firstPaymentDeadlineAt: z.string().nullish(),
  excludeSpecialTargets: z.boolean(),
  publicVisible: z.boolean(),
  publicTitle: z.string().nullish(),
  publicDescription: z.string().nullish(),
  internalDescription: z.string().nullish(),
  evidenceReference: z.string(),
  proposedAt: z.string(),
  approvedAt: z.string().nullish(),
  proposedByOperatorId: z.number().int().nullish(),
  approvedByOperatorId: z.number().int().nullish(),
});
const paidPolicyList = z.object({
  programCode: z.string(),
  currentStatus: z.enum(PAID_PROGRAM_STATUSES),
  remainingCapacity: z.number().int().nullish(),
  current: paidPolicyView.nullish(),
  revisions: z.array(paidPolicyView),
});
const paidIssuance = z.object({
  policyId: z.number().int().positive(),
  programCode: z.string(),
  capacity: z.number().int().nullish(),
  remainingCapacity: z.number().int().nullish(),
  claimed: z.number().int().nonnegative(),
  firstPaid: z.number().int().nonnegative(),
  awaitingFirstPayment: z.number().int().nonnegative(),
  firstPaymentRevenueWon: z.number().int(),
  discountTotalWon: z.number().int(),
  freeBenefitTotalWon: z.number().int(),
  normalRenewalRevenueWon: z.number().int(),
  withdrawn: z.number().int().nonnegative(),
  unresolvedBenefitFailures: z.number().int().nonnegative(),
  plans: z.array(
    z.object({
      planCode: z.string(),
      claimed: z.number().int().nonnegative(),
      firstPaid: z.number().int().nonnegative(),
    }),
  ),
});
const contractWithdrawal = z.object({
  contractId: z.string(),
  officeId: z.number().int(),
  withdrawnAt: z.string(),
  newlyWithdrawn: z.boolean(),
});

export type PaidPolicyView = z.infer<typeof paidPolicyView>;
export type PaidPolicyList = z.infer<typeof paidPolicyList>;
export type PaidIssuance = z.infer<typeof paidIssuance>;
export type ContractWithdrawal = z.infer<typeof contractWithdrawal>;

export const PROGRAM_CODE_PATTERN = /^[A-Z][A-Z0-9_]{2,39}$/;
export const EVIDENCE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;
export const DISCOUNT_MIN = 1;
export const DISCOUNT_MAX = 90;
export const FREE_MONTHS_MIN = 0;
export const FREE_MONTHS_MAX = 12;

export const FREE_MONTHS_NOTICE =
  "현재 첫 결제 동의에서 지원하는 무료 기간은 1개월 또는 3개월입니다.";

export function canApplyFreeMonths(action: PaidPolicyAction, months: number) {
  // 이미 운영 중인 구판을 중지하거나 종료할 때는 원래 기간을 보존한다.
  return action === "PAUSE" || action === "END" || supportsFirstPurchaseMonths(months);
}
export const CAPACITY_MIN = 1;
export const CAPACITY_MAX = 100000;
export const PUBLIC_TITLE_MAX = 80;
export const PUBLIC_DESCRIPTION_MAX = 500;
export const INTERNAL_DESCRIPTION_MAX = 1000;
export const WITHDRAW_NOTE_MAX = 500;
const UUID_PATTERN =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

/** 서버(PolicyRequest) 본문 16개 필드. 제안과 승인이 같은 본문을 쓴다. */
export type PaidPolicyRequest = {
  programCode: string;
  action: PaidPolicyAction;
  effectiveAt: string;
  applicationStartsAt: string;
  applicationEndsAt: string;
  firstPaymentDiscountPercent: number;
  freeMonthsAfterFirstPayment: number;
  eligiblePlanCodes: PaidPlanCode[];
  capacity: number | null;
  firstPaymentDeadlineAt: string | null;
  excludeSpecialTargets: boolean;
  publicVisible: boolean;
  publicTitle: string | null;
  publicDescription: string | null;
  internalDescription: string | null;
  evidenceReference: string;
};

export type PaidPolicyDraft = {
  programCode: string;
  action: PaidPolicyAction;
  effectiveDate: string;
  effectiveTime: string;
  startsDate: string;
  startsTime: string;
  endsDate: string;
  endsTime: string;
  discountPercent: string;
  freeMonths: string;
  plans: PaidPlanCode[];
  capacity: string;
  deadlineDate: string;
  deadlineTime: string;
  excludeSpecialTargets: boolean;
  publicVisible: boolean;
  publicTitle: string;
  publicDescription: string;
  internalDescription: string;
  evidenceReference: string;
  /**
   * 적용 중인 개정에서 옮겨 온 시각 원문. 입력 칸은 분 단위라 초·밀리초가 잘리므로, 칸을 고치지 않았으면 원문을 그대로 보낸다.
   * 중지·재개·종료·연장은 서버가 '조건 동일'을 요구해 1초만 달라도 거절되기 때문이다.
   */
  carried?: CarriedInstants;
};

type CarriedInstants = {
  applicationStartsAt?: string;
  applicationEndsAt?: string;
  firstPaymentDeadlineAt?: string;
};

export function emptyPaidPolicyDraft(programCode = ""): PaidPolicyDraft {
  return {
    programCode,
    action: "SCHEDULE",
    effectiveDate: "",
    effectiveTime: "00:00",
    startsDate: "",
    startsTime: "00:00",
    endsDate: "",
    endsTime: "00:00",
    discountPercent: "",
    freeMonths: "",
    plans: [...PAID_PLAN_CODES],
    capacity: "",
    deadlineDate: "",
    deadlineTime: "00:00",
    excludeSpecialTargets: true,
    publicVisible: false,
    publicTitle: "",
    publicDescription: "",
    internalDescription: "",
    evidenceReference: "",
  };
}

const SEOUL_OFFSET_MS = 9 * 60 * 60 * 1000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** 입력한 서울 날짜·시각을 서버 응답과 같은 UTC 'Z' 표기 시각(Instant)으로 만든다. 예: 2027-01-01 00:00 → 2026-12-31T15:00:00Z */
export function seoulInstant(date: string, time: string): string | null {
  if (!DATE.test(date) || !TIME.test(time)) return null;
  const parsed = Date.parse(`${date}T${time}:00+09:00`);
  if (Number.isNaN(parsed)) return null;
  const utc = new Date(parsed).toISOString();
  // 존재하지 않는 날짜(예: 2월 30일)는 다른 날로 넘어가므로 거절한다.
  if (seoulParts(utc).date !== date) return null;
  return utc.replace(".000Z", "Z");
}

/** 입력 칸이 옮겨 온 원문과 같은 분을 가리키면 원문(초·밀리초 포함)을, 고쳤으면 입력값을 시각으로 바꿔 쓴다. */
function instantFrom(date: string, time: string, carried: string | undefined): string | null {
  if (carried) {
    const parts = seoulParts(carried);
    if (parts.date === date && parts.time === time) return carried;
  }
  return seoulInstant(date, time);
}

/** 서버 시각을 서울 날짜·시각 입력값으로 나눈다. 이어서 제안하는 개정에 적용 중인 값을 옮길 때 쓴다. */
export function seoulParts(instant: string | null | undefined): { date: string; time: string } {
  if (!instant) return { date: "", time: "00:00" };
  const parsed = Date.parse(instant);
  if (Number.isNaN(parsed)) return { date: "", time: "00:00" };
  const shifted = new Date(parsed + SEOUL_OFFSET_MS).toISOString();
  return { date: shifted.slice(0, 10), time: shifted.slice(11, 16) };
}

// 서버(Java Character.isISOControl)는 줄바꿈 외의 제어 문자를 거절한다.
const CONTROL_CHARS = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/;

/** 서버와 같이 앞뒤 공백을 지우고 빈 값은 비어 있는 것으로 보낸다. 승인 때 저장된 값과 그대로 비교하기 때문이다. */
function cleanText(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function wholeNumber(text: string): number | null {
  const trimmed = text.trim();
  if (!/^-?\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isSafeInteger(value) ? value : null;
}

/** 서버 PolicyRequest 범위(할인 1~90, 무료 0~12, 정원 1~100000, 글자 수 등)로 입력을 검사하고 요청 본문을 만든다. */
export function toPaidPolicyRequest(
  draft: PaidPolicyDraft,
): { ok: true; request: PaidPolicyRequest } | { ok: false; message: string } {
  const programCode = draft.programCode.trim();
  if (!PROGRAM_CODE_PATTERN.test(programCode)) {
    return {
      ok: false,
      message: "프로그램 코드는 영문 대문자로 시작하는 3~40자의 대문자·숫자·밑줄로 입력해 주세요.",
    };
  }
  const effectiveAt = seoulInstant(draft.effectiveDate, draft.effectiveTime);
  if (effectiveAt === null) return { ok: false, message: "적용 시작 날짜와 시각을 입력해 주세요." };
  const applicationStartsAt = instantFrom(
    draft.startsDate,
    draft.startsTime,
    draft.carried?.applicationStartsAt,
  );
  const applicationEndsAt = instantFrom(
    draft.endsDate,
    draft.endsTime,
    draft.carried?.applicationEndsAt,
  );
  if (applicationStartsAt === null || applicationEndsAt === null) {
    return { ok: false, message: "신청 시작과 신청 마감 날짜·시각을 입력해 주세요." };
  }
  if (Date.parse(applicationEndsAt) <= Date.parse(applicationStartsAt)) {
    return { ok: false, message: "신청 마감은 신청 시작보다 뒤여야 합니다." };
  }
  const discount = wholeNumber(draft.discountPercent);
  if (discount === null || discount < DISCOUNT_MIN || discount > DISCOUNT_MAX) {
    return {
      ok: false,
      message: `첫 결제 할인율은 ${DISCOUNT_MIN}~${DISCOUNT_MAX} 사이의 정수로 입력해 주세요.`,
    };
  }
  const freeMonths = wholeNumber(draft.freeMonths);
  if (freeMonths === null || freeMonths < FREE_MONTHS_MIN || freeMonths > FREE_MONTHS_MAX) {
    return {
      ok: false,
      message: `첫 결제 뒤 무료 개월 수는 ${FREE_MONTHS_MIN}~${FREE_MONTHS_MAX} 사이의 정수로 입력해 주세요.`,
    };
  }
  if (!canApplyFreeMonths(draft.action, freeMonths)) {
    return { ok: false, message: FREE_MONTHS_NOTICE };
  }
  const plans = PAID_PLAN_CODES.filter((code) => draft.plans.includes(code));
  if (plans.length === 0) return { ok: false, message: "대상 요금제를 하나 이상 고르세요." };
  let capacity: number | null = null;
  if (draft.capacity.trim() !== "") {
    capacity = wholeNumber(draft.capacity);
    if (capacity === null || capacity < CAPACITY_MIN || capacity > CAPACITY_MAX) {
      return {
        ok: false,
        message: `정원은 ${CAPACITY_MIN}~${CAPACITY_MAX} 사이의 정수로 입력하거나 비워 두세요.`,
      };
    }
  }
  let firstPaymentDeadlineAt: string | null = null;
  if (draft.deadlineDate.trim() !== "") {
    firstPaymentDeadlineAt = instantFrom(
      draft.deadlineDate,
      draft.deadlineTime,
      draft.carried?.firstPaymentDeadlineAt,
    );
    if (firstPaymentDeadlineAt === null) {
      return { ok: false, message: "첫 결제 기한 날짜와 시각을 확인해 주세요." };
    }
    if (Date.parse(firstPaymentDeadlineAt) < Date.parse(applicationEndsAt)) {
      return { ok: false, message: "첫 결제 기한은 신청 마감과 같거나 그 뒤여야 합니다." };
    }
  }
  const evidenceReference = draft.evidenceReference.trim();
  if (!EVIDENCE_PATTERN.test(evidenceReference)) {
    return {
      ok: false,
      message:
        "내부 근거 코드는 영문·숫자로 시작하고 영문, 숫자, 점, 밑줄, 하이픈만 200자 이내로 쓸 수 있습니다.",
    };
  }
  const publicTitle = cleanText(draft.publicTitle);
  const publicDescription = cleanText(draft.publicDescription);
  const internalDescription = cleanText(draft.internalDescription);
  const texts = [
    ["고객 공개 제목", publicTitle, PUBLIC_TITLE_MAX],
    ["고객 공개 설명", publicDescription, PUBLIC_DESCRIPTION_MAX],
    ["내부 설명", internalDescription, INTERNAL_DESCRIPTION_MAX],
  ] as const;
  for (const [label, value, max] of texts) {
    if (value === null) continue;
    if (value.length > max) {
      return { ok: false, message: `${label}은 ${max}자 이하로 입력해 주세요.` };
    }
    if (CONTROL_CHARS.test(value)) {
      return { ok: false, message: `${label}에는 줄바꿈 외의 제어 문자를 쓸 수 없습니다.` };
    }
  }
  return {
    ok: true,
    request: {
      programCode,
      action: draft.action,
      effectiveAt,
      applicationStartsAt,
      applicationEndsAt,
      firstPaymentDiscountPercent: discount,
      freeMonthsAfterFirstPayment: freeMonths,
      eligiblePlanCodes: plans,
      capacity,
      firstPaymentDeadlineAt,
      excludeSpecialTargets: draft.excludeSpecialTargets,
      publicVisible: draft.publicVisible,
      publicTitle,
      publicDescription,
      internalDescription,
      evidenceReference,
    },
  };
}

/** 승인은 제안 기록과 똑같은 내용을 다시 보내 확인하는 절차라 기록의 값을 그대로 쓴다. */
export function paidRequestFromPolicy(view: PaidPolicyView): PaidPolicyRequest {
  return {
    programCode: view.programCode,
    action: view.action,
    effectiveAt: view.effectiveAt,
    applicationStartsAt: view.applicationStartsAt,
    applicationEndsAt: view.applicationEndsAt,
    firstPaymentDiscountPercent: view.firstPaymentDiscountPercent,
    freeMonthsAfterFirstPayment: view.freeMonthsAfterFirstPayment,
    eligiblePlanCodes: PAID_PLAN_CODES.filter((code) => view.eligiblePlanCodes.includes(code)),
    capacity: view.capacity ?? null,
    firstPaymentDeadlineAt: view.firstPaymentDeadlineAt ?? null,
    excludeSpecialTargets: view.excludeSpecialTargets,
    publicVisible: view.publicVisible,
    publicTitle: view.publicTitle ?? null,
    publicDescription: view.publicDescription ?? null,
    internalDescription: view.internalDescription ?? null,
    evidenceReference: view.evidenceReference,
  };
}

/** 적용 중인 개정의 조건을 입력 칸에 옮긴다. 중지·재개·종료·연장·개정은 지금 조건에서 출발해야 하기 때문이다. */
export function draftFromPolicy(view: PaidPolicyView, action: PaidPolicyAction): PaidPolicyDraft {
  const starts = seoulParts(view.applicationStartsAt);
  const ends = seoulParts(view.applicationEndsAt);
  const deadline = seoulParts(view.firstPaymentDeadlineAt);
  return {
    programCode: view.programCode,
    action,
    effectiveDate: "",
    effectiveTime: "00:00",
    startsDate: starts.date,
    startsTime: starts.time,
    endsDate: ends.date,
    endsTime: ends.time,
    discountPercent: String(view.firstPaymentDiscountPercent),
    freeMonths: String(view.freeMonthsAfterFirstPayment),
    plans: PAID_PLAN_CODES.filter((code) => view.eligiblePlanCodes.includes(code)),
    capacity: view.capacity === null || view.capacity === undefined ? "" : String(view.capacity),
    deadlineDate: deadline.date,
    deadlineTime: view.firstPaymentDeadlineAt ? deadline.time : "00:00",
    excludeSpecialTargets: view.excludeSpecialTargets,
    publicVisible: view.publicVisible,
    publicTitle: view.publicTitle ?? "",
    publicDescription: view.publicDescription ?? "",
    internalDescription: view.internalDescription ?? "",
    evidenceReference: "",
    carried: {
      applicationStartsAt: view.applicationStartsAt,
      applicationEndsAt: view.applicationEndsAt,
      ...(view.firstPaymentDeadlineAt
        ? { firstPaymentDeadlineAt: view.firstPaymentDeadlineAt }
        : {}),
    },
  };
}

export function validWithdrawal(
  contractId: string,
  note: string,
): { ok: true; contractId: string; note: string } | { ok: false; message: string } {
  const id = contractId.trim();
  if (!UUID_PATTERN.test(id)) {
    return { ok: false, message: "계약 번호는 하이픈을 포함한 36자 형식(UUID)으로 입력해 주세요." };
  }
  const text = note.trim();
  if (text === "") return { ok: false, message: "철회 사유를 입력해 주세요." };
  if (text.length > WITHDRAW_NOTE_MAX) {
    return { ok: false, message: `철회 사유는 ${WITHDRAW_NOTE_MAX}자 이하로 입력해 주세요.` };
  }
  return { ok: true, contractId: id.toLowerCase(), note: text };
}

export function usePaidPolicies() {
  return useQuery({
    queryKey: paidPolicyKey,
    queryFn: () => apiFetch(root, { schema: paidPolicyList, cache: "no-store" }),
    retry: false,
  });
}

/** 승인된 개정만 발급 현황이 있다. 미승인 개정은 서버가 409를 준다. */
export function usePaidIssuance(policyId: number | undefined) {
  return useQuery({
    queryKey: [...paidPolicyKey, "issuance", policyId],
    queryFn: () =>
      apiFetch(`${root}/${policyId}/issuance`, { schema: paidIssuance, cache: "no-store" }),
    enabled: policyId !== undefined,
    retry: false,
  });
}

export function usePaidPolicyActions() {
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: paidPolicyKey });
  return {
    // 재인증이 필요하면 공통 재인증 대화상자가 먼저 열리고 성공하면 같은 요청이 한 번 다시 간다.
    propose: useMutation({
      mutationFn: (body: PaidPolicyRequest) =>
        apiFetch(root, { method: "POST", body, schema: paidPolicyView }),
      onSettled: refresh,
    }),
    approve: useMutation({
      mutationFn: ({ id, body }: { id: number; body: PaidPolicyRequest }) =>
        apiFetch(`${root}/${id}/approve`, { method: "POST", body, schema: paidPolicyView }),
      onSettled: refresh,
    }),
    withdraw: useMutation({
      mutationFn: ({ contractId, note }: { contractId: string; note: string }) =>
        apiFetch(`${root}/contracts/${encodeURIComponent(contractId)}/withdraw`, {
          method: "POST",
          body: { note },
          schema: contractWithdrawal,
        }),
      onSettled: refresh,
    }),
  };
}
