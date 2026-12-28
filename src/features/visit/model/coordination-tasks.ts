import type { SemanticStatus } from "@/shared/components/ui/badge";
import { LINK_VALIDITY_LABEL, linkValidity, statusStage } from "./labels";

import type { CoordinationDetail as Detail } from "../api/coordination-wire";

/** 지금 할 일 행이 가리키는 영역. 화면이 같은 이름의 구역으로 이어 준다. */
export type TaskTarget =
  "candidates" | "customer-time" | "schedule" | "requests" | "results" | "lifecycle";

export type TaskRow = {
  key: string;
  label: string;
  chip: { label: string; group: SemanticStatus };
  target?: TaskTarget;
};

export type CoordinationTasks = {
  title: string;
  description?: string;
  rows: TaskRow[];
};

/** 상세 화면의 네 단계. 지난 단계 행도 이 순서로 나열한다. */
export const DETAIL_STAGES = ["candidates", "customer-time", "schedule", "requests"] as const;
export type DetailStage = (typeof DETAIL_STAGES)[number];

/**
 * 상태에 맞춰 카드로 펼쳐 두는 단계. 나머지는 접힌 지난 단계 행으로 요약만 보인다.
 * 같은 상태에서 지금 실제로 처리하는 단계만 펼치며 데이터 값에는 따르지 않는다.
 * 일정 구성은 저장 직후 신청 준비 상태에서도 다시 저장할 수 있어 같은 자리에 둔다.
 */
export function openDetailStages(status: string): DetailStage[] {
  switch (status) {
    case "TIME_COLLECTING":
      return ["customer-time"];
    case "COORDINATABLE":
    case "RESCHEDULE_REQUIRED":
      return ["schedule"];
    case "FINAL_CONFIRMATION_REQUIRED":
      return ["schedule", "requests"];
    case "APPLYING":
      return ["requests"];
    default:
      return [];
  }
}

/** 신청 목록에서 센 값. */
export type RequestCounts = { pending: number; confirmed: number };

/** 신청 목록의 읽기 상태. 불러오는 중이거나 실패했을 때는 건수를 0건으로 단정하지 않는다. */
export type RequestSnapshot = RequestCounts | "loading" | "error";

/** 행이 가리키는 구역의 id. 화면이 같은 id의 구역을 그린다. */
export function taskTargetId(target: TaskTarget) {
  return target === "lifecycle" ? "lifecycle" : `stage-${target}`;
}

/** 건수에 따라 달라지는 칩이 사실처럼 보이지 않도록 읽는 중·실패 때는 중립 표시를 쓴다. */
function pendingChip(requests: RequestSnapshot, empty: TaskRow["chip"]): TaskRow["chip"] {
  if (requests === "loading") return { label: "확인 중", group: "neutral" };
  if (requests === "error") return { label: "확인 필요", group: "warning" };
  return requests.pending > 0 ? { label: `대기 ${requests.pending}건`, group: "progress" } : empty;
}

function confirmedChip(requests: RequestSnapshot, empty: TaskRow["chip"]): TaskRow["chip"] {
  if (requests === "loading") return { label: "확인 중", group: "neutral" };
  if (requests === "error") return { label: "확인 필요", group: "warning" };
  return requests.confirmed > 0
    ? { label: `${requests.confirmed}건 확정`, group: "success" }
    : empty;
}

function count(
  detail: Detail,
  predicate: (item: NonNullable<Detail["scheduleItems"]>[number]) => boolean,
) {
  return (detail.scheduleItems ?? []).filter(predicate).length;
}

function linkChip(detail: Detail, now: number): TaskRow["chip"] {
  const link = detail.customerLink;
  if (!link) return { label: "발급 전", group: "warning" };
  const validity = linkValidity(link, now);
  return {
    label: LINK_VALIDITY_LABEL[validity],
    group: validity === "ACTIVE" ? "success" : "warning",
  };
}

/**
 * 확정(CONFIRMED) 외 상태의 "지금 할 일" 카드 내용. 확정 상태는 전달 기록에 따라 따로 그린다.
 * 서버가 이미 준 조율 정보와 신청 건수만 쓰고, 상태 안내 문구는 기존 상태 설명을 그대로 쓴다.
 */
export function coordinationTasks(
  detail: Detail,
  requests: RequestSnapshot,
  now: number,
): CoordinationTasks | null {
  if (detail.customerId === null || detail.customerId === undefined) return null;
  const hasConfirmedVisit = (detail.scheduleItems ?? []).length > 0;
  const hint = statusStage(detail.status, hasConfirmedVisit).hint;
  switch (detail.status) {
    case "TIME_COLLECTING":
      return {
        title: "고객 링크를 발급해 전달해 주세요",
        description: hint,
        rows: [
          {
            key: "link",
            label: "고객 링크 발급·전달",
            chip: linkChip(detail, now),
            target: "customer-time",
          },
          {
            key: "times",
            label: "고객이 가능 시간 제출",
            chip: { label: "제출 대기", group: "neutral" },
            target: "customer-time",
          },
          {
            key: "schedule",
            label: "일정 구성",
            chip: { label: "제출 뒤 가능", group: "neutral" },
            target: "schedule",
          },
        ],
      };
    case "COORDINATABLE":
      return {
        title: "일정 구성을 저장해 주세요",
        description: hint,
        rows: [
          {
            key: "times",
            label: "고객 가능 시간 확인",
            chip: { label: `${detail.customerTimeSlots.length}구간 제출됨`, group: "success" },
            target: "customer-time",
          },
          {
            key: "schedule",
            label: "일정 구성 저장",
            chip: { label: "저장 전", group: "warning" },
            target: "schedule",
          },
          {
            key: "requests",
            label: "방문 신청",
            chip: { label: "저장 뒤 가능", group: "neutral" },
            target: "requests",
          },
        ],
      };
    case "FINAL_CONFIRMATION_REQUIRED":
      return {
        title: hasConfirmedVisit ? "남은 매물의 방문 신청을 내 주세요" : "방문 신청을 내 주세요",
        description: hint,
        rows: [
          {
            key: "schedule",
            label: "일정 구성 확인",
            chip: { label: "저장됨", group: "success" },
            target: "schedule",
          },
          {
            key: "requests",
            label: "방문 신청 제출",
            chip: pendingChip(requests, { label: "신청 전", group: "warning" }),
            target: "requests",
          },
          {
            key: "confirmed",
            label: "승인자 선택",
            chip: confirmedChip(requests, { label: "신청 뒤", group: "neutral" }),
            target: "requests",
          },
        ],
      };
    case "APPLYING":
      return {
        title: "승인자의 선택을 기다려 주세요",
        description: hint,
        rows: [
          {
            key: "requests",
            label: "방문 신청 현황 확인",
            chip: pendingChip(requests, { label: "대기 없음", group: "neutral" }),
            target: "requests",
          },
          {
            key: "confirmed",
            label: "승인자 선택",
            chip: confirmedChip(requests, { label: "선택 대기", group: "neutral" }),
            target: "requests",
          },
        ],
      };
    case "RESCHEDULE_REQUIRED": {
      const affected = count(
        detail,
        (item) => item.state === "RESCHEDULE_REQUIRED" && item.result === "SCHEDULED",
      );
      return {
        title: "바뀐 방문을 다시 구성해 주세요",
        description: hint,
        rows: [
          {
            key: "affected",
            label: "영향받은 방문 확인",
            chip:
              affected > 0
                ? { label: `재조율 필요 ${affected}건`, group: "warning" }
                : { label: "확인 필요", group: "warning" },
            target: "results",
          },
          {
            key: "schedule",
            label: "일정 다시 구성",
            chip: { label: "저장 필요", group: "warning" },
            target: "schedule",
          },
        ],
      };
    }
    case "VISIT_COMPLETED": {
      const done = count(detail, (item) => item.result === "COMPLETED");
      return {
        title: "방문이 끝났습니다",
        description: "남은 작업은 없습니다. 방문 결과는 아래에서 확인할 수 있습니다.",
        rows: [
          {
            key: "results",
            label: "방문 결과 확인",
            chip: { label: `방문 완료 ${done}건`, group: "success" },
            target: "results",
          },
        ],
      };
    }
    case "VISIT_INCOMPLETE": {
      const noShow = count(detail, (item) => item.result === "NO_SHOW");
      const cancelled = count(detail, (item) => item.result === "CANCELLED");
      const parts = [
        noShow > 0 ? `불참 ${noShow}건` : null,
        cancelled > 0 ? `취소 ${cancelled}건` : null,
      ].filter(Boolean);
      return {
        title: "방문 없이 끝난 조율입니다",
        description: "남은 작업은 없습니다. 방문 결과는 아래에서 확인할 수 있습니다.",
        rows: [
          {
            key: "results",
            label: "방문 결과 확인",
            chip: { label: parts.length > 0 ? parts.join(" · ") : "미방문 종료", group: "neutral" },
            target: "results",
          },
        ],
      };
    }
    case "CANCELLED":
      return {
        title: "취소된 조율입니다",
        description: "다시 진행하려면 새 기간으로 복제해 새 조율을 만들어 주세요.",
        rows: [
          {
            key: "clone",
            label: "새 기간으로 복제",
            chip: { label: "조율 관리에서", group: "neutral" },
            target: "lifecycle",
          },
        ],
      };
    default:
      return null;
  }
}
