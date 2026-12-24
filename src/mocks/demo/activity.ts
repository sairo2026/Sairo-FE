import type { CustomerDetail } from "@/features/customer/api/wire";
import type { HomeSummary } from "@/features/home/api/wire";
import type { PropertyDetailResponse } from "@/lib/api/contracts/property.schema";
import { buildMockApproval, buildMockCandidate, buildMockCoordination } from "../handlers/visit";
import type { MockApproval, MockCoordination } from "../handlers/visit";
import { buildMockOfficeRequest } from "../handlers/visit-request";
import type { MockNotice, MockOfficeRequest } from "../handlers/visit-request";
import { MOCK_STATUS_ORDER, buildMockNotification, buildMockTask } from "../handlers/work";
import type { MockNotification, MockTask } from "../handlers/work";
import {
  DEMO_OFFICE_NAME,
  demoCustomerName,
  demoPropertySpec,
  followupTaskIdOf,
  staffName,
} from "./catalog";
import type { DemoCatalog } from "./catalog";
import { addMinutes, kstAt, kstDate, kstStamp } from "./clock";

type ItemResult = "SCHEDULED" | "COMPLETED" | "NO_SHOW" | "CANCELLED";

type ItemSpec = {
  candidate: number;
  day: number;
  hour: number;
  minute?: number;
  result: ItemResult;
};

type CoordSpec = {
  id: number;
  customer: number;
  manager: number;
  status: string;
  candidates: number[];
  createdDaysAgo: number;
  items?: ItemSpec[];
  slots?: Array<{ day: number; from: number; to: number }>;
  linkOpen?: boolean;
  designSample?: boolean;
  /** 확정 뒤 계약이 체결돼 닫힌 후보의 순번(candidates 기준). */
  closed?: number[];
};

const COORDINATION_SPECS: CoordSpec[] = [
  {
    id: 801,
    customer: 301,
    manager: 2,
    status: "TIME_COLLECTING",
    candidates: [501, 510],
    createdDaysAgo: 1,
    linkOpen: true,
  },
  {
    id: 802,
    customer: 302,
    manager: 4,
    status: "TIME_COLLECTING",
    candidates: [502],
    createdDaysAgo: 2,
    linkOpen: true,
  },
  {
    id: 803,
    customer: 303,
    manager: 2,
    status: "COORDINATABLE",
    candidates: [503, 504],
    createdDaysAgo: 4,
    slots: [
      { day: 2, from: 10, to: 14 },
      { day: 4, from: 14, to: 18 },
    ],
  },
  {
    id: 804,
    customer: 304,
    manager: 4,
    status: "COORDINATABLE",
    candidates: [510, 511],
    createdDaysAgo: 3,
    slots: [{ day: 3, from: 13, to: 17 }],
  },
  {
    id: 805,
    customer: 305,
    manager: 2,
    status: "FINAL_CONFIRMATION_REQUIRED",
    candidates: [504, 509],
    createdDaysAgo: 6,
    slots: [{ day: 5, from: 10, to: 16 }],
  },
  {
    id: 806,
    customer: 306,
    manager: 2,
    status: "APPLYING",
    candidates: [501],
    createdDaysAgo: 5,
    slots: [{ day: 3, from: 10, to: 12 }],
  },
  {
    id: 807,
    customer: 301,
    manager: 4,
    status: "APPLYING",
    candidates: [503, 509],
    createdDaysAgo: 7,
    slots: [{ day: 3, from: 14, to: 17 }],
  },
  {
    id: 808,
    customer: 302,
    manager: 2,
    status: "RESCHEDULE_REQUIRED",
    candidates: [502],
    createdDaysAgo: 9,
    items: [{ candidate: 0, day: 4, hour: 11, result: "SCHEDULED" }],
  },
  {
    id: 809,
    customer: 303,
    manager: 2,
    status: "CONFIRMED",
    candidates: [505],
    createdDaysAgo: 8,
    // 디자인 견본(정수민 · 12월 4일 15:00~15:30 확정)과 같은 표시를 위해 날짜를 올해 12월 4일로 고정한다.
    designSample: true,
    items: [{ candidate: 0, day: 0, hour: 15, result: "SCHEDULED" }],
  },
  {
    id: 810,
    customer: 304,
    manager: 4,
    status: "CONFIRMED",
    candidates: [503, 504],
    createdDaysAgo: 6,
    items: [
      { candidate: 0, day: 0, hour: 14, result: "SCHEDULED" },
      { candidate: 1, day: 3, hour: 15, result: "SCHEDULED" },
    ],
  },
  {
    id: 811,
    customer: 305,
    manager: 1,
    status: "CONFIRMED",
    candidates: [510, 511],
    createdDaysAgo: 5,
    items: [
      { candidate: 0, day: 0, hour: 16, minute: 30, result: "SCHEDULED" },
      { candidate: 1, day: 6, hour: 10, result: "SCHEDULED" },
    ],
  },
  {
    id: 812,
    customer: 306,
    manager: 2,
    status: "CONFIRMED",
    candidates: [504, 508],
    createdDaysAgo: 4,
    closed: [1],
    items: [
      { candidate: 0, day: 0, hour: 11, result: "SCHEDULED" },
      { candidate: 1, day: 8, hour: 14, result: "SCHEDULED" },
    ],
  },
  {
    id: 813,
    customer: 301,
    manager: 2,
    status: "VISIT_COMPLETED",
    candidates: [501],
    createdDaysAgo: 12,
    items: [{ candidate: 0, day: -2, hour: 15, result: "COMPLETED" }],
  },
  {
    id: 814,
    customer: 303,
    manager: 4,
    status: "VISIT_COMPLETED",
    candidates: [502, 503],
    createdDaysAgo: 14,
    items: [
      { candidate: 0, day: -5, hour: 11, result: "COMPLETED" },
      { candidate: 1, day: -5, hour: 12, result: "COMPLETED" },
    ],
  },
  {
    id: 815,
    customer: 305,
    manager: 2,
    status: "VISIT_COMPLETED",
    candidates: [509],
    createdDaysAgo: 18,
    items: [{ candidate: 0, day: -9, hour: 14, result: "COMPLETED" }],
  },
  {
    id: 816,
    customer: 304,
    manager: 4,
    status: "VISIT_INCOMPLETE",
    candidates: [510],
    createdDaysAgo: 10,
    items: [{ candidate: 0, day: -4, hour: 16, result: "NO_SHOW" }],
  },
  {
    id: 817,
    customer: 302,
    manager: 2,
    status: "CANCELLED",
    candidates: [511],
    createdDaysAgo: 20,
  },
];

const ENDED = ["VISIT_COMPLETED", "VISIT_INCOMPLETE", "CANCELLED"];
const VISIT_MINUTES = 30;

export type DemoActivity = {
  coordinations: MockCoordination[];
  approvals: MockApproval[];
  requests: MockOfficeRequest[];
  notices: MockNotice[];
  tasks: MockTask[];
  notifications: MockNotification[];
  todayVisits: HomeSummary["todayScheduledVisits"];
  calendarVisits: Array<HomeSummary["todayScheduledVisits"][number] & { status: string }>;
  calendarDays: HomeSummary["calendarDays"];
  followupTasks: HomeSummary["openFollowupTasks"];
  statusCounts: Array<{ status: string; count: number }>;
  visitRequestSummary: HomeSummary["visitRequestSummary"];
  unreadVisitRequestNoticeCount: number;
  consultations: Array<{
    consultationId: number;
    customerId: number;
    consultationType: "FIRST_INQUIRY" | "FOLLOWUP";
    occurredAt: string;
    content: string;
    authorMembershipId: number;
    authorName: string;
    revisionCount: number;
    officeId: number;
    version: number;
  }>;
  customers: CustomerDetail[];
  properties: PropertyDetailResponse[];
};

function approvalIdOf(propertyId: number): number {
  return 7000 + (propertyId - 500);
}

function buildApprovals(nowMs: number): MockApproval[] {
  return Array.from({ length: 12 }, (_, index) => {
    const propertyId = 501 + index;
    const spec = demoPropertySpec(propertyId);
    const owner = spec.owner;
    const isOwner = propertyId % 2 === 1;
    return buildMockApproval({
      approvalId: approvalIdOf(propertyId),
      propertyId,
      approverType: isOwner ? "OWNER" : "OCCUPANT",
      approverName:
        propertyId === 505
          ? "나연희"
          : isOwner
            ? demoCustomerName(owner)
            : `시연점유인${String(index + 1).padStart(2, "0")}`,
      approverPhone: `010-0000-${7000 + index + 1}`,
      validFrom: kstAt(nowMs, -30, 9),
      validUntil: kstAt(nowMs, 150, 18),
      recordedByMembershipId: spec.manager,
      recordedAt: kstAt(nowMs, -30, 9),
      confirmedAt: kstAt(nowMs, -29, 9),
      recordedByName: staffName(spec.manager),
    });
  });
}

function buildCoordinations(nowMs: number): MockCoordination[] {
  let nextItemId = 5001;
  return COORDINATION_SPECS.map((spec) => {
    const createdAt = kstAt(nowMs, -spec.createdDaysAgo, 10);
    const candidateProperties = spec.candidates.map((propertyId, index) => {
      const property = demoPropertySpec(propertyId);
      return buildMockCandidate({
        candidatePropertyId: spec.id * 10 + index + 1,
        propertyId,
        sortOrder: index + 1,
        propertyName: property.name,
        propertyAddress: property.address,
        propertyAddressDetail: property.detail,
        ownerOfficeName: DEMO_OFFICE_NAME,
        approvalId: approvalIdOf(propertyId),
        ...(spec.closed?.includes(index) ? { listingClosed: true } : {}),
      });
    });
    const scheduleItems = (spec.items ?? []).map((item) => {
      const startAt = spec.designSample
        ? `${kstDate(nowMs, 0).slice(0, 4)}-12-04T${String(item.hour).padStart(2, "0")}:${String(item.minute ?? 0).padStart(2, "0")}:00+09:00`
        : kstAt(nowMs, item.day, item.hour, item.minute ?? 0);
      const done = item.result === "COMPLETED" || item.result === "NO_SHOW";
      return {
        itemId: nextItemId++,
        candidatePropertyId: spec.id * 10 + item.candidate + 1,
        scheduledStartAt: startAt,
        scheduledEndAt: addMinutes(startAt, VISIT_MINUTES),
        result: item.result,
        state: (spec.status === "RESCHEDULE_REQUIRED" ? "RESCHEDULE_REQUIRED" : "VALID") as
          "VALID" | "RESCHEDULE_REQUIRED",
        resultRecordedAt: done ? addMinutes(startAt, 60) : null,
        correctionCount: 0,
        travelFeasibleToNext: null,
      };
    });
    const lastDay = Math.max(
      14 - spec.createdDaysAgo,
      ...(spec.items ?? []).map((item) => item.day + 1),
    );
    const ended = ENDED.includes(spec.status);
    const responded = spec.status !== "TIME_COLLECTING";
    const linkLive = !ended && spec.status !== "CONFIRMED";
    const firstProperty = demoPropertySpec(spec.candidates[0] ?? 501);
    return buildMockCoordination({
      coordinationId: spec.id,
      status: spec.status,
      customerId: spec.customer,
      customerName: demoCustomerName(spec.customer),
      managerMembershipId: spec.manager,
      managerName: spec.designSample ? "심사 테스트" : staffName(spec.manager),
      periodStartDate: spec.designSample
        ? `${kstDate(nowMs, 0).slice(0, 4)}-12-04`
        : kstDate(nowMs, -spec.createdDaysAgo),
      periodEndDate: spec.designSample
        ? `${kstDate(nowMs, 0).slice(0, 4)}-12-06`
        : kstDate(nowMs, lastDay),
      candidateProperties,
      customerRespondedAt: responded
        ? kstAt(nowMs, -Math.max(0, spec.createdDaysAgo - 1), 18)
        : null,
      customerTimeSlots: spec.designSample
        ? [
            {
              startsAt: `${kstDate(nowMs, 0).slice(0, 4)}-12-04T10:00:00+09:00`,
              endsAt: `${kstDate(nowMs, 0).slice(0, 4)}-12-04T18:00:00+09:00`,
            },
          ]
        : (spec.slots ?? []).map((slot) => ({
            startsAt: kstAt(nowMs, slot.day, slot.from),
            endsAt: kstAt(nowMs, slot.day, slot.to),
          })),
      customerLink: spec.designSample
        ? {
            linkId: 9000 + spec.id,
            issuedAt: createdAt,
            expiresAt: kstAt(nowMs, -1, 23),
            revokedAt: null,
            responseVersion: 1,
          }
        : linkLive
          ? {
              linkId: 9000 + spec.id,
              issuedAt: createdAt,
              expiresAt: kstAt(nowMs, 7 - spec.createdDaysAgo + (spec.linkOpen ? 0 : 3), 23),
              revokedAt: null,
              responseVersion: 1,
            }
          : null,
      confirmedScheduleVersion: scheduleItems.length > 0 ? 1 : null,
      rescheduleAlert:
        spec.status === "RESCHEDULE_REQUIRED"
          ? {
              triggerType: "SCHEDULE_CHANGED",
              reason: `${firstProperty.name} 출입 가능 시간이 바뀌어 일정을 다시 조율해야 합니다.`,
              raisedAt: kstAt(nowMs, -1, 10),
              approvalId: approvalIdOf(firstProperty.id),
            }
          : null,
      scheduleItems,
      createdAt,
      updatedAt: kstAt(nowMs, -Math.max(0, spec.createdDaysAgo - 2), 12),
    });
  });
}

function buildRequests(nowMs: number, coordinations: MockCoordination[]): MockOfficeRequest[] {
  const requests: MockOfficeRequest[] = [];
  let nextRequestId = 9501;
  const push = (
    coordination: MockCoordination,
    candidateIndex: number,
    status: string,
    startAt: string,
    extra: Partial<MockOfficeRequest> = {},
  ) => {
    const candidate = coordination.candidateProperties[candidateIndex];
    if (!candidate) return;
    requests.push(
      buildMockOfficeRequest({
        requestId: nextRequestId++,
        approvalId: approvalIdOf(candidate.propertyId),
        propertyId: candidate.propertyId,
        applicantMembershipId: coordination.managerMembershipId,
        coordinationId: coordination.coordinationId,
        candidatePropertyId: candidate.candidatePropertyId,
        requestedStartAt: startAt,
        requestedEndAt: addMinutes(startAt, VISIT_MINUTES),
        status,
        submittedAt: kstAt(nowMs, -1, 14),
        updatedAt: kstAt(nowMs, -1, 14),
        ...extra,
      }),
    );
  };
  for (const coordination of coordinations) {
    const id = coordination.coordinationId;
    if (id === 806) push(coordination, 0, "PENDING", kstAt(nowMs, 3, 10));
    if (id === 807) {
      push(coordination, 0, "PENDING", kstAt(nowMs, 3, 14));
      push(coordination, 1, "TIME_CLOSED", kstAt(nowMs, 3, 14), {
        closedAt: kstAt(nowMs, -1, 16),
        statusReason: "TIME_CLOSED",
      });
    }
    if (id === 808) {
      push(coordination, 0, "REVALIDATION_FAILED", kstAt(nowMs, 4, 11), {
        closedAt: kstAt(nowMs, -1, 10),
        statusReason: "REVALIDATION_FAILED",
      });
    }
    if (coordination.status === "CONFIRMED") {
      for (const item of coordination.scheduleItems ?? []) {
        const index = coordination.candidateProperties.findIndex(
          (candidate) => candidate.candidatePropertyId === item.candidatePropertyId,
        );
        if (item.scheduledStartAt) {
          push(coordination, index, "CONFIRMED", item.scheduledStartAt, {
            closedAt: kstAt(nowMs, -1, 18),
          });
        }
      }
    }
  }
  return requests;
}

function buildNotices(nowMs: number, requests: MockOfficeRequest[]): MockNotice[] {
  const timeClosed = requests.find((item) => item.status === "TIME_CLOSED");
  const failed = requests.find((item) => item.status === "REVALIDATION_FAILED");
  const confirmed = requests.find((item) => item.status === "CONFIRMED");
  const notice = (
    noticeId: number,
    request: MockOfficeRequest | undefined,
    noticeType: string,
    hoursAgo: number,
    read: boolean,
  ) =>
    request
      ? [
          {
            noticeId,
            requestId: request.requestId,
            coordinationId: request.coordinationId,
            noticeType,
            channel: "IN_APP",
            createdAt: kstStamp(nowMs - hoursAgo * 3_600_000),
            readAt: read ? kstStamp(nowMs - (hoursAgo - 1) * 3_600_000) : null,
          } as MockNotice,
        ]
      : [];
  return [
    ...notice(9701, timeClosed, "TIME_CLOSED", 20, false),
    ...notice(9702, failed, "REVALIDATION_FAILED", 22, false),
    ...notice(9703, confirmed, "CONFIRMED", 30, true),
  ];
}

type TaskSpec = {
  title: string;
  day: number;
  assignee: number;
  status?: "TODO" | "DONE";
  customer?: number;
  property?: number;
  source?: "MANUAL" | "VISIT";
  sourceId?: number;
  memo?: string;
  time?: string;
};

const MANUAL_TASK_SPECS: TaskSpec[] = [
  { title: "계약서 초안 회신 확인", day: -3, assignee: 2, customer: 303, property: 503 },
  { title: "보증금 입금 확인 전화", day: -1, assignee: 4, customer: 304, property: 502 },
  {
    title: "방문 안내 문자 발송",
    day: 0,
    assignee: 2,
    customer: 303,
    source: "VISIT",
    sourceId: 809,
    time: "09:00:00",
  },
  {
    title: "열쇠 인수 일정 확인",
    day: 0,
    assignee: 1,
    property: 511,
    memo: "관리사무소 확인 필요",
  },
  {
    title: "방문 전 매물 상태 점검",
    day: 1,
    assignee: 4,
    property: 504,
    source: "VISIT",
    sourceId: 812,
  },
  { title: "매물 사진 보강 촬영", day: 2, assignee: 3, property: 510 },
  { title: "희망 조건 재확인 전화", day: 4, assignee: 2, customer: 301 },
  { title: "월말 정산 자료 점검", day: 6, assignee: 1 },
  { title: "임대인 안내문 전달", day: -7, assignee: 2, status: "DONE", property: 501 },
  { title: "신규 매물 현장 확인", day: -4, assignee: 4, status: "DONE", property: 511 },
  { title: "방문 결과 기록", day: -2, assignee: 2, status: "DONE", customer: 301 },
  { title: "고객 상담 내용 정리", day: -1, assignee: 1, status: "DONE", customer: 305 },
];

function buildTasks(
  nowMs: number,
  catalog: DemoCatalog,
): { tasks: MockTask[]; followupTasks: HomeSummary["openFollowupTasks"] } {
  let nextTaskId = 6001;
  const tasks: MockTask[] = [];
  const propertyName = (id: number | undefined) => (id ? demoPropertySpec(id).name : null);
  for (const spec of MANUAL_TASK_SPECS) {
    const done = spec.status === "DONE";
    tasks.push(
      buildMockTask({
        taskId: nextTaskId++,
        title: spec.title,
        dueDate: kstDate(nowMs, spec.day),
        dueTime: spec.time ?? null,
        assigneeMembershipId: spec.assignee,
        assigneeName: staffName(spec.assignee),
        status: done ? "DONE" : "TODO",
        sourceType: spec.source ?? "MANUAL",
        sourceId: spec.sourceId ?? null,
        relatedCustomerId: spec.customer ?? null,
        relatedCustomerName: spec.customer ? demoCustomerName(spec.customer) : null,
        relatedPropertyId: spec.property ?? null,
        relatedPropertyName: propertyName(spec.property),
        memo: spec.memo ?? null,
        completedAt: done ? kstAt(nowMs, spec.day, 17) : null,
        createdAt: kstAt(nowMs, spec.day - 3, 9),
        updatedAt: done ? kstAt(nowMs, spec.day, 17) : kstAt(nowMs, spec.day - 3, 9),
        version: done ? 2 : 1,
      }),
    );
  }
  const today = kstDate(nowMs);
  for (const { detail } of catalog.contracts) {
    if (detail.contractStatus !== "SIGNED") continue;
    const property = demoPropertySpec(detail.propertyId);
    const common = {
      sourceId: detail.contractId,
      assigneeMembershipId: detail.managingMembershipId,
      assigneeName: staffName(detail.managingMembershipId),
      relatedPropertyId: property.id,
      relatedPropertyName: property.name,
      createdAt: kstAt(nowMs, -5, 9),
      updatedAt: kstAt(nowMs, -5, 9),
    };
    if (detail.balanceDueDate && detail.balanceDueDate >= today) {
      tasks.push(
        buildMockTask({
          taskId: nextTaskId++,
          title: `잔금 예정 · ${property.name}`,
          dueDate: detail.balanceDueDate,
          sourceType: "CONTRACT_BALANCE",
          ...common,
        }),
      );
    }
    if (catalog.expiringContractIds.includes(detail.contractId) && detail.leaseEndDate) {
      tasks.push(
        buildMockTask({
          taskId: nextTaskId++,
          title: `임대 만기 · ${property.name}`,
          dueDate: detail.leaseEndDate,
          sourceType: "CONTRACT_MATURITY",
          ...common,
        }),
      );
    }
  }
  const followupTasks = catalog.expiringContractIds.map((contractId) => {
    const detail = catalog.contracts.find((item) => item.detail.contractId === contractId)?.detail;
    return {
      taskId: followupTaskIdOf(contractId, catalog.expiringContractIds),
      title: "임대 만기 D-90 후속업무",
      dueDate: detail?.leaseEndDate ?? today,
      contractId,
    };
  });
  return { tasks, followupTasks };
}

function buildNotifications(nowMs: number, catalog: DemoCatalog): MockNotification[] {
  const hours = (count: number) => kstStamp(nowMs - count * 3_600_000);
  const today = kstDate(nowMs);
  const daysUntil = (contractId: number) => {
    const end = catalog.contracts.find((item) => item.detail.contractId === contractId)?.detail
      .leaseEndDate;
    return end ? Math.round((Date.parse(end) - Date.parse(today)) / 86_400_000) : 0;
  };
  const name = (contractId: number) => {
    const propertyId = catalog.contracts.find((item) => item.detail.contractId === contractId)
      ?.detail.propertyId;
    return propertyId ? demoPropertySpec(propertyId).name : "";
  };
  return [
    buildMockNotification({
      notificationId: 9001,
      type: "VISIT_RESCHEDULE_NEEDED",
      message: `${demoCustomerName(302)}님의 방문 일정을 다시 조율해야 합니다.`,
      read: false,
      targetType: "VISIT_COORDINATION",
      targetId: 808,
      createdAt: hours(1),
    }),
    buildMockNotification({
      notificationId: 9002,
      type: "VISIT_SCHEDULED",
      message: "오늘 확정된 방문 일정을 확인해 주세요.",
      read: false,
      targetType: "VISIT_COORDINATION",
      targetId: 809,
      createdAt: hours(3),
    }),
    buildMockNotification({
      notificationId: 9003,
      type: "CONTRACT_EXPIRY",
      message: `${name(9101)} 임대 계약이 ${daysUntil(9101)}일 뒤 만기됩니다.`,
      read: false,
      targetType: "CONTRACT",
      targetId: 9101,
      createdAt: hours(5),
    }),
    buildMockNotification({
      notificationId: 9004,
      type: "MEMBERSHIP_APPROVAL_NEEDED",
      message: "사무소 참여 요청이 도착했습니다.",
      read: false,
      targetType: "MEMBERSHIP",
      targetId: 5,
      createdAt: hours(8),
    }),
    buildMockNotification({
      notificationId: 9005,
      type: "VISIT_CONFIRMED",
      message: `${demoCustomerName(306)}님의 방문 일정이 확정되었습니다.`,
      read: false,
      targetType: "VISIT_COORDINATION",
      targetId: 812,
      createdAt: hours(11),
    }),
    buildMockNotification({
      notificationId: 9006,
      type: "VISIT_CONFIRMED",
      message: `${demoCustomerName(304)}님의 방문 일정이 확정되었습니다.`,
      read: true,
      targetType: "VISIT_COORDINATION",
      targetId: 810,
      createdAt: hours(27),
    }),
    buildMockNotification({
      notificationId: 9007,
      type: "CONTRACT_EXPIRY",
      message: `${name(9102)} 임대 계약이 ${daysUntil(9102)}일 뒤 만기됩니다.`,
      read: true,
      targetType: "CONTRACT",
      targetId: 9102,
      createdAt: hours(52),
    }),
    buildMockNotification({
      notificationId: 9008,
      type: "ASSIGNEE_CHANGED",
      message: `${demoCustomerName(304)}님 담당자가 ${staffName(4)}님으로 변경되었습니다.`,
      read: true,
      targetType: "CUSTOMER",
      targetId: 304,
      createdAt: hours(75),
    }),
    buildMockNotification({
      notificationId: 9009,
      type: "NOTICE",
      message: "정기 점검 안내를 확인해 주세요.",
      read: true,
      targetType: "NONE",
      targetId: null,
      createdAt: hours(96),
    }),
    buildMockNotification({
      notificationId: 9010,
      type: "PAYMENT",
      message: "결제가 완료되었습니다.",
      read: true,
      targetType: "SUBSCRIPTION",
      targetId: null,
      createdAt: hours(288),
    }),
  ];
}

type ConsultationSpec = {
  customer: number;
  type: "FIRST_INQUIRY" | "FOLLOWUP";
  daysAgo: number;
  content: string;
};

const CONSULTATION_SPECS: ConsultationSpec[] = [
  {
    customer: 301,
    type: "FIRST_INQUIRY",
    daysAgo: 120,
    content: "역세권 월세 아파트를 찾는다고 문의했다.",
  },
  {
    customer: 301,
    type: "FOLLOWUP",
    daysAgo: 12,
    content: "방문 일정을 안내하고 예산을 다시 확인했다.",
  },
  {
    customer: 302,
    type: "FIRST_INQUIRY",
    daysAgo: 98,
    content: "전세 오피스텔 문의. 입주 시기는 협의 가능.",
  },
  { customer: 302, type: "FOLLOWUP", daysAgo: 9, content: "방문 일정 재조율을 요청받았다." },
  { customer: 303, type: "FIRST_INQUIRY", daysAgo: 80, content: "연립·다세대 전세를 문의했다." },
  { customer: 303, type: "FOLLOWUP", daysAgo: 8, content: "방문 가능 시간을 전달받았다." },
  {
    customer: 304,
    type: "FIRST_INQUIRY",
    daysAgo: 61,
    content: "오피스텔 월세 문의. 보증금 조정 희망.",
  },
  { customer: 304, type: "FOLLOWUP", daysAgo: 4, content: "방문 불참 사유를 확인하고 재안내했다." },
  { customer: 305, type: "FIRST_INQUIRY", daysAgo: 44, content: "상가·사무실 매매를 문의했다." },
  { customer: 305, type: "FOLLOWUP", daysAgo: 5, content: "후보 매물 두 곳 방문을 확정했다." },
  { customer: 306, type: "FIRST_INQUIRY", daysAgo: 29, content: "아파트 월세를 문의했다." },
  { customer: 306, type: "FOLLOWUP", daysAgo: 4, content: "방문 신청 결과를 안내했다." },
  {
    customer: 307,
    type: "FIRST_INQUIRY",
    daysAgo: 150,
    content: "보유 매물 임대 관리를 문의했다.",
  },
  { customer: 308, type: "FIRST_INQUIRY", daysAgo: 140, content: "다세대 임대 중개를 의뢰했다." },
  {
    customer: 309,
    type: "FIRST_INQUIRY",
    daysAgo: 110,
    content: "전세 임대인으로 매물 등록을 의뢰했다.",
  },
  { customer: 310, type: "FIRST_INQUIRY", daysAgo: 90, content: "오피스텔 임대 시세를 문의했다." },
  { customer: 311, type: "FIRST_INQUIRY", daysAgo: 0, content: "상가 매매 의뢰 상담을 진행했다." },
];

function buildConsultations(nowMs: number, catalog: DemoCatalog): DemoActivity["consultations"] {
  return CONSULTATION_SPECS.map((spec, index) => {
    const customer = catalog.customers.find((item) => item.customerId === spec.customer);
    const manager = customer?.managingMembershipId ?? 2;
    return {
      consultationId: index + 1,
      customerId: spec.customer,
      consultationType: spec.type,
      occurredAt: kstAt(nowMs, -spec.daysAgo, 14),
      content: spec.content,
      authorMembershipId: manager,
      authorName: staffName(manager),
      revisionCount: 0,
      officeId: 12,
      version: 1,
    };
  });
}

function countBy<T>(items: T[], predicate: (item: T) => boolean): number {
  return items.filter(predicate).length;
}

export function buildActivity(nowMs: number, catalog: DemoCatalog): DemoActivity {
  const coordinations = buildCoordinations(nowMs);
  const approvals = buildApprovals(nowMs);
  const requests = buildRequests(nowMs, coordinations);
  const notices = buildNotices(nowMs, requests);
  const { tasks, followupTasks } = buildTasks(nowMs, catalog);
  const notifications = buildNotifications(nowMs, catalog);
  const consultations = buildConsultations(nowMs, catalog);
  const today = kstDate(nowMs);

  const visitRows: Array<HomeSummary["todayScheduledVisits"][number] & { status: string }> = [];
  for (const coordination of coordinations) {
    if (coordination.status !== "CONFIRMED" && coordination.status !== "VISIT_COMPLETED") continue;
    for (const item of coordination.scheduleItems ?? []) {
      if (item.result !== "SCHEDULED" && item.result !== "COMPLETED") continue;
      if (!item.scheduledStartAt) continue;
      const candidate = coordination.candidateProperties.find(
        (entry) => entry.candidatePropertyId === item.candidatePropertyId,
      );
      visitRows.push({
        scheduleItemId: item.itemId,
        coordinationId: coordination.coordinationId,
        scheduledStartAt: item.scheduledStartAt,
        propertyAddress: candidate?.propertyAddress ?? "",
        customerName: coordination.customerName,
        status: coordination.status === "CONFIRMED" ? "CONFIRMED" : "VISIT_COMPLETED",
      });
    }
  }
  visitRows.sort((left, right) => left.scheduledStartAt.localeCompare(right.scheduledStartAt));
  const dateOf = (iso: string) => iso.slice(0, 10);
  const todayVisits = visitRows
    .filter((row) => dateOf(row.scheduledStartAt) === today && row.status === "CONFIRMED")
    .map(({ status, ...row }) => {
      void status;
      return row;
    });

  const openTasks = tasks.filter((task) => task.status === "TODO");
  const calendarDays: HomeSummary["calendarDays"] = [];
  for (let offset = -21; offset <= 25; offset += 1) {
    const date = kstDate(nowMs, offset);
    const visitCount = countBy(visitRows, (row) => dateOf(row.scheduledStartAt) === date);
    const taskCount = countBy(openTasks, (task) => task.dueDate === date);
    if (visitCount > 0 || taskCount > 0) calendarDays.push({ date, visitCount, taskCount });
  }

  const statusCounts = MOCK_STATUS_ORDER.map((status) => ({
    status: status as string,
    count: countBy(coordinations, (item) => item.status === status),
  }));
  const visitRequestSummary = {
    pendingCount: countBy(requests, (item) => item.status === "PENDING"),
    revalidationFailedCount: countBy(requests, (item) => item.status === "REVALIDATION_FAILED"),
    timeClosedCount: countBy(requests, (item) => item.status === "TIME_CLOSED"),
  };

  const customers = catalog.customers.map((customer) => {
    const mine = coordinations.filter((item) => item.customerId === customer.customerId);
    const interestIds = [
      ...new Set(mine.flatMap((item) => item.candidateProperties.map((entry) => entry.propertyId))),
    ];
    const demand = customer.roles.includes("DEMAND");
    return {
      ...customer,
      consultations: consultations
        .filter((item) => item.customerId === customer.customerId)
        .map((item) => ({
          consultationId: item.consultationId,
          consultationType: item.consultationType,
          occurredAt: item.occurredAt,
          content: item.content,
          authorMembershipId: item.authorMembershipId,
          authorName: item.authorName,
          revisionCount: item.revisionCount,
        })),
      relatedProperties: [
        ...customer.relatedProperties,
        ...(demand
          ? interestIds.slice(0, 3).map((propertyId, index) => ({
              propertyId,
              propertyName: demoPropertySpec(propertyId).name,
              role: "INTEREST" as const,
              startDate: kstDate(nowMs, -10 - index),
              endDate: null,
              linkId: null,
              interestId: customer.customerId * 10 + index + 1,
              note: null,
            }))
          : []),
      ],
      demandConditions:
        demand && customer.customerId <= 306
          ? [
              {
                conditionId: customer.customerId * 10 + 1,
                dealType: (["MONTHLY", "JEONSE", "JEONSE", "MONTHLY", "SALE", "MONTHLY"] as const)[
                  customer.customerId - 301
                ] as "MONTHLY" | "JEONSE" | "SALE",
                categoryId: [6, 7, 8, 7, 3, 6][customer.customerId - 301] ?? 6,
                priceMin: null,
                priceMax: customer.customerId === 305 ? 1_200_000_000 : null,
                depositMin: customer.customerId === 305 ? null : 10_000_000,
                depositMax: customer.customerId === 305 ? null : 300_000_000,
                rentMin: null,
                rentMax:
                  [1_000_000, null, null, 700_000, null, 1_200_000][customer.customerId - 301] ??
                  null,
                areaMin: 25,
                areaMax: 90,
                moveInDate: kstDate(nowMs, 30 + (customer.customerId - 301) * 5),
                regions: [{ regionId: 1, regionName: "시연구" }],
                version: customer.version,
              },
            ]
          : [],
      visits: mine.map((item) => ({
        coordinationId: item.coordinationId,
        status: item.status as CustomerDetail["visits"][number]["status"],
        periodStartDate: item.periodStartDate,
        periodEndDate: item.periodEndDate,
        candidatePropertyCount: item.candidateProperties.length,
      })),
      tasks: tasks
        .filter((task) => task.relatedCustomerId === customer.customerId)
        .map((task) => ({
          taskId: task.taskId,
          title: task.title,
          dueDate: task.dueDate,
          status: task.status as "TODO" | "DONE" | "CANCELLED",
        })),
    };
  });

  const properties = catalog.properties.map((property) => {
    const related = coordinations.filter((item) =>
      item.candidateProperties.some((entry) => entry.propertyId === property.propertyId),
    );
    return {
      ...property,
      activeCoordinations: related
        .filter((item) => !ENDED.includes(item.status))
        .map((item) => ({
          coordinationId: item.coordinationId,
          status: item.status,
          customerName: item.customerName,
        })),
      visits: related.flatMap((item) =>
        (item.scheduleItems ?? [])
          .filter((entry) => entry.result === "COMPLETED" || entry.result === "NO_SHOW")
          .filter((entry) =>
            item.candidateProperties.some(
              (candidate) =>
                candidate.candidatePropertyId === entry.candidatePropertyId &&
                candidate.propertyId === property.propertyId,
            ),
          )
          .map((entry) => ({
            scheduleItemId: entry.itemId,
            coordinationId: item.coordinationId,
            customerId: item.customerId,
            customerName: item.customerName,
            scheduledStartAt: entry.scheduledStartAt ?? null,
            result: entry.result as "COMPLETED" | "NO_SHOW",
            actualVisitedAt: entry.result === "COMPLETED" ? (entry.scheduledStartAt ?? null) : null,
          })),
      ),
    };
  });

  return {
    coordinations,
    approvals,
    requests,
    notices,
    tasks,
    notifications,
    todayVisits,
    calendarVisits: visitRows,
    calendarDays,
    followupTasks,
    statusCounts,
    visitRequestSummary,
    unreadVisitRequestNoticeCount: countBy(notices, (item) => !item.readAt),
    consultations,
    customers,
    properties,
  };
}
