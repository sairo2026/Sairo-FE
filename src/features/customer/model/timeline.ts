import { CONTRACT_STATUS_LABEL } from "@/features/contract/model/labels";
import { COORDINATION_STATUS_LABEL } from "@/features/visit/model/labels";
import type { BadgeTone } from "@/shared/components/ui/badge";
import type { TimelineItem } from "../api/timeline.api";
import { CONSULTATION_TYPE_LABEL, contactMethodLabel } from "./labels";

export const TIMELINE_FILTERS = [
  { key: "all", label: "모든 종류", types: [] },
  { key: "consultation", label: "상담", types: ["CONSULTATION"] },
  { key: "visit", label: "방문", types: ["VISIT"] },
  { key: "contract", label: "계약", types: ["CONTRACT"] },
  { key: "task", label: "업무", types: ["TASK"] },
  { key: "assignment", label: "담당 변경", types: ["ASSIGNMENT"] },
  { key: "customer", label: "고객 등록", types: ["CUSTOMER"] },
] as const satisfies ReadonlyArray<{ key: string; label: string; types: readonly string[] }>;
export type TimelineFilterKey = (typeof TIMELINE_FILTERS)[number]["key"];

const ASSIGNMENT_LABEL: Record<string, string> = {
  ASSIGN: "담당자를 정했습니다",
  HANDOVER: "담당 업무를 넘겼습니다",
  RECALL: "담당을 거두었습니다",
  CLAIM: "담당을 직접 맡았습니다",
  SHARE: "함께 볼 구성원을 더했습니다",
  UNSHARE: "함께 보기를 끝냈습니다",
};

/** 업무 이력의 앞말. 서버가 업무 종류를 알려 주는 것만 따로 부르고, 제목으로 짐작하지 않는다. */
const TASK_KIND_LABEL: Record<string, string> = { RECONTACT: "재연락" };

function taskNoun(item: TimelineItem): string {
  return (item.taskKind && TASK_KIND_LABEL[item.taskKind]) || "업무";
}

const UNKNOWN = "확인 필요";

function known(labels: Readonly<Record<string, string>>, value: string | null | undefined): string {
  return value ? (labels[value] ?? UNKNOWN) : UNKNOWN;
}

function statusChange(
  labels: Readonly<Record<string, string>>,
  { fromStatus, toStatus }: TimelineItem,
): string {
  const next = known(labels, toStatus);
  return fromStatus ? `${known(labels, fromStatus)} → ${next}` : next;
}

export type TimelineEntry = {
  label: string;
  tone: BadgeTone;
  text: string;
  detail?: string;
  /** 아직 오지 않은 일. */
  isUpcoming?: boolean;
  /** 원본을 볼 수 있는 화면. 없으면 이 고객 화면 안에서 본다. */
  href?: string;
  linkLabel?: string;
};

function sourceLink(path: string, id: number | null | undefined, linkLabel: string) {
  return id ? { href: `${path}/${id}`, linkLabel } : {};
}

/** 방문 약속의 결과. 앞날의 약속은 결과 대신 '예정'으로 보인다. */
const APPOINTMENT_LABEL: Record<string, string> = {
  SCHEDULED: "방문 결과를 아직 적지 않았습니다",
  COMPLETED: "방문했습니다",
  NO_SHOW: "불참했습니다",
  CANCELLED: "약속을 취소했습니다",
};

function describeAppointment(item: TimelineItem, now: number): TimelineEntry {
  const isUpcoming = item.toStatus === "SCHEDULED" && Date.parse(item.at) > now;
  return {
    label: "방문 약속",
    tone: "teal",
    text: item.title ?? "매물 확인 필요",
    detail: isUpcoming ? undefined : known(APPOINTMENT_LABEL, item.toStatus),
    isUpcoming,
    ...sourceLink("/coordinations", item.sourceId, "방문 조율 보기"),
  };
}

function describeConsultation(item: TimelineItem): TimelineEntry {
  const type = known(CONSULTATION_TYPE_LABEL, item.toStatus);
  const detail = item.detail ?? undefined;
  // 문자를 자동으로 모은 것으로 읽히지 않도록 직원이 적은 기록임을 함께 보인다.
  if (item.contactMethod === "SMS") {
    return { label: "문자", tone: "blue", text: `${type} · 직원이 직접 적은 기록`, detail };
  }
  const method = item.contactMethod ? ` · ${contactMethodLabel(item.contactMethod)}` : "";
  return { label: "상담", tone: "blue", text: `${type}${method}`, detail };
}

/**
 * 이력 한 건을 화면 문구로 바꾼다. 서버의 영어 상태값은 그대로 내보내지 않는다.
 * 방문 약속과 처음 보는 종류만 now보다 뒤인지 보고 예정으로 구분한다. 나머지는 이미 일어난 일이다.
 */
export function describeTimelineItem(item: TimelineItem, now: number): TimelineEntry {
  const subject = item.subjectName ? `담당 ${item.subjectName}` : undefined;
  switch (item.kind) {
    case "CONSULTATION":
      return describeConsultation(item);
    case "VISIT_APPOINTMENT":
      return describeAppointment(item, now);
    case "VISIT_STATUS":
      return {
        label: "방문",
        tone: "teal",
        text: statusChange(COORDINATION_STATUS_LABEL, item),
        ...sourceLink("/coordinations", item.sourceId, "방문 조율 보기"),
      };
    case "CONTRACT_STATUS":
      return {
        label: "계약",
        tone: "green",
        text: statusChange(CONTRACT_STATUS_LABEL, item),
        detail: item.title ?? undefined,
        ...sourceLink("/contracts", item.sourceId, "계약 보기"),
      };
    case "TASK_CREATED":
      return {
        label: `${taskNoun(item)} 추가`,
        tone: "amber",
        text: item.title ?? "업무",
        detail: subject,
      };
    case "TASK_DONE":
      return {
        label: `${taskNoun(item)} 완료`,
        tone: "gray",
        text: item.title ?? "업무",
        detail: subject,
      };
    case "ASSIGNMENT":
      return {
        label: "담당 변경",
        tone: "gray",
        text: known(ASSIGNMENT_LABEL, item.toStatus),
        detail: item.subjectName ? `대상 ${item.subjectName}` : undefined,
      };
    case "CUSTOMER_CREATED":
      return { label: "고객 등록", tone: "gray", text: "고객을 등록했습니다" };
    case "CUSTOMER_MERGED":
      return { label: "고객 병합", tone: "gray", text: "중복 고객을 이 고객으로 합쳤습니다" };
    default:
      return {
        label: "기록",
        tone: "gray",
        text: item.title ?? "이 화면에서 아직 보여 줄 수 없는 종류의 기록입니다",
        isUpcoming: Date.parse(item.at) > now,
      };
  }
}
