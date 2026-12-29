import { ITEM_RESULT_LABEL } from "@/features/visit/model/labels";
import { coordinationRequestsPath } from "@/features/visit/model/visit-routes";
import type { BadgeTone } from "@/shared/components/ui/badge";
import { formatSeoulDate, formatSeoulDateTime, formatSeoulTime } from "@/shared/lib/format";
import type { HomeOverview, OverviewItem } from "../api/wire";

/** 서버가 한 번에 주는 먼저 할 일의 최대 수. 더 있는지 알려 주지 않는 서버에서 꽉 차면 일부일 수 있다고 알린다. */
export const PRIORITY_LIMIT = 10;

const REASON: Record<string, { label: string; tone: BadgeTone }> = {
  VISIT_PROBLEM: { label: "다시 잡을 방문", tone: "red" },
  VISIT_TODAY: { label: "오늘 방문", tone: "teal" },
  OVERDUE: { label: "기한 지남", tone: "red" },
  DUE_TODAY: { label: "오늘 업무", tone: "blue" },
  CUSTOMER_TIME: { label: "고객 시간 입력 대기", tone: "amber" },
  VISIT_CONFIRM: { label: "최종 확인 필요", tone: "orange" },
  APPROVER_ANSWER: { label: "승인자 답변 대기", tone: "amber" },
};

const KIND_LABEL: Record<string, string> = {
  TASK: "업무",
  VISIT: "방문",
  COORDINATION: "방문",
  VISIT_REQUEST: "방문 신청",
  CUSTOMER: "고객",
  PROPERTY: "매물",
  CONTRACT: "계약",
};

/** 중개보조원에게 열려 있지 않은 화면의 항목 */
const CLOSED_TO_DEPUTY: readonly string[] = ["CUSTOMER", "PROPERTY", "CONTRACT"];

export function overviewBadge(item: OverviewItem): { label: string; tone: BadgeTone } {
  return (
    REASON[item.reason ?? ""] ?? {
      label: KIND_LABEL[item.kind] ?? "항목",
      tone: "gray",
    }
  );
}

/** 이 항목을 여는 주소. 업무는 창으로 열고, 모르는 종류는 열 수 없으므로 null이다. */
export function overviewHref(item: OverviewItem, isRecent = false): string | null {
  switch (item.kind) {
    case "CUSTOMER":
      return `/customers/${item.id}`;
    case "PROPERTY":
      return `/properties/${item.id}`;
    case "CONTRACT":
      return `/contracts/${item.id}`;
    case "COORDINATION":
      return `/coordinations/${item.id}`;
    case "VISIT":
      if (item.parentId) return `/coordinations/${item.parentId}`;
      // 최근 연 방문은 방문 조율 번호로 기록한다. 그 밖의 방문 번호는 조율 번호가 아니다.
      return isRecent ? `/coordinations/${item.id}` : "/coordinations";
    case "VISIT_REQUEST":
      return item.parentId ? coordinationRequestsPath(item.parentId) : "/coordinations";
    default:
      return null;
  }
}

/** 오늘이면 시각만, 다른 날이면 날짜까지 보인다. */
export function overviewWhen(item: OverviewItem, today: string): string | null {
  if (item.at) {
    return formatSeoulDate(item.at) === today
      ? formatSeoulTime(item.at)
      : formatSeoulDateTime(item.at);
  }
  if (!item.date) return null;
  return item.date === today ? "시각 없음" : item.date;
}

/** 이미 끝났거나 취소된 방문을 앞으로 갈 방문과 구분한다. */
export function overviewResult(item: OverviewItem): string | null {
  if (item.kind !== "VISIT" || !item.status || item.status === "SCHEDULED") return null;
  return (ITEM_RESULT_LABEL as Record<string, string>)[item.status] ?? null;
}

/** 서버가 이미 본인 담당만 주지만, 열 수 없는 화면으로 가는 항목은 화면에서도 뺀다. */
export function overviewForRole(overview: HomeOverview, isDeputy: boolean): HomeOverview {
  if (!isDeputy) return overview;
  const keep = (items: OverviewItem[]) =>
    items.filter((item) => !CLOSED_TO_DEPUTY.includes(item.kind));
  const section = (value: HomeOverview["today"]) => ({ ...value, items: keep(value.items) });
  return {
    ...overview,
    priority: keep(overview.priority),
    today: section(overview.today),
    overdue: section(overview.overdue),
    waiting: section(overview.waiting),
    recent: section(overview.recent),
  };
}
