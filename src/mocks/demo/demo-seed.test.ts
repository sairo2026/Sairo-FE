// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { resetMockAccountState } from "../handlers/account";
import { resetMockAuthState } from "../handlers/auth";
import { resetBillingState } from "../handlers/billing";
import { resetMockContractState } from "../handlers/contract";
import { resetMockContractExtraState } from "../handlers/contract-extra";
import { resetMockCustomerState } from "../handlers/customer";
import { resetMockOfficeState } from "../handlers/office";
import { resetMockPropertyState } from "../handlers/property";
import { resetSettingsState } from "../handlers/settings";
import { resetMockVisitState } from "../handlers/visit";
import { resetMockVisitRequestState } from "../handlers/visit-request";
import { resetMockWorkState } from "../handlers/work";
import { startMockServer } from "../server";
import { applyDemoSeed } from "./apply";
import { kstDate, kstMonth } from "./clock";

type Json = Record<string, unknown>;

const STATUSES = [
  "TIME_COLLECTING",
  "COORDINATABLE",
  "FINAL_CONFIRMATION_REQUIRED",
  "APPLYING",
  "CONFIRMED",
  "RESCHEDULE_REQUIRED",
  "VISIT_COMPLETED",
  "VISIT_INCOMPLETE",
  "CANCELLED",
];

/** 한국 날짜가 12/7 새벽, 연말, 월초 새벽인 시각. UTC 날짜와 한국 날짜가 갈리는 경계를 일부러 고른다. */
const INSTANTS = ["2026-12-06T16:00:00Z", "2026-12-31T14:59:00Z", "2027-02-28T15:30:00Z"] as const;

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});
afterAll(() => stopServer());

function resetEverything(): void {
  resetMockAuthState();
  resetMockAccountState();
  resetMockWorkState();
  resetMockPropertyState();
  resetMockCustomerState();
  resetMockContractState();
  resetMockContractExtraState();
  resetMockVisitState();
  resetMockVisitRequestState();
  resetMockOfficeState();
  resetSettingsState();
  resetBillingState();
}

afterEach(() => {
  vi.useRealTimers();
  resetEverything();
});

async function get<T = Json>(path: string): Promise<T> {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`${path} ${response.status}`);
  return (await response.json()) as T;
}

function seedAt(iso: string): number {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(iso));
  applyDemoSeed({ nowMs: Date.now(), storedRole: null });
  return Date.now();
}

type Home = {
  todayScheduledVisits: Array<{
    coordinationId: number;
    scheduleItemId: number;
    scheduledStartAt: string;
  }>;
  openFollowupTasks: Array<{ taskId: number; contractId: number }>;
  activeCoordinationCount: number;
  openTasks: Array<{
    taskId: number;
    dueDate: string;
    overdue: boolean;
    assigneeMembershipId: number;
  }>;
  unreadNotificationCount: number;
  unreadVisitRequestNoticeCount: number;
  visitRequestSummary: {
    pendingCount: number;
    revalidationFailedCount: number;
    timeClosedCount: number;
  };
  coordinationStatusCounts: Array<{ status: string; count: number }>;
  leaseExpiringWithin90DaysCount: number;
  calendarDays: Array<{ date: string; visitCount: number; taskCount: number }>;
};

type Page<T> = { items: T[]; totalElements: number };

describe("시연 데이터를 적용하지 않은 기본 모의 상태", () => {
  it("기본 시드는 그대로라서 홈의 조율 상태 대부분이 0이다", async () => {
    const home = await get<Home>("/api/home");
    const zero = home.coordinationStatusCounts.filter((item) => item.count === 0);
    expect(zero.length).toBeGreaterThan(5);
    expect(home.leaseExpiringWithin90DaysCount).toBe(2);
    expect((await get<Page<Json>>("/api/customers")).totalElements).toBe(3);
  });
});

describe.each(INSTANTS)("시연 데이터 (기준 시각 %s)", (instant) => {
  let nowMs = 0;
  beforeEach(() => {
    nowMs = seedAt(instant);
  });

  it("홈의 조율 상태 아홉 개가 모두 0이 아니고 조율 목록의 집계와 같다", async () => {
    const home = await get<Home>("/api/home");
    expect(home.coordinationStatusCounts.map((item) => item.status)).toEqual(STATUSES);
    for (const item of home.coordinationStatusCounts) expect(item.count).toBeGreaterThan(0);

    const list = await get<Page<Json> & { statusCounts: Record<string, number> }>(
      "/api/visit-coordinations?size=100",
    );
    for (const item of home.coordinationStatusCounts) {
      expect(list.statusCounts[item.status]).toBe(item.count);
    }
    const ended = ["VISIT_COMPLETED", "VISIT_INCOMPLETE", "CANCELLED"];
    const active = home.coordinationStatusCounts
      .filter((item) => !ended.includes(item.status))
      .reduce((sum, item) => sum + item.count, 0);
    expect(home.activeCoordinationCount).toBe(active);
    expect(list.totalElements).toBe(
      home.coordinationStatusCounts.reduce((sum, i) => sum + i.count, 0),
    );
  });

  it("읽지 않은 알림 수와 업무 수가 목록과 맞고 지연 업무가 둘이다", async () => {
    const home = await get<Home>("/api/home");
    const unread = await get<Page<Json>>("/api/notifications?unreadOnly=true&size=100");
    expect(home.unreadNotificationCount).toBe(5);
    expect(unread.totalElements).toBe(home.unreadNotificationCount);

    const todo = await get<Page<{ taskId: number; assigneeMembershipId: number }>>(
      "/api/tasks?status=TODO&size=100",
    );
    expect(home.openTasks.map((item) => item.taskId).sort()).toEqual(
      todo.items.map((item) => item.taskId).sort(),
    );
    const today = kstDate(nowMs);
    const overdue = home.openTasks.filter((item) => item.overdue);
    expect(overdue).toHaveLength(2);
    for (const item of overdue) expect(item.dueDate < today).toBe(true);
    expect(home.openTasks.filter((item) => item.dueDate < today)).toHaveLength(2);
    expect(
      new Set(home.openTasks.map((item) => item.assigneeMembershipId)).size,
    ).toBeGreaterThanOrEqual(3);

    const all = await get<Page<Json>>("/api/tasks?size=100");
    expect(all.totalElements).toBeGreaterThanOrEqual(15);
  });

  it("만기 임박 계약 수가 후속업무와 계약 목록과 같다", async () => {
    const home = await get<Home>("/api/home");
    const soon = await get<Page<{ contractId: number }>>(
      "/api/contracts?leaseEndWithinDays=90&size=100",
    );
    expect(home.leaseExpiringWithin90DaysCount).toBe(4);
    expect(soon.totalElements).toBe(4);
    expect(home.openFollowupTasks.map((item) => item.contractId).sort()).toEqual(
      soon.items.map((item) => item.contractId).sort(),
    );
    for (const followup of home.openFollowupTasks) {
      const tasks = await get<{ items: Array<{ taskId: number; submitted: boolean }> }>(
        `/api/contracts/${followup.contractId}/followup-tasks`,
      );
      expect(tasks.items.some((item) => item.taskId === followup.taskId && !item.submitted)).toBe(
        true,
      );
      const detail = await get<{ openFollowupTaskCount: number }>(
        `/api/contracts/${followup.contractId}`,
      );
      expect(detail.openFollowupTaskCount).toBe(1);
    }
  });

  it("오늘 방문 일정은 3~4건이고 확정된 조율의 일정 항목이다", async () => {
    const home = await get<Home>("/api/home");
    expect(home.todayScheduledVisits.length).toBeGreaterThanOrEqual(3);
    expect(home.todayScheduledVisits.length).toBeLessThanOrEqual(4);
    const today = kstDate(nowMs);
    for (const visit of home.todayScheduledVisits) {
      expect(visit.scheduledStartAt.slice(0, 10)).toBe(today);
      const detail = await get<{
        status: string;
        scheduleItems: Array<{ itemId: number; result: string }>;
      }>(`/api/visit-coordinations/${visit.coordinationId}`);
      expect(detail.status).toBe("CONFIRMED");
      expect(
        detail.scheduleItems.some(
          (item) => item.itemId === visit.scheduleItemId && item.result === "SCHEDULED",
        ),
      ).toBe(true);
    }
  });

  it("방문 신청 요약과 알림 수가 신청 목록과 같다", async () => {
    const home = await get<Home>("/api/home");
    const list = await get<Page<{ coordinationId: number }>>("/api/visit-coordinations?size=100");
    const statuses: string[] = [];
    for (const coordination of list.items) {
      const requests = await get<{ items: Array<{ status: string }> }>(
        `/api/visit-coordinations/${coordination.coordinationId}/visit-requests`,
      );
      statuses.push(...requests.items.map((item) => item.status));
    }
    const count = (status: string) => statuses.filter((item) => item === status).length;
    expect(home.visitRequestSummary.pendingCount).toBe(count("PENDING"));
    expect(home.visitRequestSummary.revalidationFailedCount).toBe(count("REVALIDATION_FAILED"));
    expect(home.visitRequestSummary.timeClosedCount).toBe(count("TIME_CLOSED"));
    expect(home.visitRequestSummary.pendingCount).toBeGreaterThan(0);
    expect(home.visitRequestSummary.revalidationFailedCount).toBeGreaterThan(0);
    expect(home.visitRequestSummary.timeClosedCount).toBeGreaterThan(0);
    const notices = await get<{ items: Array<{ readAt: string | null }> }>(
      "/api/visit-request-notices",
    );
    expect(home.unreadVisitRequestNoticeCount).toBe(
      notices.items.filter((item) => item.readAt === null).length,
    );
    expect(home.unreadVisitRequestNoticeCount).toBeGreaterThan(0);
  });

  it("달력은 이번 달에 방문과 업무가 퍼져 있고 날짜별 상세가 건수와 같다", async () => {
    const home = await get<Home>("/api/home");
    const month = kstMonth(nowMs);
    const inMonth = home.calendarDays.filter((day) => day.date.startsWith(month));
    expect(inMonth.length).toBeGreaterThanOrEqual(3);
    expect(inMonth.some((day) => day.visitCount > 0)).toBe(true);
    expect(inMonth.some((day) => day.taskCount > 0)).toBe(true);
    for (const day of home.calendarDays) {
      const detail = await get<{ visits: unknown[]; tasks: unknown[] }>(
        `/api/home/calendar?date=${day.date}`,
      );
      expect(detail.visits).toHaveLength(day.visitCount);
      expect(detail.tasks).toHaveLength(day.taskCount);
    }
    const first = home.calendarDays.find((day) => day.visitCount > 0);
    const detail = await get<{ visits: Array<{ propertyName: string | null }> }>(
      `/api/home/calendar?date=${first?.date}`,
    );
    for (const visit of detail.visits) expect(visit.propertyName).toMatch(/^시연 /);
  });

  it("목록 규모가 시연에 충분하고 화면 사이의 수가 맞는다", async () => {
    const customers = await get<Page<Json>>("/api/customers?size=100");
    const properties = await get<Page<Json>>("/api/properties?size=100");
    const contracts =
      await get<Page<{ contractStatus: string; leaseEndDate: string | null }>>(
        "/api/contracts?size=100",
      );
    const notifications = await get<Page<Json>>("/api/notifications?size=100");
    expect(customers.totalElements).toBe(12);
    expect(properties.totalElements).toBe(12);
    expect(contracts.totalElements).toBeGreaterThanOrEqual(8);
    expect(contracts.items.some((item) => item.contractStatus === "DRAFT")).toBe(true);
    expect(notifications.totalElements).toBe(10);

    const members = await get<Page<{ displayName: string; role: string }>>(
      "/api/offices/current/memberships?size=100",
    );
    expect(members.totalElements).toBe(4);
    expect(new Set(members.items.map((item) => item.role))).toEqual(
      new Set(["OWNER", "AGENT", "DEPUTY"]),
    );
    const subscription = await get<{
      status: string;
      memberCount: number;
      nextChargeAmount: number;
    }>("/api/subscriptions/current");
    expect(subscription.status).toBe("ACTIVE");
    expect(subscription.memberCount).toBe(members.totalElements);
    const pricing = await get<{ examples: Array<{ members: number; monthlyAmount: number }> }>(
      "/api/public/pricing",
    );
    expect(subscription.nextChargeAmount).toBe(
      pricing.examples.find((item) => item.members === subscription.memberCount)?.monthlyAmount,
    );
    const invoices =
      await get<Page<{ status: string; periodEnd: string }>>("/api/billing/invoices");
    expect(invoices.items.length).toBeGreaterThanOrEqual(3);
    for (const invoice of invoices.items) expect(invoice.status).toBe("PAID");
  });

  it("이번 달 정산 수치가 목록 데이터와 같고 상세 행 수가 지표와 같다", async () => {
    const month = kstMonth(nowMs);
    const settlement = await get<Record<string, number>>(`/api/settlements/${month}`);
    const properties = await get<Page<Json>>("/api/properties?size=100");
    const customers = await get<Page<Json>>("/api/customers?size=100");
    expect(settlement.propertyCountTotal).toBe(properties.totalElements);
    expect(settlement.customerCountTotal).toBe(customers.totalElements);

    const countMetrics = [
      "propertyCountTotal",
      "propertyCountNew",
      "customerCountTotal",
      "customerCountNew",
      "firstInquiryCount",
      "visitCompletedCount",
      "visitCompletedPropertyCount",
      "coordinationEndedCount",
      "coordinationVisitCompletedCount",
      "coordinationVisitIncompleteCount",
      "contractSignedCount",
      "contractSignedPropertyCount",
      "leaseMaturityCount",
      "leaseMaturityPropertyCount",
    ];
    const previous = kstMonth(nowMs, -1);
    for (const yearMonth of [month, previous]) {
      const figures = await get<Record<string, number>>(`/api/settlements/${yearMonth}`);
      for (const metric of countMetrics) {
        const details = await get<Page<Json>>(
          `/api/settlements/${yearMonth}/details?metric=${metric}&size=100`,
        );
        expect(details.totalElements, `${yearMonth} ${metric}`).toBe(figures[metric]);
      }
      const agreed = await get<Page<{ agreedFeeAmount: number }>>(
        `/api/settlements/${yearMonth}/details?metric=agreedFeeTotal&size=100`,
      );
      expect(agreed.items.reduce((sum, row) => sum + row.agreedFeeAmount, 0)).toBe(
        figures.agreedFeeTotal,
      );
      const received = await get<Page<{ amount: number }>>(
        `/api/settlements/${yearMonth}/details?metric=actualFeeReceivedTotal&size=100`,
      );
      expect(received.items.reduce((sum, row) => sum + row.amount, 0)).toBe(
        figures.actualFeeReceivedTotal,
      );
    }
    expect(settlement.contractSignedCount).toBeGreaterThan(0);
    expect(settlement.agreedFeeTotal).toBeGreaterThan(0);
    const list = await get<{ items: Array<{ yearMonth: string; contractSignedCount: number }> }>(
      "/api/settlements",
    );
    expect(list.items.length).toBeGreaterThanOrEqual(6);
    expect(list.items.find((item) => item.yearMonth === month)?.contractSignedCount).toBe(
      settlement.contractSignedCount,
    );
  });

  it("실제 개인정보처럼 보이는 값과 기본 모의 이름이 어느 응답에도 없다", async () => {
    const paths: string[] = [
      "/api/home",
      "/api/tasks?size=100",
      "/api/notifications?size=100",
      "/api/customers?size=100",
      "/api/properties?size=100",
      "/api/contracts?size=100",
      "/api/visit-coordinations?size=100",
      "/api/visit-request-notices",
      "/api/offices/current",
      "/api/offices/current/memberships?size=100",
      "/api/offices/current/memberships?status=PENDING",
      "/api/offices/current/employment-roster",
      "/api/memberships/me",
      "/api/me",
      "/api/subscriptions/current",
      "/api/billing/invoices",
      "/api/settlements",
    ];
    const customers = await get<Page<{ customerId: number }>>("/api/customers?size=100");
    for (const item of customers.items) {
      paths.push(
        `/api/customers/${item.customerId}`,
        `/api/customers/${item.customerId}/consultations`,
      );
    }
    const properties = await get<Page<{ propertyId: number }>>("/api/properties?size=100");
    for (const item of properties.items) {
      paths.push(
        `/api/properties/${item.propertyId}`,
        `/api/properties/${item.propertyId}/access-approvals`,
      );
    }
    const contracts = await get<Page<{ contractId: number }>>("/api/contracts?size=100");
    for (const item of contracts.items) {
      const base = `/api/contracts/${item.contractId}`;
      paths.push(
        base,
        `${base}/fees`,
        `${base}/payment-schedules`,
        `${base}/followup-tasks`,
        `${base}/revisions`,
      );
    }
    const coordinations = await get<Page<{ coordinationId: number }>>(
      "/api/visit-coordinations?size=100",
    );
    for (const item of coordinations.items) {
      paths.push(
        `/api/visit-coordinations/${item.coordinationId}`,
        `/api/visit-coordinations/${item.coordinationId}/visit-requests`,
      );
    }
    for (const id of [1, 2, 3, 4, 5]) paths.push(`/api/memberships/${id}`);
    const month = kstMonth(nowMs);
    for (const yearMonth of [month, kstMonth(nowMs, -2)]) {
      paths.push(`/api/settlements/${yearMonth}`, `/api/settlements/${yearMonth}/memo`);
      for (const metric of [
        "propertyCountTotal",
        "customerCountTotal",
        "firstInquiryCount",
        "visitCompletedCount",
        "coordinationEndedCount",
        "contractSignedCount",
        "leaseMaturityCount",
        "agreedFeeTotal",
        "actualFeeReceivedTotal",
        "outstandingAmount",
      ]) {
        paths.push(`/api/settlements/${yearMonth}/details?metric=${metric}&size=100`);
      }
    }
    for (const day of (await get<Home>("/api/home")).calendarDays) {
      paths.push(`/api/home/calendar?date=${day.date}`);
    }

    const bodies = await Promise.all(
      paths.map(async (path) => ({ path, text: JSON.stringify(await get(path)) })),
    );
    const denied = [
      "정릉",
      "성북",
      "김수요",
      "박임대",
      "최임차",
      "박점유",
      "김소유",
      "김손님",
      "길음",
      "국민대",
      "123-45-67890",
      "010-1234-5678",
      "010-1111-2222",
      "010-3333-4444",
      "010-2222-3333",
      "사이로 공인중개사사무소",
      "새봄공인",
      "땡땡",
      "카카오 사용자",
      "agent@example.com",
    ];
    for (const { path, text } of bodies) {
      expect(text.match(/01[0-9]-[1-9]\d{3}-\d{4}/g), `${path} 휴대전화`).toBeNull();
      expect(text.match(/01[0-9][1-9]\d{3}\d{4}/g), `${path} 붙여 쓴 휴대전화`).toBeNull();
      expect(text.match(/\d{6}-?[1-4]\d{6}/g), `${path} 주민번호 형태`).toBeNull();
      const emails = text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+/g) ?? [];
      for (const email of emails) expect(email, `${path} 이메일`).toMatch(/@example\.com$/);
      const business = text.match(/\b\d{3}-\d{2}-\d{5}\b/g) ?? [];
      for (const value of business) expect(value, `${path} 사업자번호`).toBe("000-00-00000");
      for (const word of denied) expect(text.includes(word), `${path} ${word}`).toBe(false);
    }
    expect(bodies.length).toBeGreaterThan(100);
  });

  it("절대 날짜를 적지 않아 날짜 값이 모두 기준 시각 근처에서 나온다", async () => {
    const home = await get<Home>("/api/home");
    const tasks = await get<Page<{ dueDate: string }>>("/api/tasks?size=100");
    const year = Number(kstDate(nowMs).slice(0, 4));
    for (const day of home.calendarDays) {
      expect(Math.abs(Date.parse(day.date) - Date.parse(kstDate(nowMs)))).toBeLessThanOrEqual(
        30 * 86_400_000,
      );
    }
    for (const task of tasks.items) {
      expect(Number(task.dueDate.slice(0, 4))).toBeGreaterThanOrEqual(year);
    }
  });
});

describe("역할 전환", () => {
  it("저장된 역할이 없으면 대표로 시작하고 AGENT·DEPUTY도 자기 구성원 정보로 채워진다", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(INSTANTS[0]));
    for (const [role, id] of [
      ["OWNER", 1],
      ["AGENT", 2],
      ["DEPUTY", 3],
    ] as const) {
      applyDemoSeed({ nowMs: Date.now(), storedRole: role });
      const me = await get<{ membershipId: number; role: string }>("/api/memberships/me");
      expect(me).toMatchObject({ membershipId: id, role });
      const home = await get<Home>("/api/home");
      expect(home.coordinationStatusCounts.every((item) => item.count > 0)).toBe(true);
    }
    applyDemoSeed({ nowMs: Date.now(), storedRole: null });
    expect((await get<{ role: string }>("/api/auth/context")).role).toBe("OWNER");
  });
});
