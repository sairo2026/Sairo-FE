import { formatSeoulDate } from "@/shared/lib/format";
import type { ContactDates } from "../api/wire";

export function lastContactText({ lastContactAt }: ContactDates): string {
  return lastContactAt ? formatSeoulDate(lastContactAt) : "상담 기록 없음";
}

/** 다음 연락일이 오늘보다 앞이면 지난 것이다. 오늘은 지난 것으로 보지 않는다. */
export function isContactOverdue({ nextContactOn }: ContactDates, now: Date): boolean {
  return Boolean(nextContactOn) && (nextContactOn ?? "") < formatSeoulDate(now);
}
