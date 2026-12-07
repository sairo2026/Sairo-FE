import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { apiFetch } from "@/shared/api/client";
import {
  EVIDENCE_PATTERN,
  INTERNAL_DESCRIPTION_MAX,
  seoulInstant,
} from "./launch-paid-promotion-api";

const root = "/api/ops/special-promotion-issuance";
export const specialIssuanceKey = ["ops", "special-promotion-issuance"] as const;

export const ISSUANCE_ACTIONS = ["PAUSE", "RESUME"] as const;
export type IssuanceAction = (typeof ISSUANCE_ACTIONS)[number];
export const ISSUANCE_ACTION_NAMES: Record<IssuanceAction, string> = {
  PAUSE: "신규 발급 중지",
  RESUME: "신규 발급 재개",
};

const revisionView = z.object({
  id: z.number().int().positive(),
  programCode: z.string(),
  action: z.enum(ISSUANCE_ACTIONS),
  effectiveAt: z.string(),
  evidenceReference: z.string(),
  internalDescription: z.string().nullish(),
  proposedAt: z.string(),
  approvedAt: z.string().nullish(),
  proposedByOperatorId: z.number().int().nullish(),
  approvedByOperatorId: z.number().int().nullish(),
});
const issuanceState = z.object({
  programCode: z.string(),
  paused: z.boolean(),
  revisions: z.array(revisionView),
});

export type IssuanceRevision = z.infer<typeof revisionView>;
export type IssuanceState = z.infer<typeof issuanceState>;

export type IssuanceRequest = {
  action: IssuanceAction;
  effectiveAt: string;
  evidenceReference: string;
  internalDescription: string | null;
};

export type IssuanceDraft = {
  action: IssuanceAction;
  effectiveDate: string;
  effectiveTime: string;
  evidenceReference: string;
  internalDescription: string;
};

export function emptyIssuanceDraft(paused: boolean): IssuanceDraft {
  return {
    action: paused ? "RESUME" : "PAUSE",
    effectiveDate: "",
    effectiveTime: "00:00",
    evidenceReference: "",
    internalDescription: "",
  };
}

const CONTROL_CHARS = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/;

export function toIssuanceRequest(
  draft: IssuanceDraft,
): { ok: true; request: IssuanceRequest } | { ok: false; message: string } {
  const effectiveAt = seoulInstant(draft.effectiveDate, draft.effectiveTime);
  if (effectiveAt === null) return { ok: false, message: "적용 시작 날짜와 시각을 입력해 주세요." };
  const evidenceReference = draft.evidenceReference.trim();
  if (!EVIDENCE_PATTERN.test(evidenceReference)) {
    return {
      ok: false,
      message:
        "내부 근거 코드는 영문·숫자로 시작하고 영문, 숫자, 점, 밑줄, 하이픈만 200자 이내로 쓸 수 있습니다.",
    };
  }
  const description = draft.internalDescription.trim();
  if (description.length > INTERNAL_DESCRIPTION_MAX) {
    return {
      ok: false,
      message: `내부 설명은 ${INTERNAL_DESCRIPTION_MAX}자 이하로 입력해 주세요.`,
    };
  }
  if (CONTROL_CHARS.test(description)) {
    return { ok: false, message: "내부 설명에는 줄바꿈 외의 제어 문자를 쓸 수 없습니다." };
  }
  return {
    ok: true,
    request: {
      action: draft.action,
      effectiveAt,
      evidenceReference,
      internalDescription: description === "" ? null : description,
    },
  };
}

/** 승인은 제안 기록과 같은 본문을 다시 보내 확인한다. */
export function issuanceRequestFromRevision(view: IssuanceRevision): IssuanceRequest {
  return {
    action: view.action,
    effectiveAt: view.effectiveAt,
    evidenceReference: view.evidenceReference,
    internalDescription: view.internalDescription ?? null,
  };
}

export function useSpecialIssuance() {
  return useQuery({
    queryKey: specialIssuanceKey,
    queryFn: () => apiFetch(root, { schema: issuanceState, cache: "no-store" }),
    retry: false,
  });
}

export function useSpecialIssuanceActions() {
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: specialIssuanceKey });
  return {
    propose: useMutation({
      mutationFn: (body: IssuanceRequest) =>
        apiFetch(root, { method: "POST", body, schema: revisionView }),
      onSettled: refresh,
    }),
    approve: useMutation({
      mutationFn: ({ id, body }: { id: number; body: IssuanceRequest }) =>
        apiFetch(`${root}/${id}/approve`, { method: "POST", body, schema: revisionView }),
      onSettled: refresh,
    }),
  };
}
