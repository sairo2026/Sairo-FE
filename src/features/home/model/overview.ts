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

/**
 * 고객 시간을 기다리는 까닭. 링크를 만들었다는 것까지만 알고 고객에게 전했는지는 모르므로 보냈다고 적지 않는다.
 * 모르는 값이면 나누지 않은 문구를 그대로 쓴다.
 */
const LINK_STATE: Record<string, { label: string; tone: BadgeTone }> = {
  NOT_ISSUED: { label: "고객에게 링크 보내기", tone: "orange" },
  OPEN: { label: "고객 답을 기다리는 중", tone: "amber" },
  EXPIRED: { label: "링크 기한 지남, 다시 보내기", tone: "red" },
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
  const linkState =
    item.reason === "CUSTOMER_TIME" ? LINK_STATE[item.customerLinkState ?? ""] : null;
  return (
    linkState ??
    REASON[item.reason ?? ""] ?? {
      label: KIND_LABEL[item.kind] ?? "항목",
      tone: "gray",
    }
  );
}

/**
 * 이 항목을 여는 주소. null이면 업무는 창으로 열고, 모르는 종류는 열 수 없다.
 * 계약에서 생긴 업무는 그 계약으로 보낸다. 방문에서 생긴 업무의 원본 번호는 방문 일정 항목이라 열 화면이 없다.
 */
export function overviewHref(item: OverviewItem): string | null {
  switch (item.kind) {
    case "TASK":
      return item.sourceType?.startsWith("CONTRACT_") && item.sourceId
        ? `/contracts/${item.sourceId}`
        : null;
    case "CUSTOMER":
      return `/customers/${item.id}`;
    case "PROPERTY":
      return `/properties/${item.id}`;
    case "CONTRACT":
      return `/contracts/${item.id}`;
    case "COORDINATION":
      return `/coordinations/${item.id}`;
    case "VISIT":
      // 방문 일정 항목 번호로는 열 수 없어 조율 번호가 없으면 목록으로 보낸다.
      return item.parentId ? `/coordinations/${item.parentId}` : "/coordinations";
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

/** 다시 연락할 업무는 따로 묶어 보이므로 오늘 업무와 지난 업무에서는 뺀다. */
export function withoutRecontact(items: OverviewItem[], overview: HomeOverview): OverviewItem[] {
  const shown = new Set(overview.recontact?.items.map((item) => item.id));
  return items.filter((item) => item.kind !== "TASK" || !shown.has(item.id));
}

/** 서버가 이미 본인 담당만 주지만, 열 수 없는 화면으로 가는 항목은 화면에서도 뺀다. */
export function overviewForRole(overview: HomeOverview, isDeputy: boolean): HomeOverview {
  if (!isDeputy) return overview;
  const keep = (items: OverviewItem[]) =>
    items.filter(
      (item) => !CLOSED_TO_DEPUTY.includes(item.kind) && !item.sourceType?.startsWith("CONTRACT_"),
    );
  const section = (value: HomeOverview["today"]) => ({ ...value, items: keep(value.items) });
  return {
    ...overview,
    priority: keep(overview.priority),
    today: section(overview.today),
    overdue: section(overview.overdue),
    recontact: overview.recontact ? section(overview.recontact) : overview.recontact,
    waiting: section(overview.waiting),
    recent: section(overview.recent),
  };
}
