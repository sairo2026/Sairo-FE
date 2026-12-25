// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { mockErrors } from "@/mocks/error-responses";
import { billingState, buildSubscription, resetBillingState } from "@/mocks/handlers/billing";
import { resetMockCustomerState, setMockCustomerState } from "@/mocks/handlers/customer";
import { resetMockPropertyState, setMockPropertyState } from "@/mocks/handlers/property";
import { buildMockTask, resetMockWorkState, setMockWorkState } from "@/mocks/handlers/work";
import { server, startMockServer } from "@/mocks/server";
import { ApiError } from "@/shared/api/client";
import { createQueryClient } from "@/shared/api/query-client";
import { ToastProvider } from "@/shared/components/ui/toast";
import { OfficeAccessProvider } from "@/shared/session/office-access-context";
import { accessContext, renderOffice } from "@/shared/testing/office-render";
import { billingKeys } from "@/features/billing/hooks/billing-queries";
import { customerKeys } from "@/features/customer/hooks/customer-queries";
import { propertyKeys } from "@/features/property/hooks/property-queries";
import { homeKeys } from "../hooks/home-queries";
import { COORDINATION_STATUSES, statusLabel } from "@/features/visit/model/labels";
import { HomeDashboard } from "./home-dashboard";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/",
}));

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockWorkState();
  resetMockPropertyState();
  resetMockCustomerState();
  resetBillingState();
});

afterAll(() => stopServer());

const PROBE = { page: 0, size: 25 } as const;

function todayKey(): string {
  return new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);
}

function renderWithClient(queryClient: ReturnType<typeof createQueryClient>) {
  return render(
    <QueryClientProvider client={queryClient}>
      <OfficeAccessProvider
        value={{
          context: accessContext({ accessCondition: "ACTIVE", officeId: 12, role: "OWNER" }),
          role: "OWNER",
          isReadOnly: false,
        }}
      >
        <ToastProvider>
          <HomeDashboard />
        </ToastProvider>
      </OfficeAccessProvider>
    </QueryClientProvider>,
  );
}

function yesterday(): string {
  return new Date(Date.now() + 9 * 3_600_000 - 86_400_000).toISOString().slice(0, 10);
}

describe("홈 대시보드", () => {
  it("선택한 날의 서버 일정과 장소를 보여주고 다른 달로 이동한다", async () => {
    const user = userEvent.setup();
    const seoul = new Date(Date.now() + 9 * 3_600_000);
    const today = seoul.toISOString().slice(0, 10);
    const next = new Date(Date.UTC(seoul.getUTCFullYear(), seoul.getUTCMonth() + 1, 1))
      .toISOString()
      .slice(0, 10);
    const dates: string[] = [];
    server.use(
      http.get("/api/home/calendar", ({ request }) => {
        const date = new URL(request.url).searchParams.get("date") ?? "";
        dates.push(date);
        return HttpResponse.json({
          date,
          monthDays: [{ date, visitCount: 1, taskCount: 1 }],
          visits: [
            {
              scheduleItemId: 815,
              coordinationId: 507,
              scheduledStartAt: `${date}T12:00:00+09:00`,
              scheduledEndAt: `${date}T12:30:00+09:00`,
              propertyName: "서버 반환 방문 대상",
              status: "SCHEDULED",
            },
          ],
          tasks: [
            {
              taskId: 912,
              title: "서버 반환 계약 업무",
              dueDate: date,
              dueTime: "15:30:00",
              sourceType: "CONTRACT_BALANCE",
              sourceId: 643,
            },
          ],
        });
      }),
    );
    renderOffice(<HomeDashboard />);
    const calendar = await screen.findByRole("region", { name: "캘린더" });
    expect(
      (await within(calendar).findByRole("link", { name: /서버 반환 방문 대상/ })).getAttribute(
        "href",
      ),
    ).toBe("/coordinations/507");
    expect(
      within(calendar)
        .getByRole("link", { name: /서버 반환 계약 업무.*15:30/ })
        .getAttribute("href"),
    ).toBe("/contracts/643");
    await user.click(within(calendar).getByRole("button", { name: "다음 달" }));
    await waitFor(() => expect(dates).toContain(next));
    expect(dates).toContain(today);
  });

  it("불러오는 동안 로딩을 보여주고 오늘 방문·업무·조율 현황을 표시한다", async () => {
    renderOffice(<HomeDashboard />, { role: "OWNER" });
    expect(document.querySelector("[aria-busy=true]")).not.toBeNull();
    const work = await screen.findByRole("region", { name: "오늘 업무 리스트" });
    expect(within(work).getByText("서울특별시 성북구 정릉로 77")).not.toBeNull();
    expect(screen.getByRole("button", { name: "업무 방문 안내 문자 확인 열기" })).not.toBeNull();
    expect(screen.getByRole("link", { name: "계약 만기 D-90 2건" })).not.toBeNull();
    expect(screen.getByRole("link", { name: "오늘 방문 목록 1건" })).not.toBeNull();
    expect(screen.getByRole("link", { name: "방문 조율 중 1건" })).not.toBeNull();
    expect(screen.getByText("임대 만기 90일 전 후속업무")).not.toBeNull();
    expect(screen.getByText("전세 계약 D-90 후속업무")).not.toBeNull();
    const status = screen.getByRole("region", { name: "방문 조율 현황" });
    expect(within(status).getAllByRole("listitem")).toHaveLength(9);
    const calendar = screen.getByRole("grid", { name: "이번 달 일정" });
    const rows = within(calendar).getAllByRole("row");
    expect(rows.length).toBeGreaterThanOrEqual(5);
    expect(within(rows[0] as HTMLElement).getAllByRole("columnheader")).toHaveLength(7);
    for (const row of rows.slice(1)) {
      expect(within(row as HTMLElement).getAllByRole("gridcell")).toHaveLength(7);
    }
  });

  it("후속업무 항목은 계약 ID가 있으면 해당 계약의 후속업무 확인 화면으로 이어진다", async () => {
    renderOffice(<HomeDashboard />, { role: "OWNER" });
    const list = await screen.findByRole("list", { name: "계약 후속업무" });
    const link = within(list).getByRole("link", { name: /전세 계약 D-90 후속업무/ });
    expect(link.getAttribute("href")).toBe("/contracts/601/followups");
  });

  it("계약 ID가 없는 응답이어도 화면이 깨지지 않고 만기 계약 목록으로 이어진다", async () => {
    setMockWorkState({
      followupTasks: [{ taskId: 7002, title: "ID 없는 후속업무", dueDate: "2026-12-02" }],
    });
    renderOffice(<HomeDashboard />, { role: "OWNER" });
    const link = await screen.findByRole("link", { name: /ID 없는 후속업무/ });
    expect(link.getAttribute("href")).toBe("/contracts?tab=maturity");
  });

  it("후속업무 항목에 호버·누름 상태 클래스가 있다", async () => {
    renderOffice(<HomeDashboard />, { role: "OWNER" });
    const link = await screen.findByRole("link", { name: /전세 계약 D-90 후속업무/ });
    expect(link.className).toContain("clickable-row");
  });

  it("업무 만들기 버튼은 오늘 업무 리스트 카드 머리에 있고 알림함 버튼은 홈 본문에 없다", async () => {
    renderOffice(<HomeDashboard />, { role: "OWNER" });
    const tasks = await screen.findByRole("region", { name: "오늘 업무 리스트" });
    expect(within(tasks).getByRole("button", { name: "+ 업무 만들기" })).not.toBeNull();
    expect(screen.queryByRole("link", { name: /알림함/ })).toBeNull();
  });

  it("읽기 전용 상태에서는 업무 만들기 버튼이 꺼진다", async () => {
    renderOffice(<HomeDashboard />, { role: "OWNER", isReadOnly: true });
    const button = await screen.findByRole("button", { name: "+ 업무 만들기" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
  });

  it("카드 미등록 알림은 대표 홈 본문과 직원 홈에 표시하지 않는다", async () => {
    const owner = renderOffice(<HomeDashboard />, { role: "OWNER" });
    await waitFor(() => expect(owner.queryClient.isFetching()).toBe(0));
    expect(screen.queryByText("결제 카드가 등록되지 않았습니다.")).toBeNull();
    cleanup();
    renderOffice(<HomeDashboard />, { role: "AGENT" });
    await screen.findByRole("link", { name: "신청 대기 0건" });
    expect(screen.queryByText("결제 카드가 등록되지 않았습니다.")).toBeNull();
  });

  it("매물과 고객이 모두 없으면 대표에게 첫 사용 안내 카드를 보여준다", async () => {
    setMockPropertyState({ properties: [] });
    setMockCustomerState({ customers: [] });
    renderOffice(<HomeDashboard />, { role: "OWNER" });
    const guide = await screen.findByRole("region", { name: "첫 사용 안내" });
    expect(within(guide).getByRole("link", { name: "매물 등록" }).getAttribute("href")).toBe(
      "/properties/new",
    );
    expect(within(guide).getByRole("link", { name: "고객 등록" }).getAttribute("href")).toBe(
      "/customers/new",
    );
    expect(within(guide).getByRole("link", { name: "데이터 이전" }).getAttribute("href")).toBe(
      "/import",
    );
    expect(
      (await within(guide).findByRole("link", { name: "카드 등록 안내" })).getAttribute("href"),
    ).toBe("/billing/card-guide");
    expect(screen.getAllByRole("link", { name: "카드 등록 안내" })).toHaveLength(1);
    expect(within(guide).getByRole("link", { name: "사용법 보기" }).getAttribute("href")).toBe(
      "/help",
    );
  });

  it("직원에게는 첫 사용 안내 카드에 데이터 이전과 카드 안내가 없다", async () => {
    setMockPropertyState({ properties: [] });
    setMockCustomerState({ customers: [] });
    const { queryClient } = renderOffice(<HomeDashboard />, { role: "AGENT" });
    const guide = await screen.findByRole("region", { name: "첫 사용 안내" });
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(within(guide).getByRole("link", { name: "매물 등록" })).not.toBeNull();
    expect(within(guide).getByRole("link", { name: "사용법 보기" })).not.toBeNull();
    expect(within(guide).queryByRole("link", { name: "데이터 이전" })).toBeNull();
    expect(screen.queryByRole("link", { name: "카드 등록 안내" })).toBeNull();
  });

  it("매물이나 고객이 하나라도 있으면 첫 사용 안내 카드를 숨긴다", async () => {
    setMockCustomerState({ customers: [] });
    const { queryClient } = renderOffice(<HomeDashboard />, { role: "OWNER" });
    await screen.findByRole("link", { name: "신청 대기 0건" });
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(screen.queryByRole("region", { name: "첫 사용 안내" })).toBeNull();
  });

  it("중개보조원과 읽기 전용 상태에서는 첫 사용 안내 카드를 보여주지 않는다", async () => {
    setMockPropertyState({ properties: [] });
    setMockCustomerState({ customers: [] });
    const deputy = renderOffice(<HomeDashboard />, { role: "DEPUTY" });
    await screen.findByRole("link", { name: "신청 대기 0건" });
    await waitFor(() => expect(deputy.queryClient.isFetching()).toBe(0));
    expect(screen.queryByRole("region", { name: "첫 사용 안내" })).toBeNull();
    cleanup();
    const readOnly = renderOffice(<HomeDashboard />, { role: "OWNER", isReadOnly: true });
    await screen.findByRole("link", { name: "신청 대기 0건" });
    await waitFor(() => expect(readOnly.queryClient.isFetching()).toBe(0));
    expect(screen.queryByRole("region", { name: "첫 사용 안내" })).toBeNull();
  });

  it("카드를 이미 등록한 대표 홈에는 카드 등록 안내 링크가 없다", async () => {
    billingState.subscription = buildSubscription({
      paymentMethod: {
        cardIssuer: "신한카드",
        cardLast4: "1234",
        registeredAt: "2026-11-10T09:00:00+09:00",
      },
      readiness: { hasValidConsent: true, hasBillingKey: true },
    });
    const { queryClient } = renderOffice(<HomeDashboard />, { role: "OWNER" });
    await screen.findByRole("link", { name: "신청 대기 0건" });
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(screen.queryByRole("link", { name: "카드 등록 안내" })).toBeNull();
  });

  it("방문 신청 현황 건수와 읽지 않은 방문 신청 알림 수를 보여준다", async () => {
    setMockWorkState({
      unreadVisitRequestNoticeCount: 3,
      visitRequestSummary: { pendingCount: 4, revalidationFailedCount: 1, timeClosedCount: 2 },
    });
    renderOffice(<HomeDashboard />);
    expect(await screen.findByRole("link", { name: "신청 대기 4건" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "조건 확인 실패 1건" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "마감된 신청 2건" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "읽지 않은 방문 신청 알림 3건" })).toBeTruthy();
  });

  it("방문 신청 현황의 세 항목은 뜻을 한 줄로 설명한다", async () => {
    renderOffice(<HomeDashboard />);
    await screen.findByRole("link", { name: "신청 대기 0건" });
    expect(screen.getByText("승인자가 아직 선택하지 않은 신청입니다.")).toBeTruthy();
    expect(screen.getByText("선택된 뒤 최신 조건과 일정 확인에 실패한 신청입니다.")).toBeTruthy();
    expect(screen.getByText("같은 매물의 다른 신청이 확정되어 마감된 신청입니다.")).toBeTruthy();
  });

  it("방문 조율 현황의 상태 태그는 각 상태로 거른 조율 목록으로 이어진다", async () => {
    renderOffice(<HomeDashboard />, { role: "OWNER" });
    const status = await screen.findByRole("region", { name: "방문 조율 현황" });
    const links = within(status).getAllByRole("link");
    expect(links).toHaveLength(COORDINATION_STATUSES.length);
    COORDINATION_STATUSES.forEach((value) => {
      const link = links.find(
        (item) => item.getAttribute("href") === `/coordinations?status=${value}`,
      );
      expect(link?.textContent).toContain(value === "CONFIRMED" ? "방문 예정" : statusLabel(value));
    });
    expect(within(status).getByRole("list", { name: "조율 중" }).children).toHaveLength(5);
    expect(within(status).getByRole("list", { name: "조율 끝" }).children).toHaveLength(4);
  });

  it("신청 현황 카드는 신청 상태가 조율 상태와 달라 필터 없는 조율 목록으로 이어진다", async () => {
    renderOffice(<HomeDashboard />);
    for (const name of ["신청 대기 0건", "조건 확인 실패 0건", "마감된 신청 0건"]) {
      const link = await screen.findByRole("link", { name });
      expect(link.getAttribute("href")).toBe("/coordinations");
      expect(link.className).toContain("clickable-card");
    }
  });

  it("읽지 않은 방문 신청 알림 링크는 방문 신청 알림 탭을 연다", async () => {
    renderOffice(<HomeDashboard />);
    const link = await screen.findByRole("link", { name: /읽지 않은 방문 신청 알림 \d+건/ });
    expect(link.getAttribute("href")).toBe("/notifications?tab=visit-request");
  });

  it("기한이 지난 미완료 업무를 오늘 업무와 따로 보여준다", async () => {
    setMockWorkState({
      tasks: [
        buildMockTask({ taskId: 1, title: "지난 업무", dueDate: yesterday() }),
        buildMockTask({ taskId: 2, title: "오늘 업무" }),
      ],
    });
    renderOffice(<HomeDashboard />, { role: "AGENT" });
    const overdue = await screen.findByRole("list", { name: "기한이 지난 업무" });
    expect(screen.getByText("할 일 제목")).not.toBeNull();
    expect(within(overdue).getByText("지난 업무")).not.toBeNull();
    const today = screen.getByRole("list", { name: "오늘 예정 업무" });
    expect(within(today).getByText("오늘 업무")).not.toBeNull();
    expect(within(today).queryByText("지난 업무")).toBeNull();
  });

  it("계약에서 생긴 업무는 그 계약으로 이동하고 그 외 업무는 업무 상세 창을 연다", async () => {
    setMockWorkState({
      tasks: [
        buildMockTask({
          taskId: 11,
          title: "잔금 예정 확인",
          sourceType: "CONTRACT_BALANCE",
          sourceId: 601,
        }),
        buildMockTask({
          taskId: 12,
          title: "만기 확인",
          sourceType: "CONTRACT_MATURITY",
          sourceId: 602,
        }),
        buildMockTask({ taskId: 13, title: "방문 준비", sourceType: "VISIT", sourceId: 5001 }),
        buildMockTask({ taskId: 14, title: "직접 만든 업무" }),
      ],
    });
    const user = userEvent.setup();
    renderOffice(<HomeDashboard />, { role: "OWNER" });
    const balance = await screen.findByRole("link", { name: "업무 잔금 예정 확인의 계약 보기" });
    expect(balance.getAttribute("href")).toBe("/contracts/601");
    expect(
      screen.getByRole("link", { name: "업무 만기 확인의 계약 보기" }).getAttribute("href"),
    ).toBe("/contracts/602");
    expect(screen.queryByRole("link", { name: "업무 방문 준비의 계약 보기" })).toBeNull();
    expect(screen.queryByRole("link", { name: "업무 직접 만든 업무의 계약 보기" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "업무 방문 준비 열기" }));
    expect(await screen.findByRole("dialog")).not.toBeNull();
  });

  it("오늘 방문은 20건만 그리고 전체 건수와 캘린더로 가는 길을 보여준다", async () => {
    const visits = Array.from({ length: 25 }, (_, i) => ({
      scheduleItemId: 9000 + i,
      coordinationId: 9500 + i,
      scheduledStartAt: "2026-11-10T14:00:00+09:00",
      propertyAddress: `상한 시험 매물 ${i + 1}`,
      customerName: `상한 고객 ${i + 1}`,
    }));
    setMockWorkState({ todayVisits: visits });
    const requested: string[] = [];
    const record = ({ request }: { request: Request }) => {
      const url = new URL(request.url);
      if (url.pathname === "/api/home") requested.push(url.search);
    };
    server.events.on("request:start", record);
    renderOffice(<HomeDashboard />, { role: "OWNER" });
    expect(await screen.findByRole("link", { name: "오늘 방문 목록 25건" })).not.toBeNull();
    const work = screen.getByRole("region", { name: "오늘 업무 리스트" });
    expect(within(work).getAllByText(/^상한 시험 매물 \d+$/)).toHaveLength(20);
    expect(within(work).queryByText("상한 시험 매물 21")).toBeNull();
    const more = within(work).getByRole("link", { name: "오늘 방문 전체 25건은 캘린더에서 보기" });
    expect(more.getAttribute("href")).toBe("#home-calendar");
    expect(document.getElementById("home-calendar")).not.toBeNull();
    expect(requested).toContain("?todayVisitLimit=20");
    server.events.removeListener("request:start", record);
  });

  it("캘린더는 그날 방문을 20건씩 받고 더 보기로 나머지를 이어 받는다", async () => {
    const user = userEvent.setup();
    const today = new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);
    const visits = Array.from({ length: 25 }, (_, i) => ({
      scheduleItemId: 9100 + i,
      coordinationId: 9600 + i,
      scheduledStartAt: `${today}T09:00:00+09:00`,
      propertyAddress: `달력 시험 매물 ${i + 1}`,
      customerName: `달력 고객 ${i + 1}`,
    }));
    setMockWorkState({ todayVisits: visits });
    const requested: string[] = [];
    const record = ({ request }: { request: Request }) => {
      const url = new URL(request.url);
      if (url.pathname === "/api/home/calendar") requested.push(url.search);
    };
    server.events.on("request:start", record);
    try {
      renderOffice(<HomeDashboard />, { role: "OWNER" });
      const calendar = await screen.findByRole("region", { name: "캘린더" });
      const more = await within(calendar).findByRole("button", {
        name: "방문 더 보기 (20/25건)",
      });
      const visitLinks = () =>
        within(calendar)
          .getAllByRole("link")
          .filter((link) => /^\/coordinations\/96\d\d$/.test(link.getAttribute("href") ?? ""));
      expect(visitLinks()).toHaveLength(20);
      await user.click(more);
      await waitFor(() =>
        expect(visitLinks().map((link) => link.getAttribute("href"))).toEqual(
          Array.from({ length: 25 }, (_, i) => `/coordinations/${9600 + i}`),
        ),
      );
      expect(within(calendar).queryByRole("button", { name: /방문 더 보기/ })).toBeNull();
      expect(requested).toContain(`?date=${today}&visitLimit=20`);
      expect(requested).toContain(`?date=${today}&visitLimit=21&visitOffset=19`);
    } finally {
      server.events.removeListener("request:start", record);
    }
  });

  function seoulTodayKey() {
    return new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);
  }

  function calendarVisitHrefs(calendar: HTMLElement) {
    return within(calendar)
      .getAllByRole("link")
      .map((link) => link.getAttribute("href") ?? "")
      .filter((href) => /^\/coordinations\/97\d\d$/.test(href));
  }

  it("캘린더 쪽을 이으면 서버 순서(시작 시각, id)대로 빠짐·겹침 없이 보인다", async () => {
    const user = userEvent.setup();
    const today = seoulTodayKey();
    // 늦은 시각과 큰 id부터 넣어 입력 순서와 계약 순서를 어긋나게 한다.
    const visits = Array.from({ length: 25 }, (_, i) => ({
      scheduleItemId: 9200 + i,
      coordinationId: 9700 + i,
      scheduledStartAt: `${today}T${String(9 + Math.floor(i / 5)).padStart(2, "0")}:00:00+09:00`,
      propertyAddress: `순서 시험 매물 ${i + 1}`,
      customerName: `순서 고객 ${i + 1}`,
    })).reverse();
    setMockWorkState({ todayVisits: visits });
    renderOffice(<HomeDashboard />, { role: "OWNER" });
    const calendar = await screen.findByRole("region", { name: "캘린더" });
    await user.click(
      await within(calendar).findByRole("button", { name: "방문 더 보기 (20/25건)" }),
    );
    const expected = Array.from({ length: 25 }, (_, i) => `/coordinations/${9700 + i}`);
    await waitFor(() => expect(calendarVisitHrefs(calendar)).toEqual(expected));
  });

  it("쪽을 받는 사이 그날 방문이 바뀌면 첫 쪽부터 다시 받아 빠진 방문 없이 보인다", async () => {
    const user = userEvent.setup();
    const today = seoulTodayKey();
    const visits = Array.from({ length: 25 }, (_, i) => ({
      scheduleItemId: 9300 + i,
      coordinationId: 9701 + i,
      scheduledStartAt: `${today}T10:00:00+09:00`,
      propertyAddress: `변경 시험 매물 ${i + 1}`,
      customerName: `변경 고객 ${i + 1}`,
    }));
    setMockWorkState({ todayVisits: visits });
    renderOffice(<HomeDashboard />, { role: "OWNER" });
    const calendar = await screen.findByRole("region", { name: "캘린더" });
    const more = await within(calendar).findByRole("button", { name: "방문 더 보기 (20/25건)" });
    // 첫 쪽을 받은 뒤 맨 앞에 방문이 하나 생긴다. 다음 쪽은 한 칸 밀려 20번째 방문이 다시 온다.
    setMockWorkState({
      todayVisits: [
        {
          scheduleItemId: 9299,
          coordinationId: 9700,
          scheduledStartAt: `${today}T09:00:00+09:00`,
          propertyAddress: "새로 생긴 방문",
          customerName: "새 고객",
        },
        ...visits,
      ],
    });
    await user.click(more);
    const expected = Array.from({ length: 26 }, (_, i) => `/coordinations/${9700 + i}`);
    await waitFor(() => expect(calendarVisitHrefs(calendar)).toEqual(expected));
    expect(within(calendar).queryByRole("button", { name: /방문 더 보기/ })).toBeNull();
  });

  it("전체 건수가 같아도 앞쪽 방문이 취소되고 뒤에 생기면 겹쳐 받은 방문으로 알아채 다시 받는다", async () => {
    const user = userEvent.setup();
    const today = seoulTodayKey();
    const visit = (i: number) => ({
      scheduleItemId: 9800 + i,
      coordinationId: 9700 + i,
      scheduledStartAt: `${today}T${String(8 + Math.floor(i / 4)).padStart(2, "0")}:00:00+09:00`,
      propertyAddress: `밀림 시험 매물 ${i}`,
      customerName: `밀림 고객 ${i}`,
    });
    setMockWorkState({ todayVisits: Array.from({ length: 25 }, (_, i) => visit(i)) });
    renderOffice(<HomeDashboard />, { role: "OWNER" });
    const calendar = await screen.findByRole("region", { name: "캘린더" });
    const more = await within(calendar).findByRole("button", { name: "방문 더 보기 (20/25건)" });
    // 첫 쪽을 받은 뒤 맨 앞 방문이 취소되고 맨 뒤에 하나가 생긴다. 전체는 그대로 25건이다.
    setMockWorkState({ todayVisits: Array.from({ length: 25 }, (_, i) => visit(i + 1)) });
    await user.click(more);
    const expected = Array.from({ length: 25 }, (_, i) => `/coordinations/${9701 + i}`);
    await waitFor(() => expect(calendarVisitHrefs(calendar)).toEqual(expected));
    expect(within(calendar).queryByRole("button", { name: /방문 더 보기/ })).toBeNull();
    expect(within(calendar).queryByText(/빠진 방문이 있을 수 있습니다/)).toBeNull();
  });

  it("쪽이 계속 맞지 않으면 빠졌을 수 있다고 알리고 처음부터 다시 불러오게 한다", async () => {
    const user = userEvent.setup();
    const firstPages: string[] = [];
    let consistent = false;
    server.use(
      http.get("/api/home/calendar", ({ request }) => {
        const params = new URL(request.url).searchParams;
        const date = params.get("date") ?? "";
        const offset = params.get("visitOffset");
        if (offset === null) firstPages.push(date);
        const row = (id: number) => ({
          scheduleItemId: id,
          coordinationId: 9700 + (id % 100),
          scheduledStartAt: `${date}T10:00:00+09:00`,
          scheduledEndAt: `${date}T10:30:00+09:00`,
          propertyName: `불일치 매물 ${id}`,
          status: "SCHEDULED",
        });
        // 고치기 전에는 다음 쪽의 겹친 첫 방문이 늘 앞 쪽 마지막 방문과 달라 계속 어긋난다.
        const visits =
          offset === null
            ? Array.from({ length: 20 }, (_, i) => row(9900 + i))
            : consistent
              ? Array.from({ length: 6 }, (_, i) => row(9919 + i))
              : Array.from({ length: 6 }, (_, i) => row(9950 + i));
        return HttpResponse.json({
          date,
          monthDays: [{ date, visitCount: 25, taskCount: 0 }],
          visits,
          visitTotal: 25,
          tasks: [],
        });
      }),
    );
    renderOffice(<HomeDashboard />, { role: "OWNER" });
    const calendar = await screen.findByRole("region", { name: "캘린더" });
    await user.click(
      await within(calendar).findByRole("button", { name: "방문 더 보기 (20/25건)" }),
    );
    const reload = await within(calendar).findByRole("button", { name: "처음부터 다시 불러오기" });
    expect(within(calendar).getByText(/빠진 방문이 있을 수 있습니다/)).not.toBeNull();
    expect(within(calendar).queryByRole("button", { name: /방문 더 보기/ })).toBeNull();
    // 처음 1번과 자동으로 다시 받은 2번에서 멈추고 더 요청하지 않는다.
    await waitFor(() => expect(firstPages).toHaveLength(3));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(firstPages).toHaveLength(3);

    // 서버가 맞는 쪽을 주게 된 뒤 사용자가 다시 불러오면 전체 목록이 이어지고 안내가 사라진다.
    consistent = true;
    await user.click(reload);
    await waitFor(() =>
      expect(calendarVisitHrefs(calendar)).toEqual(
        Array.from({ length: 25 }, (_, i) => `/coordinations/${9700 + i}`),
      ),
    );
    expect(firstPages).toHaveLength(4);
    expect(within(calendar).queryByText(/빠진 방문이 있을 수 있습니다/)).toBeNull();
    expect(within(calendar).queryByRole("button", { name: /방문 더 보기/ })).toBeNull();
  });

  it("키보드로 마지막 쪽을 받으면 초점이 새로 붙은 첫 방문으로 간다", async () => {
    const user = userEvent.setup();
    const today = seoulTodayKey();
    setMockWorkState({
      todayVisits: Array.from({ length: 25 }, (_, i) => ({
        scheduleItemId: 9800 + i,
        coordinationId: 9700 + i,
        scheduledStartAt: `${today}T${String(8 + Math.floor(i / 4)).padStart(2, "0")}:00:00+09:00`,
        propertyAddress: `초점 시험 매물 ${i}`,
        customerName: `초점 고객 ${i}`,
      })),
    });
    renderOffice(<HomeDashboard />, { role: "OWNER" });
    const calendar = await screen.findByRole("region", { name: "캘린더" });
    const more = await within(calendar).findByRole("button", { name: "방문 더 보기 (20/25건)" });
    more.focus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(calendarVisitHrefs(calendar)).toHaveLength(25));
    await waitFor(() =>
      expect(document.activeElement?.getAttribute("href")).toBe("/coordinations/9720"),
    );
  });

  it("다시 받는 중에는 방문 더 보기를 막아 낡은 첫 쪽 뒤로 이어 받지 않는다", async () => {
    const user = userEvent.setup();
    const today = seoulTodayKey();
    const visits = Array.from({ length: 25 }, (_, i) => ({
      scheduleItemId: 9600 + i,
      coordinationId: 9700 + i,
      scheduledStartAt: `${today}T13:00:00+09:00`,
      propertyAddress: `잠금 시험 매물 ${i + 1}`,
      customerName: `잠금 고객 ${i + 1}`,
    }));
    setMockWorkState({ todayVisits: visits });
    const { queryClient } = renderOffice(<HomeDashboard />, { role: "OWNER" });
    const calendar = await screen.findByRole("region", { name: "캘린더" });
    const more = await within(calendar).findByRole("button", { name: "방문 더 보기 (20/25건)" });

    // 첫 쪽 다시 받기를 붙잡아 두고, 그 사이 맨 앞 방문이 취소된다.
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const offsets: string[] = [];
    server.use(
      http.get("/api/home/calendar", async ({ request }) => {
        const offset = new URL(request.url).searchParams.get("visitOffset");
        if (offset === null) await gate;
        else offsets.push(offset);
        // 아무것도 돌려주지 않으면 기본 처리기가 현재 상태로 응답한다.
      }),
    );
    setMockWorkState({ todayVisits: visits.slice(1) });
    void queryClient.invalidateQueries({ queryKey: ["home"] });
    await waitFor(() => expect((more as HTMLButtonElement).disabled).toBe(true));
    await user.click(more);
    expect(offsets, "다시 받는 중에는 다음 쪽을 요청하지 않는다").toEqual([]);

    release();
    const expected = Array.from({ length: 24 }, (_, i) => `/coordinations/${9701 + i}`);
    const button = await within(calendar).findByRole("button", { name: "방문 더 보기 (20/24건)" });
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    await user.click(button);
    await waitFor(() => expect(calendarVisitHrefs(calendar)).toEqual(expected));
    expect(offsets).toEqual(["19"]);
  });

  it("다음 쪽만 404여도 이전 서버로 보지 않고 그 쪽을 다시 요청한다", async () => {
    const user = userEvent.setup();
    const today = seoulTodayKey();
    const offsets: string[] = [];
    server.use(
      http.get("/api/home/calendar", ({ request }) => {
        const params = new URL(request.url).searchParams;
        const date = params.get("date") ?? "";
        const offset = params.get("visitOffset");
        if (offset !== null) {
          offsets.push(offset);
          return HttpResponse.json(
            { code: "NOT_FOUND", message: "찾을 수 없습니다." },
            { status: 404 },
          );
        }
        return HttpResponse.json({
          date,
          monthDays: [{ date, visitCount: 25, taskCount: 0 }],
          visits: Array.from({ length: 20 }, (_, i) => ({
            scheduleItemId: 9400 + i,
            coordinationId: 9700 + i,
            scheduledStartAt: `${date}T10:00:00+09:00`,
            scheduledEndAt: `${date}T10:30:00+09:00`,
            propertyName: `쪽 실패 매물 ${i + 1}`,
            status: "SCHEDULED",
          })),
          visitTotal: 25,
          tasks: [],
        });
      }),
    );
    renderOffice(<HomeDashboard />, { role: "OWNER" });
    const calendar = await screen.findByRole("region", { name: "캘린더" });
    await user.click(
      await within(calendar).findByRole("button", { name: "방문 더 보기 (20/25건)" }),
    );
    expect(await within(calendar).findByText(/일정 일부를 불러오지 못했습니다/)).not.toBeNull();
    expect(within(calendar).getByRole("button", { name: "다음 달" })).not.toBeNull();
    expect(calendarVisitHrefs(calendar)).toHaveLength(20);
    await user.click(within(calendar).getByRole("button", { name: "다시 시도" }));
    await waitFor(() => expect(offsets).toEqual(["19", "19"]));
    expect(today).toBe(seoulTodayKey());
  });

  it("다른 날을 보고 있어도 오늘 방문 전체 링크는 캘린더를 오늘로 되돌린다", async () => {
    const user = userEvent.setup();
    const today = seoulTodayKey();
    const visits = Array.from({ length: 25 }, (_, i) => ({
      scheduleItemId: 9500 + i,
      coordinationId: 9700 + i,
      scheduledStartAt: `${today}T11:00:00+09:00`,
      propertyAddress: `링크 시험 매물 ${i + 1}`,
      customerName: `링크 고객 ${i + 1}`,
    }));
    setMockWorkState({ todayVisits: visits });
    renderOffice(<HomeDashboard />, { role: "OWNER" });
    const calendar = await screen.findByRole("region", { name: "캘린더" });
    await user.click(await within(calendar).findByRole("button", { name: "다음 달" }));
    const [, month, day] = today.split("-").map(Number);
    const todayHeading = `${month}월 ${day}일 일정`;
    await waitFor(() =>
      expect(within(calendar).queryByRole("heading", { name: todayHeading })).toBeNull(),
    );
    await user.click(screen.getByRole("link", { name: "오늘 방문 전체 25건은 캘린더에서 보기" }));
    const refreshed = await screen.findByRole("region", { name: "캘린더" });
    expect(await within(refreshed).findByRole("heading", { name: todayHeading })).not.toBeNull();
  });

  it("방문과 업무가 없으면 빈 안내를 보여준다", async () => {
    setMockWorkState({ tasks: [], todayVisits: [], followupTasks: [], calendarDays: [] });
    renderOffice(<HomeDashboard />, { role: "OWNER" });
    expect(await screen.findByText("오늘 확정된 방문이 없습니다.")).not.toBeNull();
    expect(screen.getByText("오늘 할 업무가 없습니다.")).not.toBeNull();
    expect(screen.queryByText("할 일 제목")).toBeNull();
    expect(screen.getByText("제출할 후속업무가 없습니다.")).not.toBeNull();
  });

  it("일별 API가 없는 이전 서버에서도 당월 일정과 오늘 업무를 표시합니다", async () => {
    server.use(
      http.get("/api/home/calendar", () =>
        HttpResponse.json({ code: "RESOURCE_NOT_FOUND" }, { status: 404 }),
      ),
    );
    renderOffice(<HomeDashboard />, { role: "OWNER" });
    const calendar = await screen.findByRole("region", { name: "캘린더" });
    expect(
      await within(calendar).findByRole("button", { name: /방문 안내 문자 확인/ }),
    ).not.toBeNull();
    expect(within(calendar).queryByRole("button", { name: "다음 달" })).toBeNull();
  });

  it("중개보조원 홈은 계약 만기 카드와 후속업무를 숨기고 본인 업무만 보여준다", async () => {
    setMockWorkState({
      callerRole: "DEPUTY",
      callerMembershipId: 7,
      tasks: [
        buildMockTask({ taskId: 1, title: "내 일반서무", assigneeMembershipId: 7 }),
        buildMockTask({ taskId: 2, title: "남의 업무", assigneeMembershipId: 2 }),
      ],
    });
    renderOffice(<HomeDashboard />, { role: "DEPUTY" });
    const tasks = await screen.findByRole("region", { name: "오늘 업무 리스트" });
    expect(await within(tasks).findByText("내 일반서무")).not.toBeNull();
    const calendar = screen.getByRole("region", { name: "캘린더" });
    expect(within(calendar).getByRole("button", { name: /내 일반서무/ })).not.toBeNull();
    expect(within(calendar).queryByText("남의 업무")).toBeNull();
    expect(screen.queryByText("남의 업무")).toBeNull();
    expect(screen.queryByText("계약 만기 D-90")).toBeNull();
    expect(screen.queryByText("임대 만기 90일 전 후속업무")).toBeNull();
    expect(screen.getByText(/본인 일반서무와 담당 현장안내만 집계/)).not.toBeNull();
  });

  it("업무를 누르면 저장된 값을 채운 수정 팝업이 열린다", async () => {
    const user = userEvent.setup();
    setMockWorkState({
      tasks: [buildMockTask({ taskId: 6001, title: "계약서 준비", memo: "도장 챙기기" })],
    });
    renderOffice(<HomeDashboard />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "업무 계약서 준비 열기" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByDisplayValue("계약서 준비")).not.toBeNull();
    expect(within(dialog).getByDisplayValue("도장 챙기기")).not.toBeNull();
    expect(within(dialog).getByRole("button", { name: "완료 처리" })).not.toBeNull();
  });

  it("요약 응답을 기다리지 않고 본문이 쓸 요청을 함께 보내며 같은 요청을 되풀이하지 않는다", async () => {
    const started: string[] = [];
    const summaryAnsweredAfter: string[] = [];
    let summaryAnswered = false;
    const onStart = ({ request }: { request: Request }) => {
      const { pathname } = new URL(request.url);
      started.push(`${request.method} ${pathname}`);
      if (summaryAnswered) summaryAnsweredAfter.push(`${request.method} ${pathname}`);
    };
    const onResponse = ({ request }: { request: Request }) => {
      if (new URL(request.url).pathname === "/api/home") summaryAnswered = true;
    };
    server.events.on("request:start", onStart);
    server.events.on("response:mocked", onResponse);
    try {
      renderOffice(<HomeDashboard />, { role: "OWNER" });
      await screen.findByRole("region", { name: "오늘 업무 리스트" });
      await screen.findByRole("region", { name: "캘린더" });
    } finally {
      server.events.removeListener("request:start", onStart);
      server.events.removeListener("response:mocked", onResponse);
    }
    const count = (key: string) => started.filter((entry) => entry === key).length;
    const firstIndex = (key: string) => started.indexOf(key);
    // 요약과 함께 시작해야 하는 요청은 요약 응답이 오기 전에 이미 나가 있다.
    for (const key of [
      "GET /api/home/calendar",
      "POST /api/customers/slice",
      "POST /api/properties/slice",
      "GET /api/subscriptions/current",
    ]) {
      expect(firstIndex(key), key).toBeGreaterThanOrEqual(0);
      expect(summaryAnsweredAfter.includes(key), key).toBe(false);
      // 본문이 그려질 때 같은 요청을 다시 보내지 않는다.
      expect(count(key), key).toBe(1);
    }
  });

  it("서버가 기다리라고 한 요약 실패 상태로 다시 들어오면 본문 요청을 미리 보내지 않는다", async () => {
    const queryClient = createQueryClient();
    const waiting = new ApiError(429, {
      code: "RATE_LIMITED",
      message: "x",
      retryAfterSeconds: 60,
    });
    await queryClient
      .fetchQuery({ queryKey: homeKeys.summary, queryFn: () => Promise.reject(waiting) })
      .catch(() => undefined);
    const started: string[] = [];
    const onStart = ({ request }: { request: Request }) => {
      started.push(`${request.method} ${new URL(request.url).pathname}`);
    };
    server.events.on("request:start", onStart);
    try {
      render(
        <QueryClientProvider client={queryClient}>
          <OfficeAccessProvider
            value={{
              context: accessContext({ accessCondition: "ACTIVE", officeId: 12, role: "OWNER" }),
              role: "OWNER",
              isReadOnly: false,
            }}
          >
            <ToastProvider>
              <HomeDashboard />
            </ToastProvider>
          </OfficeAccessProvider>
        </QueryClientProvider>,
      );
      expect(await screen.findByText("요청이 너무 많습니다")).not.toBeNull();
      await new Promise((resolve) => setTimeout(resolve, 100));
    } finally {
      server.events.removeListener("request:start", onStart);
    }
    // 대기 시간 안이라 요약도 다시 받지 않고, 본문이 쓸 요청도 미리 보내지 않는다.
    expect(started.filter((entry) => !entry.endsWith("/api/terms"))).toEqual([]);
  });

  // 요약은 끝나지 않게 두고, 선조회되는 쿼리 하나만 서버가 기다리라고 한(429 Retry-After) 실패 상태로 둔 채 다시 들어온다.
  it.each([
    ["오늘 캘린더", "GET /api/home/calendar", () => homeKeys.calendar(todayKey()), true],
    ["매물 첫 사용 확인", "POST /api/properties/slice", () => propertyKeys.slice(PROBE), false],
    ["고객 첫 사용 확인", "POST /api/customers/slice", () => customerKeys.list(PROBE), false],
    ["구독 확인", "GET /api/subscriptions/current", () => billingKeys.subscription, false],
    [
      "무료 이용 확인",
      "GET /api/billing/promotion-periods/current",
      () => billingKeys.currentPromotion,
      false,
    ],
    [
      "런칭 프로모션 확인",
      "GET /api/subscriptions/launch-promotion",
      () => billingKeys.launchPromotion,
      false,
    ],
  ])(
    "%s이 이미 서버 대기 중이면 홈에 다시 들어와도 그 요청을 보내지 않는다",
    async (_name, request, queryKey, infinite) => {
      const queryClient = createQueryClient();
      const waiting = new ApiError(429, {
        code: "RATE_LIMITED",
        message: "x",
        retryAfterSeconds: 60,
      });
      const reject = () => Promise.reject(waiting);
      await (
        infinite
          ? queryClient.fetchInfiniteQuery({
              queryKey: queryKey(),
              queryFn: reject,
              initialPageParam: 0,
            })
          : queryClient.fetchQuery({ queryKey: queryKey(), queryFn: reject })
      ).catch(() => undefined);
      const started: string[] = [];
      const onStart = ({ request: req }: { request: Request }) => {
        started.push(`${req.method} ${new URL(req.url).pathname}`);
      };
      server.events.on("request:start", onStart);
      server.use(http.get("/api/home", () => new Promise<never>(() => undefined)));
      try {
        renderWithClient(queryClient);
        await new Promise((resolve) => setTimeout(resolve, 150));
      } finally {
        server.events.removeListener("request:start", onStart);
      }
      // 요약만 보내고, 나머지 선조회는 보내되 대기 중인 이 요청만 빠진다.
      expect(started).toContain("GET /api/home");
      expect(started).not.toContain(request);
      for (const other of [
        "GET /api/home/calendar",
        "POST /api/properties/slice",
        "POST /api/customers/slice",
        "GET /api/subscriptions/current",
      ].filter((entry) => entry !== request)) {
        expect(started, other).toContain(other);
      }
    },
  );

  it("요약은 성공하고 캘린더만 서버 대기 중이면 본문이 그려져도 캘린더 요청을 보내지 않는다", async () => {
    const queryClient = createQueryClient();
    const waiting = new ApiError(429, {
      code: "RATE_LIMITED",
      message: "x",
      retryAfterSeconds: 60,
    });
    await queryClient
      .fetchInfiniteQuery({
        queryKey: homeKeys.calendar(todayKey()),
        queryFn: () => Promise.reject(waiting),
        initialPageParam: 0,
      })
      .catch(() => undefined);
    const started: string[] = [];
    const onStart = ({ request }: { request: Request }) => {
      started.push(`${request.method} ${new URL(request.url).pathname}`);
    };
    server.events.on("request:start", onStart);
    try {
      renderWithClient(queryClient);
      await screen.findByRole("region", { name: "오늘 업무 리스트" });
      await new Promise((resolve) => setTimeout(resolve, 100));
    } finally {
      server.events.removeListener("request:start", onStart);
    }
    expect(started).toContain("GET /api/home");
    expect(started).not.toContain("GET /api/home/calendar");
  });

  it("서버 오류는 다시 시도 버튼으로 복구한다", async () => {
    server.use(http.get("/api/home", () => mockErrors.server()));
    const user = userEvent.setup();
    renderOffice(<HomeDashboard />, { role: "OWNER" });
    expect(await screen.findByText("문제가 발생했습니다")).not.toBeNull();
    server.resetHandlers();
    await user.click(screen.getByRole("button", { name: "다시 시도" }));
    expect(await screen.findByText("오늘 업무 리스트")).not.toBeNull();
  });

  it("403과 429를 구분해 안내한다", async () => {
    server.use(http.get("/api/home", () => mockErrors.forbidden()));
    const first = renderOffice(<HomeDashboard />, { role: "OWNER" });
    expect(await screen.findByText("접근 권한이 없습니다")).not.toBeNull();
    first.unmount();
    server.use(http.get("/api/home", () => mockErrors.rateLimited(30)));
    renderOffice(<HomeDashboard />, { role: "OWNER" });
    expect(await screen.findByText("요청이 너무 많습니다")).not.toBeNull();
  });
});
