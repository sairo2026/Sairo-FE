import type { MatchReason } from "../api/matching.api";

const CRITERION_LABEL: Record<string, string> = {
  DEAL_TYPE: "거래유형",
  CATEGORY: "매물 종류",
  SALE_PRICE: "매매가",
  DEPOSIT: "보증금",
  MONTHLY_RENT: "월세",
  AREA: "전용면적",
  REGION: "지역",
  MOVE_IN: "입주일",
};

export const EXCLUSION_REASONS = [
  { value: "CUSTOMER_DECLINED", label: "고객이 원하지 않음" },
  { value: "CONDITION_MISMATCH", label: "조건과 다름" },
  { value: "ALREADY_SHOWN", label: "이미 안내함" },
  { value: "DUPLICATE", label: "중복 매물" },
  { value: "OTHER", label: "기타" },
] as const;

export function exclusionReasonLabel(reason: string | null | undefined): string | null {
  if (!reason) return null;
  return EXCLUSION_REASONS.find((item) => item.value === reason)?.label ?? "확인 필요";
}

/** 맞는 조건과, 매물에 값이 없어 직접 확인해야 하는 조건을 나눈다. 모르는 조건이나 결과는 맞다고 하지 않는다. */
export function splitReasons(reasons: readonly MatchReason[]): {
  matched: string[];
  toCheck: string[];
} {
  const matched: string[] = [];
  const toCheck: string[] = [];
  for (const reason of reasons) {
    const label = CRITERION_LABEL[reason.criterion];
    if (label && reason.result === "MATCH") matched.push(label);
    else toCheck.push(label ?? "그 밖의 조건");
  }
  return { matched, toCheck: [...new Set(toCheck)] };
}
