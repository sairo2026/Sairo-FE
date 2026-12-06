import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { apiFetch } from "@/shared/api/client";

const root = "/api/ops/launch-promotion-policies";
export const policyKey = ["ops", "launch-promotion-policies"] as const;

export const POLICY_ACTIONS = ["SCHEDULE", "PAUSE", "RESUME", "END", "EXTEND"] as const;
export type PolicyAction = (typeof POLICY_ACTIONS)[number];

export const POLICY_ACTION_NAMES: Record<PolicyAction, string> = {
  SCHEDULE: "시작 예약",
  PAUSE: "일시 중지",
  RESUME: "재개",
  END: "종료",
  EXTEND: "가입 마감 연장",
};

const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** 서버가 준 값 그대로의 필드만 읽는다. 승인할 때 같은 값을 그대로 다시 보내므로 변환하지 않는다. */
const policyView = z.object({
  id: z.number().int().positive(),
  action: z.enum(POLICY_ACTIONS),
  status: z.enum(["PROPOSED", "APPROVED"]),
  effectiveAt: z.string(),
  joinedFrom: dateOnly,
  joinedThrough: dateOnly,
  freeCalendarMonths: z.number().int(),
  evidenceReference: z.string(),
  // 고객에게 보이는 제목·설명과 운영자만 보는 내부 설명, 이 개정 하나의 일반 혜택 정원이다. 비어 있으면 서버는 null을 준다.
  publicTitle: z.string().nullish(),
  publicDescription: z.string().nullish(),
  internalDescription: z.string().nullish(),
  capacity: z.number().int().nullish(),
  proposedAt: z.string(),
  approvedAt: z.string().nullish(),
  proposedByOperatorId: z.number().int().nullish(),
  approvedByOperatorId: z.number().int().nullish(),
});
const policyList = z.object({
  current: policyView.nullish(),
  revisions: z.array(policyView),
});
/** 승인된 개정 하나가 기록한 일반 혜택 사무소 수. 정원이 없으면 남은 정원은 null이다. */
const issuanceView = z.object({
  policyId: z.number().int().positive(),
  capacity: z.number().int().nullish(),
  remainingCapacity: z.number().int().nullish(),
  recorded: z.number().int().nonnegative(),
  activated: z.number().int().nonnegative(),
  trialsIssued: z.number().int().nonnegative(),
});
export type PolicyIssuance = z.infer<typeof issuanceView>;
export type PolicyView = z.infer<typeof policyView>;
export type PolicyList = z.infer<typeof policyList>;

export const FREE_MONTHS_MIN = 1;
export const FREE_MONTHS_MAX = 120;
export const PUBLIC_TITLE_MAX = 80;
export const PUBLIC_DESCRIPTION_MAX = 500;
export const INTERNAL_DESCRIPTION_MAX = 1000;
export const CAPACITY_MIN = 1;
export const CAPACITY_MAX = 100000;
export const EVIDENCE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;

export type PolicyRequest = {
  action: PolicyAction;
  effectiveAt: string;
  joinedFrom: string;
  joinedThrough: string;
  freeCalendarMonths: number;
  evidenceReference: string;
  publicTitle: string | null;
  publicDescription: string | null;
  internalDescription: string | null;
  capacity: number | null;
};

export type PolicyDraft = {
  action: PolicyAction;
  effectiveDate: string;
  effectiveTime: string;
  joinedFrom: string;
  joinedThrough: string;
  freeCalendarMonths: string;
  evidenceReference: string;
  publicTitle: string;
  publicDescription: string;
  internalDescription: string;
  capacity: string;
};

export const EMPTY_POLICY_DRAFT: PolicyDraft = {
  action: "SCHEDULE",
  effectiveDate: "",
  effectiveTime: "00:00",
  joinedFrom: "",
  joinedThrough: "",
  freeCalendarMonths: "",
  evidenceReference: "",
  publicTitle: "",
  publicDescription: "",
  internalDescription: "",
  capacity: "",
};

/** 입력한 서울 시각을 오프셋이 붙은 시각 문자열로 만든다. 서버는 이 값을 시각(Instant)으로 읽는다. */
function seoulInstant(date: string, time: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
  return `${date}T${time}:00+09:00`;
}

const CONTROL_CHARS = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/;

/**
 * 서버는 앞뒤 공백을 지우고 빈 값은 비어 있는 것으로 저장하며, 승인할 때 저장된 값과 보낸 값을 그대로 비교한다.
 * 같은 규칙으로 미리 정리해 두어야 제안한 값과 승인할 때 보내는 값이 어긋나지 않는다.
 */
function cleanText(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

/** 화면 입력을 서버 요청으로 바꾼다. 맞지 않는 칸이 있으면 첫 문제를 알리는 문구를 돌려준다. */
export function toPolicyRequest(
  draft: PolicyDraft,
): { ok: true; request: PolicyRequest } | { ok: false; message: string } {
  const effectiveAt = seoulInstant(draft.effectiveDate, draft.effectiveTime);
  if (effectiveAt === null) return { ok: false, message: "적용 시작 날짜와 시각을 입력해 주세요." };
  if (
    !dateOnly.safeParse(draft.joinedFrom).success ||
    !dateOnly.safeParse(draft.joinedThrough).success
  ) {
    return { ok: false, message: "가입 대상 시작일과 마감일을 입력해 주세요." };
  }
  if (draft.joinedThrough < draft.joinedFrom) {
    return { ok: false, message: "가입 대상 마감일은 시작일보다 앞설 수 없습니다." };
  }
  const months = Number(draft.freeCalendarMonths);
  if (!Number.isInteger(months) || months < FREE_MONTHS_MIN || months > FREE_MONTHS_MAX) {
    return {
      ok: false,
      message: `무료 이용 개월 수는 ${FREE_MONTHS_MIN}~${FREE_MONTHS_MAX} 사이의 정수로 입력해 주세요.`,
    };
  }
  if (!EVIDENCE_PATTERN.test(draft.evidenceReference.trim())) {
    return {
      ok: false,
      message:
        "내부 근거 코드는 영문·숫자로 시작하고 영문, 숫자, 점, 밑줄, 하이픈만 쓸 수 있습니다.",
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
    if (value.length > max)
      return { ok: false, message: `${label}은 ${max}자 이하로 입력해 주세요.` };
    if (CONTROL_CHARS.test(value)) {
      return { ok: false, message: `${label}에는 줄바꿈 외의 제어 문자를 쓸 수 없습니다.` };
    }
  }
  const capacityText = draft.capacity.trim();
  let capacity: number | null = null;
  if (capacityText !== "") {
    capacity = Number(capacityText);
    if (!Number.isInteger(capacity) || capacity < CAPACITY_MIN || capacity > CAPACITY_MAX) {
      return {
        ok: false,
        message: `정원은 ${CAPACITY_MIN}~${CAPACITY_MAX} 사이의 정수로 입력하거나 비워 두세요.`,
      };
    }
  }
  return {
    ok: true,
    request: {
      action: draft.action,
      effectiveAt,
      joinedFrom: draft.joinedFrom,
      joinedThrough: draft.joinedThrough,
      freeCalendarMonths: months,
      evidenceReference: draft.evidenceReference.trim(),
      publicTitle,
      publicDescription,
      internalDescription,
      capacity,
    },
  };
}

/** 승인은 제안 기록과 똑같은 내용을 다시 보내 확인하는 절차라 기록의 값을 그대로 쓴다. */
export function requestFromPolicy(view: PolicyView): PolicyRequest {
  return {
    action: view.action,
    effectiveAt: view.effectiveAt,
    joinedFrom: view.joinedFrom,
    joinedThrough: view.joinedThrough,
    freeCalendarMonths: view.freeCalendarMonths,
    evidenceReference: view.evidenceReference,
    publicTitle: view.publicTitle ?? null,
    publicDescription: view.publicDescription ?? null,
    internalDescription: view.internalDescription ?? null,
    capacity: view.capacity ?? null,
  };
}

/** 현재 정책의 문구와 정원을 입력 칸에 그대로 옮긴다. 이어서 제안하는 개정이 문구와 정원을 잃지 않게 하는 용도다. */
export function copyFieldsFromPolicy(
  view: PolicyView,
): Pick<PolicyDraft, "publicTitle" | "publicDescription" | "internalDescription" | "capacity"> {
  return {
    publicTitle: view.publicTitle ?? "",
    publicDescription: view.publicDescription ?? "",
    internalDescription: view.internalDescription ?? "",
    capacity: view.capacity === null || view.capacity === undefined ? "" : String(view.capacity),
  };
}

export function useLaunchPromotionIssuance(policyId: number | undefined) {
  return useQuery({
    queryKey: [...policyKey, "issuance", policyId],
    queryFn: () =>
      apiFetch(`${root}/${policyId}/issuance`, { schema: issuanceView, cache: "no-store" }),
    enabled: policyId !== undefined,
    retry: false,
  });
}

export function useLaunchPromotionPolicies() {
  return useQuery({
    queryKey: policyKey,
    queryFn: () => apiFetch(root, { schema: policyList, cache: "no-store" }),
    retry: false,
  });
}

export function useLaunchPromotionPolicyActions() {
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: policyKey });
  return {
    propose: useMutation({
      // 최근 MFA가 필요하면 공통 재인증 대화상자가 먼저 열리고 성공하면 같은 요청이 한 번 다시 간다.
      mutationFn: (body: PolicyRequest) =>
        apiFetch(root, { method: "POST", body, schema: policyView }),
      onSettled: refresh,
    }),
    approve: useMutation({
      mutationFn: ({ id, body }: { id: number; body: PolicyRequest }) =>
        apiFetch(`${root}/${id}/approve`, { method: "POST", body, schema: policyView }),
      onSettled: refresh,
    }),
  };
}
