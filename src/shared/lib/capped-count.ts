/** 검색·필터 결과의 건수를 세는 기본 상한. 서버가 cappedAt을 주지 않으면 이 값(또는 요청한 상한)을 쓴다. */
export const DEFAULT_COUNT_CAP = 10_000;

type CapInput = {
  capped?: boolean;
  /** 서버가 알려준 상한. 숫자가 아니거나 정수가 아니면 무시한다. */
  cappedAt?: unknown;
  totalElements?: number;
  /** count 응답은 총 건수가 상한과 같고, 목록 응답은 총 건수가 상한보다 작지 않은 하한값이다. */
  kind: "count" | "list";
  /** 요청에 실어 보낸 상한. 서버 값을 믿을 수 없을 때 대신 쓴다. */
  requestedLimit?: number;
};

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

/**
 * 응답이 상한에 걸렸을 때 화면에 보여줄 상한을 정한다. 상한에 걸리지 않았으면 undefined를 돌려준다.
 * 구 서버(capped·cappedAt 없음)와 모순된 응답에서도 정확한 값처럼 보이는 건수를 만들지 않는다.
 */
export function resolveCap(input: CapInput): number | undefined {
  if (input.capped !== true) return undefined;
  const fallback = isPositiveInteger(input.requestedLimit)
    ? input.requestedLimit
    : DEFAULT_COUNT_CAP;
  const { cappedAt, totalElements } = input;
  if (!isPositiveInteger(cappedAt)) return fallback;
  if (totalElements !== undefined) {
    if (input.kind === "count" && cappedAt !== totalElements) return fallback;
    if (input.kind === "list" && cappedAt > totalElements) return fallback;
  }
  return cappedAt;
}

/** hasNext가 없는 구 응답에서는 총 건수(하한 포함)로 다음 쪽이 있는지 정한다. */
export function resolveHasNext(input: {
  hasNext?: boolean;
  page: number;
  size: number;
  totalElements: number;
}): boolean {
  if (typeof input.hasNext === "boolean") return input.hasNext;
  return (input.page + 1) * input.size < input.totalElements;
}
