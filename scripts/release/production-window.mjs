/**
 * 운영 변경 허용 시간 판정. 한국시간 00:00:00 이상 07:00:00 미만에만 허용한다.
 * 한국은 서머타임이 없어 UTC+9로 고정 계산하며 실행 환경의 시간대 설정에 영향받지 않는다.
 */
export const WINDOW_END_HOUR = 7;
export const MAX_CLOCK_SKEW_MS = 60_000;
/** 배포 뒤 관찰하고 문제가 있으면 되돌릴 시간까지 창 안에 남아 있어야 한다. */
export const REQUIRED_REMAINING_MS = 30 * 60_000;

const DAY_MS = 86_400_000;
const KST_OFFSET_MS = 9 * 3_600_000;

/** 창이 닫힐 때까지 남은 시간(ms). 창 밖이면 0이다. */
export function remainingInWindow(nowMs) {
  if (!Number.isFinite(nowMs)) return 0;
  const sinceMidnight = (((nowMs + KST_OFFSET_MS) % DAY_MS) + DAY_MS) % DAY_MS;
  return Math.max(0, WINDOW_END_HOUR * 3_600_000 - sinceMidnight);
}

export function formatKst(nowMs) {
  return `${new Date(nowMs + KST_OFFSET_MS).toISOString().slice(0, 19).replace("T", " ")} KST`;
}

/**
 * 실행 환경의 시계와 바깥 시계 둘 이상이 서로 맞을 때만 현재 시각으로 인정한다.
 * 하나라도 읽지 못했거나 차이가 크면 시각을 모르는 것으로 보고 거절한다.
 */
export function agreeOnTime(localMs, remoteTimes) {
  const all = [localMs, ...remoteTimes];
  if (remoteTimes.length < 2 || !all.every(Number.isFinite)) {
    return { ok: false, reason: "바깥 시계를 확인하지 못했습니다." };
  }
  const latest = Math.max(...all);
  if (latest - Math.min(...all) > MAX_CLOCK_SKEW_MS) {
    return { ok: false, reason: "실행 환경의 시계가 바깥 시계와 맞지 않습니다." };
  }
  return { ok: true, earliestMs: Math.min(...all), latestMs: latest };
}

/** 시계 오차가 있어도 창을 벗어나지 않도록 가장 이른 시각과 가장 늦은 시각을 모두 본다. */
export function decide(time, requiredMs = REQUIRED_REMAINING_MS) {
  if (!time.ok) return { allowed: false, reason: time.reason };
  const remaining = remainingInWindow(time.latestMs);
  if (remaining === 0 || remainingInWindow(time.earliestMs) === 0) {
    return { allowed: false, reason: "운영 변경은 한국시간 00:00 이상 07:00 미만에만 합니다." };
  }
  if (remaining < requiredMs) {
    return { allowed: false, reason: "창이 닫히기 전에 확인하고 되돌릴 시간이 부족합니다." };
  }
  return { allowed: true, reason: "허용 시간입니다." };
}
