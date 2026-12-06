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
  proposedAt: z.string(),
  approvedAt: z.string().nullish(),
  proposedByOperatorId: z.number().int().nullish(),
  approvedByOperatorId: z.number().int().nullish(),
});
const policyList = z.object({
  current: policyView.nullish(),
  revisions: z.array(policyView),
});
export type PolicyView = z.infer<typeof policyView>;
export type PolicyList = z.infer<typeof policyList>;

export const FREE_MONTHS_MIN = 1;
export const FREE_MONTHS_MAX = 120;
export const EVIDENCE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;

export type PolicyRequest = {
  action: PolicyAction;
  effectiveAt: string;
  joinedFrom: string;
  joinedThrough: string;
  freeCalendarMonths: number;
  evidenceReference: string;
};

export type PolicyDraft = {
  action: PolicyAction;
  effectiveDate: string;
  effectiveTime: string;
  joinedFrom: string;
  joinedThrough: string;
  freeCalendarMonths: string;
  evidenceReference: string;
};

export const EMPTY_POLICY_DRAFT: PolicyDraft = {
  action: "SCHEDULE",
  effectiveDate: "",
  effectiveTime: "00:00",
  joinedFrom: "",
  joinedThrough: "",
  freeCalendarMonths: "",
  evidenceReference: "",
};

/** 입력한 서울 시각을 오프셋이 붙은 시각 문자열로 만든다. 서버는 이 값을 시각(Instant)으로 읽는다. */
function seoulInstant(date: string, time: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
  return `${date}T${time}:00+09:00`;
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
  return {
    ok: true,
    request: {
      action: draft.action,
      effectiveAt,
      joinedFrom: draft.joinedFrom,
      joinedThrough: draft.joinedThrough,
      freeCalendarMonths: months,
      evidenceReference: draft.evidenceReference.trim(),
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
  };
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
