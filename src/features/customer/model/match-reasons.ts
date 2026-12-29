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
