import { CONTRACT_STATUS_LABEL } from "@/features/contract/model/labels";
import type { BadgeTone } from "@/shared/components/ui/badge";
import { formatSeoulTime } from "@/shared/lib/format";
import type { CalendarItem } from "../api/calendar.api";

export type CalendarType = "TASK" | "VISIT" | "CONTRACT" | "SETTLEMENT";

export const CALENDAR_TYPES: ReadonlyArray<{ value: CalendarType; label: string }> = [
  { value: "TASK", label: "업무" },
  { value: "VISIT", label: "방문" },
  { value: "CONTRACT", label: "계약" },
  { value: "SETTLEMENT", label: "정산" },
];

/** 중개보조원에게는 서버가 계약과 정산을 주지 않는다. */
export const DEPUTY_CALENDAR_TYPES = CALENDAR_TYPES.slice(0, 2);

export function isCalendarType(value: string): value is CalendarType {
  return CALENDAR_TYPES.some((type) => type.value === value);
}

const KIND: Record<string, { label: string; tone: BadgeTone }> = {
  TASK: { label: "업무", tone: "green" },
  VISIT: { label: "방문", tone: "red" },
  CONTRACT_SIGNED: { label: "계약 체결", tone: "blue" },
  PAYMENT_DUE: { label: "대금 예정", tone: "blue" },
  BALANCE_DUE: { label: "잔금 예정", tone: "blue" },
  LEASE_START: { label: "입주", tone: "blue" },
  LEASE_END: { label: "만기", tone: "blue" },
  FEE_DUE: { label: "중개보수 수납", tone: "amber" },
};

export function kindBadge(kind: string): { label: string; tone: BadgeTone } {
  return KIND[kind] ?? { label: "일정", tone: "gray" };
}

const VISIT_STATUS: Record<string, string> = {
  SCHEDULED: "예정",
  COMPLETED: "방문 완료",
  NO_SHOW: "불참",
};

/** 원본의 현재 상태. 모르는 값은 내부 코드를 보이지 않고 비운다. */
export function statusLabel(item: CalendarItem, today: string): string | null {
  const status = item.status ?? "";
  switch (item.kind) {
    case "TASK":
      return item.done ? "완료" : item.date < today ? "기한 지남" : "미완료";
    case "VISIT":
      return VISIT_STATUS[status] ?? null;
    case "PAYMENT_DUE":
    case "BALANCE_DUE":
      return item.done ? "입금 완료" : "입금 완료 전";
    case "FEE_DUE":
      // 계약의 정산 상태(잔금)는 중개보수와 다를 수 있어, 실제 수납으로 판정한 done만 본다.
      return item.done ? "수납 완료" : "수납 완료 전";
    default:
      return CONTRACT_STATUS_LABEL[status] ?? null;
  }
}

export function timeLabel(item: CalendarItem): string {
  if (item.startAt) {
    const start = formatSeoulTime(item.startAt);
    return item.endAt ? `${start} ~ ${formatSeoulTime(item.endAt)}` : start;
  }
  return item.time ? item.time.slice(0, 5) : "종일";
}

/** 원래 기록의 화면. 업무는 화면 대신 창으로 열어 null이다. */
export function itemHref(item: CalendarItem): string | null {
  if (item.kind === "TASK" || !item.parentId) return null;
  if (item.kind === "VISIT") return `/coordinations/${item.parentId}`;
  return item.kind in KIND ? `/contracts/${item.parentId}` : null;
}
