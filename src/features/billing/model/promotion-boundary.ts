const BOUNDARY_POLL_MS = 30_000;
/** 서버 시계가 이 기기보다 늦어도 바뀐 상태를 받도록 경계가 지난 뒤 이만큼은 되풀이해 읽는다. */
const BOUNDARY_GRACE_MS = 10 * 60_000;
/** setTimeout이 다룰 수 있는 가장 긴 대기 시간. 넘으면 곧바로 실행된다. */
export const MAX_DELAY_MS = 2 ** 31 - 1;

export type Boundaries = readonly (string | null | undefined)[];

/**
 * 신청 시작·마감이나 첫 결제 기한이 지나면 열어 둔 화면도 서버의 새 상태로 바뀌도록 다음에 읽을 때까지의 시간을 준다.
 * 열림·마감은 화면이 판단하지 않는다. 다시 읽을 시각만 정하고 상태는 서버 응답을 따른다.
 */
export function promotionBoundaryDelay(boundaries: Boundaries, nowMs: number): number | false {
  const times = boundaries.map((at) => Date.parse(at ?? "")).filter(Number.isFinite);
  const justPassed = times.some((at) => at <= nowMs && nowMs - at < BOUNDARY_GRACE_MS);
  const next = Math.min(...times.filter((at) => at > nowMs)) - nowMs;
  if (justPassed) return Math.min(next, BOUNDARY_POLL_MS);
  return Number.isFinite(next) ? Math.min(next, MAX_DELAY_MS) : false;
}

/** 마지막으로 읽은 뒤 지금까지 사이에 경계가 지났는지. */
export function crossedBoundary(boundaries: Boundaries, readAtMs: number, nowMs: number): boolean {
  return boundaries.map((at) => Date.parse(at ?? "")).some((at) => at > readAtMs && at <= nowMs);
}
