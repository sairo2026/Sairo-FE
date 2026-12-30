import { ApiError } from "@/shared/api/client";
import { formatArea, formatSeoulDate } from "@/shared/lib/format";
import type { MatchingCustomer, MatchingCustomerPage } from "../api/matching-customers.api";
import { dealTypeLabel, formatWonCompact } from "./format";
import { describePropertyError } from "./messages";

export type MatchingCustomers = {
  items: MatchingCustomer[];
  /** 마지막에 이어 찾은 묶음에서 새로 더한 수 */
  addedByLast: number;
  pageCount: number;
  hasNext: boolean;
  unavailableReason: string | null;
};

/** 목록의 열쇠. 담당이 아닌 고객은 조건 번호가 없으므로 고객 번호를 쓴다. */
export function matchingCustomerKey(item: MatchingCustomer): string {
  return item.conditionId === null
    ? `customer-${item.customerId}`
    : `condition-${item.conditionId}`;
}

/**
 * 이어 찾은 묶음을 한 목록으로 합친다. 조건이 다른 항목은 같은 고객이라도 모두 남긴다.
 * 이어 찾는 사이 담당이 바뀔 수 있으므로 고객마다 가장 나중에 온 묶음을 따른다. 나중 묶음이 희망 조건을
 * 가렸으면 앞서 받은 희망 조건과 제외 기록도 버리고, 담당이 아닌 고객으로 한 번만 남긴다.
 */
export function mergeMatchingPages(pages: readonly MatchingCustomerPage[]): MatchingCustomers {
  const latest = new Map<number, MatchingCustomer>();
  for (const page of pages) {
    for (const item of page.items) latest.set(item.customerId, item);
  }
  const byKey = new Map<string, MatchingCustomer>();
  let addedByLast = 0;
  for (const [index, page] of pages.entries()) {
    for (const item of page.items) {
      const newest = latest.get(item.customerId);
      if (newest === undefined) continue;
      const isHidden = newest.conditionId === null;
      if (!isHidden && item.conditionId === null) continue;
      const shown = isHidden ? newest : item;
      const key = matchingCustomerKey(shown);
      if (byKey.has(key)) continue;
      byKey.set(key, shown);
      if (index === pages.length - 1) addedByLast += 1;
    }
  }
  const last = pages.at(-1);
  return {
    items: [...byKey.values()],
    addedByLast,
    pageCount: pages.length,
    hasNext: last?.hasNext ?? false,
    unavailableReason: last?.unavailableReason ?? null,
  };
}

function rangeText(
  label: string,
  min: number | null | undefined,
  max: number | null | undefined,
  format: (value: number) => string,
): string | null {
  const low = min ?? null;
  const high = max ?? null;
  if (low === null && high === null) return null;
  return `${label} ${low === null ? "하한 없음" : format(low)} ~ ${high === null ? "상한 없음" : format(high)}`;
}

/** 고객이 정한 희망 조건만 한 줄에 잇는다. */
export function describeDemand(item: MatchingCustomer): string {
  return [
    item.dealType ? dealTypeLabel(item.dealType) : null,
    item.categoryName,
    rangeText("매매가", item.priceMin, item.priceMax, formatWonCompact),
    rangeText("보증금", item.depositMin, item.depositMax, formatWonCompact),
    rangeText("월세", item.rentMin, item.rentMax, formatWonCompact),
    rangeText("전용면적", item.areaMin, item.areaMax, formatArea),
    item.moveInDate ? `입주 희망 ${formatSeoulDate(item.moveInDate)}` : null,
    item.regions.length > 0 ? item.regions.join(", ") : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

const UNAVAILABLE_TEXT: Record<string, string> = {
  ARCHIVED: "보관한 매물이라 맞는 고객을 찾지 않습니다. 매물을 복원한 뒤 다시 찾아 주세요.",
  DRAFT:
    "임시저장 매물이라 아직 찾을 수 없습니다. 활성 등록을 마치면 맞는 고객을 찾을 수 있습니다.",
  NO_OPEN_OFFER:
    "거래 가능한 거래 조건이 없어 맞는 고객을 찾을 수 없습니다. 거래 제안의 상태를 확인해 주세요.",
};

export function unavailableText(reason: string): string {
  return UNAVAILABLE_TEXT[reason] ?? "지금은 이 매물에 맞는 고객을 찾을 수 없습니다.";
}

/** 볼 권한이 없어졌거나 매물이 없어진 오류. 앞서 받은 고객도 더 보이지 않는다. */
export function isAccessLost(error: unknown): boolean {
  return error instanceof ApiError && [401, 403, 404].includes(error.status);
}

/** 찾지 못한 까닭. 결과를 받지 못한 것을 맞는 고객이 없는 것처럼 적지 않는다. */
export function describeMatchingError(error: unknown): string {
  if (error instanceof ApiError && error.status === 404) {
    return "이 매물을 찾을 수 없습니다. 삭제되었거나 더 볼 수 없는 매물인지 매물 목록에서 확인해 주세요.";
  }
  if (error instanceof ApiError && error.status === 503) {
    const wait = error.retryAfterSeconds ? `${error.retryAfterSeconds}초쯤` : "잠시";
    return `시간 안에 다 찾지 못했습니다. 맞는 고객이 없다는 뜻이 아니니 ${wait} 뒤 다시 찾아 주세요.`;
  }
  return describePropertyError(error, "맞는 고객을 찾지 못했습니다. 다시 찾아 주세요.");
}
