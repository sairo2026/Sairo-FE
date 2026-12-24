// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LaunchPaidPromotionSchema,
  consentBody,
  contractBody,
} from "@/features/billing/api/launch-paid-promotion.api";
import {
  PublicLaunchOfferResponseSchema,
  PublicLaunchPaidPromotionSchema,
} from "@/lib/api/contracts/billing.schema";
import { startMockServer } from "../server";
import { kstDate, kstMonth } from "./clock";
import { applyDemoSeed } from "./apply";
import { crawlTargets, get, resetEverything, seedAt } from "./demo-test-support";
import type { Json, Page } from "./demo-test-support";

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

/** 응답 백여 개를 차례로 읽는 시험은 느린 기기에서 기본 20초를 넘길 수 있다. */
const CRAWL_TIMEOUT = 120_000;

/** 시험에서 값이 있어야 하는 자리를 확인하고 꺼낸다. */
function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error("값이 필요하다");
  return value;
}

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});
afterAll(() => stopServer());

afterEach(() => {
  vi.useRealTimers();
  resetEverything();
});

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

  it(
    "방문 신청 요약과 알림 수가 신청 목록과 같다",
    async () => {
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
    },
    CRAWL_TIMEOUT,
  );

  it(
    "달력은 이번 달에 방문과 업무가 퍼져 있고 날짜별 상세가 건수와 같다",
    async () => {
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
    },
    CRAWL_TIMEOUT,
  );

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
    expect(new Set(members.items.map((item) => item.role))).toEqual(new Set(["OWNER", "AGENT"]));
    const subscription = await get<{
      status: string;
      memberCount: number;
      nextChargeAmount: number;
    }>("/api/subscriptions/current");
    expect(subscription.status).toBe("ACTIVE");
    expect(subscription.memberCount).toBe(members.totalElements);
    // 시연 요금은 새 정액 요금표(개인·프로·비즈니스)를 따르고 옛 인원별 가산 금액을 쓰지 않는다.
    const plans = await get<{
      plans: Array<{
        planCode: string;
        tiers: Array<{ minMembers: number; maxMembers: number | null; basePrice: number }>;
      }>;
    }>("/api/billing/plans");
    expect(plans.plans.map((plan) => plan.planCode)).toEqual(["PERSONAL", "PRO", "BUSINESS"]);
    const tier = plans.plans
      .flatMap((plan) => plan.tiers)
      .find(
        (item) =>
          subscription.memberCount >= item.minMembers &&
          (item.maxMembers === null || subscription.memberCount <= item.maxMembers),
      );
    expect(subscription.nextChargeAmount).toBe(tier?.basePrice);
    expect([39000, 59000, 79000]).toContain(subscription.nextChargeAmount);
    // 구독 구매 동의 화면도 같은 새 요금표·가격 버전·플랜 이름을 쓰고 날짜는 기준 시각 뒤다.
    const consent = await get<{
      plan: string;
      memberCount: number;
      totalAmountInclVat: number;
      vatAmount: number;
      amountLimit: number;
      priceVersion: string;
      firstBillingScheduledAt: string;
    }>("/api/subscriptions/purchase-consent/preview");
    expect(consent.plan).not.toBe("TEAM");
    expect(["PERSONAL", "PRO", "BUSINESS"]).toContain(consent.plan);
    expect(consent.memberCount).toBe(subscription.memberCount);
    expect(consent.totalAmountInclVat).toBe(subscription.nextChargeAmount);
    expect(consent.amountLimit).toBe(subscription.nextChargeAmount);
    expect(consent.vatAmount).toBe(Math.floor((consent.totalAmountInclVat * 10) / 110));
    expect(consent.priceVersion).toBe("2026-12");
    expect(Date.parse(consent.firstBillingScheduledAt)).toBeGreaterThan(nowMs);
    // 구독 현황의 다음 결제일과 같은 날짜이고, 지난 프로모션 이력(옛 금액·고정 날짜)은 비어 있다.
    const current = await get<{ nextChargeAt: string }>("/api/subscriptions/current");
    expect(Date.parse(consent.firstBillingScheduledAt)).toBe(Date.parse(current.nextChargeAt));
    expect(await get<unknown[]>("/api/billing/promotion-periods")).toEqual([]);
    const invoices =
      await get<Page<{ status: string; periodEnd: string }>>("/api/billing/invoices");
    expect(invoices.items.length).toBeGreaterThanOrEqual(3);
    for (const invoice of invoices.items) expect(invoice.status).toBe("PAID");
  });

  it(
    "이번 달 정산 수치가 목록 데이터와 같고 상세 행 수가 지표와 같다",
    async () => {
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
    },
    CRAWL_TIMEOUT,
  );

  it(
    "실제 개인정보처럼 보이는 값과 기본 모의 이름이 어느 응답에도 없다",
    async () => {
      const paths = (await crawlTargets(nowMs)).map((target) => target.path);
      const bodies = await Promise.all(
        paths.map(async (path) => ({ path, text: JSON.stringify(await get(path)) })),
      );
      // 성북은 디자인 견본(방문 조율 상세 개선안)의 주소 문구라 대표 지시로 허용한다. 견본 밖의 값은 계속 막는다.
      const denied = [
        "정릉",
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
        // 시연 시드의 이름은 소속공인중개사·중개보조원 같은 신분을 암시하지 않는다.
        "시연 공인중개사사무소",
        "박보조",
        "이중개",
        "한중개",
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
    },
    CRAWL_TIMEOUT,
  );

  it(
    "화면이 쓰는 응답 스키마로 모든 조회 응답을 읽을 수 있다",
    async () => {
      const targets = await crawlTargets(nowMs);
      expect(targets.length).toBeGreaterThan(100);
      const failures: string[] = [];
      for (const target of targets) {
        const result = target.schema?.safeParse(await get(target.path));
        if (result && !result.success) {
          failures.push(
            `${target.path}: ${result.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`,
          );
        }
      }
      expect(failures).toEqual([]);
    },
    CRAWL_TIMEOUT,
  );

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
  it("저장된 역할이 없으면 대표로 시작하고 직원도 자기 구성원 정보로 채워진다(예전 DEPUTY 저장값은 직원으로 본다)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(INSTANTS[0]));
    for (const [role, id] of [
      ["OWNER", 1],
      ["AGENT", 2],
    ] as const) {
      applyDemoSeed({ nowMs: Date.now(), storedRole: role });
      const me = await get<{ membershipId: number; role: string }>("/api/memberships/me");
      expect(me).toMatchObject({ membershipId: id, role });
      const home = await get<Home>("/api/home");
      expect(home.coordinationStatusCounts.every((item) => item.count > 0)).toBe(true);
    }
    applyDemoSeed({ nowMs: Date.now(), storedRole: "DEPUTY" });
    expect(await get<{ membershipId: number; role: string }>("/api/memberships/me")).toMatchObject({
      membershipId: 2,
      role: "AGENT",
    });
    applyDemoSeed({ nowMs: Date.now(), storedRole: null });
    expect((await get<{ role: string }>("/api/auth/context")).role).toBe("OWNER");
  });
});

describe("기준 시각이 핸들러 상수보다 한참 뒤일 때", () => {
  it(
    "어느 조회 응답에도 시험 시계보다 한참 앞선 2026·2027년 날짜가 남아 있지 않다",
    async () => {
      const nowMs = seedAt("2031-06-15T03:00:00Z");
      const targets = await crawlTargets(nowMs);
      const leaks: string[] = [];
      for (const target of targets) {
        const text = JSON.stringify(await get(target.path));
        for (const hit of text.match(/202[67]-\d\d-\d\d[^"]*/g) ?? [])
          leaks.push(`${target.path} ${hit}`);
      }
      expect(leaks).toEqual([]);
    },
    CRAWL_TIMEOUT,
  );
});

describe("출시 유료 프로모션 시연", () => {
  it("공개 요금에 오늘 기준으로 열린 프로모션을 싣고 옛 일반 무료 필드는 비운다", async () => {
    const nowMs = seedAt(INSTANTS[1]);
    const offer = PublicLaunchOfferResponseSchema.parse(await get("/api/public/launch-offer"));
    expect(offer.plannedGeneralPromotion).toBeNull();
    const paid = PublicLaunchPaidPromotionSchema.parse(offer.launchPaidPromotion);
    expect(paid.status).toBe("OPEN");
    expect(Date.parse(paid.applicationStartsAt)).toBeLessThanOrEqual(nowMs);
    expect(Date.parse(paid.applicationEndsAt)).toBeGreaterThan(nowMs);
  });

  it("이미 유료인 대표에게는 신청 대상이 아니라고 답한다", async () => {
    seedAt(INSTANTS[0]);
    const status = LaunchPaidPromotionSchema.parse(
      await get("/api/subscriptions/launch-paid-promotion"),
    );
    expect(status).toMatchObject({
      state: "NOT_AVAILABLE",
      unavailableReason: "SUBSCRIPTION_NOT_ELIGIBLE",
      contract: null,
    });
  });

  it("결제 전 대표 입장에서는 신청 확정→동의→가짜 첫 결제까지 이어서 볼 수 있다", async () => {
    seedAt(INSTANTS[2], "OWNER_UNPAID");
    const path = "/api/subscriptions/launch-paid-promotion";
    const post = async (url: string, body: unknown) =>
      LaunchPaidPromotionSchema.parse(
        await (
          await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          })
        ).json(),
      );
    const eligible = LaunchPaidPromotionSchema.parse(await get(`${path}?planCode=BUSINESS`));
    expect(eligible.state).toBe("ELIGIBLE");
    const contracted = await post(
      `${path}/contract`,
      contractBody(must(eligible.offer), { confirmed: true }),
    );
    expect(contracted.state).toBe("READY_FOR_CONSENT");
    const consented = await post(
      `${path}/consent`,
      consentBody(must(contracted.contract), must(contracted.consent), { confirmed: true }),
    );
    expect(consented.state).toBe("READY_FOR_FIRST_PAYMENT");
    const paid = await fetch("/api/subscriptions/first-payment", { method: "POST" });
    expect(paid.status).toBe(200);
    const after = LaunchPaidPromotionSchema.parse(await get(path));
    expect(after.state).toBe("PAID_PERIOD");
    expect(after.contract?.statement).toContain("시연 데이터");
  });
});
