// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { mockErrors } from "@/mocks/error-responses";
import { resetMockCustomerState } from "@/mocks/handlers/customer";
import {
  getMockRecentViews,
  resetMockHomeOverview,
  setMockHomeOverview,
} from "@/mocks/handlers/home-overview";
import { resetMockPropertyState } from "@/mocks/handlers/property";
import { buildMockTask, resetMockWorkState, setMockWorkState } from "@/mocks/handlers/work";
import { resetMockWorkFeatures, setMockWorkFeatures } from "@/mocks/handlers/work-features";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import type { RenderOptions } from "@/shared/testing/office-render";
import type { OverviewItem } from "../api/wire";
import { homeKeys } from "../hooks/home-queries";
import { HomeScreen } from "./home-screen";
import { RecordRecentView } from "./record-recent-view";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/home",
}));

let stopServer: () => void;
let requests: string[] = [];
const record = ({ request }: { request: Request }) => {
  const url = new URL(request.url);
  requests.push(`${request.method} ${url.pathname}${url.search}`);
};
const count = (path: string) =>
  requests.filter((item) => item === path || item.startsWith(`${path}?`)).length;

beforeAll(() => {
  stopServer = startMockServer();
  server.events.on("request:start", record);
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockWorkState();
  resetMockWorkFeatures();
  resetMockHomeOverview();
  resetMockCustomerState();
  resetMockPropertyState();
  requests = [];
});
afterAll(() => {
  server.events.removeListener("request:start", record);
  stopServer();
});

const today = () => new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);
const daysAgo = (days: number) =>
  new Date(Date.now() + 9 * 3_600_000 - days * 86_400_000).toISOString().slice(0, 10);
const item = (over: Partial<OverviewItem> & Pick<OverviewItem, "kind" | "id">): OverviewItem => ({
  title: `항목 ${over.id}`,
  ...over,
});
const region = (name: string) => screen.findByRole("region", { name });

describe("홈 기능 선택", () => {
  it.each<[string, Record<string, boolean> | null]>([
    ["기능 이름이 없는 서버", {}],
    ["기능이 꺼진 서버", { homeOverview: false }],
    ["기능 묶음이 없는 이전 서버", null],
  ])("%s에서는 기존 홈을 그대로 보이고 새 조회를 부르지 않는다", async (_name, features) => {
    setMockWorkFeatures(features);
    const { queryClient } = renderOffice(<HomeScreen />, { role: "OWNER" });
    expect(await region("오늘 업무 리스트")).not.toBeNull();
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(screen.queryByRole("switch", { name: "내 담당만 보기" })).toBeNull();
    expect(count("GET /api/home/overview")).toBe(0);
    expect(count("GET /api/home")).toBe(1);
  });

  it("새 홈에서도 달력 기능이 있으면 큰 달력으로 갈 수 있다", async () => {
    setMockWorkFeatures({ homeOverview: true, calendarRange: true });
    renderOffice(<HomeScreen />, { role: "OWNER" });
    const calendar = await region("캘린더");
    expect(screen.getByRole("switch", { name: "내 담당만 보기" })).not.toBeNull();
    const link = await within(calendar).findByRole("link", { name: /큰 달력 보기/ });
    expect(link.getAttribute("href")).toBe("/calendar");
  });

  it("기능 확인이 늦으면 기다리지 않고 기존 홈을 열고, 보는 중에는 바꾸지 않는다", async () => {
    setMockWorkFeatures({ homeOverview: true });
    let answer!: () => void;
    const held = new Promise<void>((resolve) => (answer = resolve));
    server.use(
      http.get("/api/work/features", async () => {
        await held;
        return undefined;
      }),
    );
    const { queryClient } = renderOffice(<HomeScreen />, { role: "OWNER" });
    expect(
      await screen.findByRole("region", { name: "오늘 업무 리스트" }, { timeout: 4_000 }),
    ).not.toBeNull();
    answer();
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(screen.getByRole("region", { name: "오늘 업무 리스트" })).not.toBeNull();
    expect(count("GET /api/home/overview")).toBe(0);
  });

  it("새 홈은 기존 홈 요약을 대신해 조회 수가 늘지 않고, 현황은 펼칠 때만 부른다", async () => {
    const load = async (isOn: boolean) => {
      requests = [];
      setMockWorkFeatures({ quickRecords: true, homeOverview: isOn });
      const { queryClient } = renderOffice(<HomeScreen />, { role: "OWNER" });
      await region(isOn ? "먼저 할 일" : "오늘 업무 리스트");
      await region("캘린더");
      await waitFor(() => expect(queryClient.isFetching()).toBe(0));
      return requests.length;
    };
    const classic = await load(false);
    cleanup();
    const overview = await load(true);
    expect(overview).toBeLessThanOrEqual(classic);
    expect(count("GET /api/home/overview")).toBe(1);
    expect(count("GET /api/home")).toBe(0);

    await userEvent.setup().click(screen.getByRole("button", { name: /방문·계약 현황 보기/ }));
    expect(await screen.findByRole("link", { name: "계약 만기 D-90 2건" })).not.toBeNull();
    expect(screen.getByRole("region", { name: "방문 신청 현황" })).not.toBeNull();
    expect(count("GET /api/home")).toBe(1);
  });

  it("기능을 켠 서버에서 주소가 사라졌으면 기존 홈으로 바꾼다", async () => {
    setMockWorkFeatures({ homeOverview: true });
    server.use(http.get("/api/home/overview", () => mockErrors.notFound()));
    renderOffice(<HomeScreen />, { role: "OWNER" });
    expect(await region("오늘 업무 리스트")).not.toBeNull();
  });
});

describe("홈 한눈에 보기", () => {
  it("이유와 담당을 보이고 항목마다 맞는 화면으로 보낸다", async () => {
    setMockWorkFeatures({ homeOverview: true });
    setMockHomeOverview({
      priority: [
        item({
          kind: "VISIT",
          id: 3,
          parentId: 802,
          date: today(),
          at: `${today()}T14:00:00+09:00`,
          title: "시험 매물 101동",
          subtitle: "시험 고객",
          status: "SCHEDULED",
          reason: "VISIT_TODAY",
          assigneeName: "이중개",
        }),
        item({ kind: "SOMETHING_NEW", id: 4, title: "모르는 종류" }),
      ],
      waiting: {
        items: [
          item({ kind: "VISIT_REQUEST", id: 5, parentId: 803, reason: "APPROVER_ANSWER" }),
          item({ kind: "COORDINATION", id: 804, reason: "CUSTOMER_TIME" }),
        ],
        hasMore: false,
      },
      recent: {
        items: [
          item({ kind: "CUSTOMER", id: 11 }),
          item({ kind: "PROPERTY", id: 12 }),
          item({ kind: "CONTRACT", id: 13 }),
          item({ kind: "COORDINATION", id: 805, parentId: null, title: "시험 고객" }),
        ],
        hasMore: false,
      },
    });
    renderOffice(<HomeScreen />, { role: "OWNER" });
    const first = await region("먼저 할 일");
    const visit = within(first).getByRole("link", { name: /시험 매물 101동/ });
    expect(visit.getAttribute("href")).toBe("/coordinations/802");
    expect(visit.textContent).toContain("오늘 방문");
    expect(visit.textContent).toContain("14:00 · 시험 고객 · 담당 이중개");
    expect(within(first).getByText("모르는 종류").closest("a,button")).toBeNull();

    const hrefs = (name: string) =>
      within(screen.getByRole("region", { name }))
        .getAllByRole("link")
        .map((link) => link.getAttribute("href"));
    expect(hrefs("답변을 기다리는 방문")).toEqual([
      "/coordinations/803/requests",
      "/coordinations/804",
    ]);
    expect(hrefs("최근 연 항목")).toEqual([
      "/customers/11",
      "/properties/12",
      "/contracts/13",
      "/coordinations/805",
    ]);
  });

  it("더 있는 목록은 건수 없이 '더 있음'과 전체를 볼 수 있는 길을 보인다", async () => {
    setMockWorkFeatures({ homeOverview: true });
    const tasks = (reason: string) =>
      Array.from({ length: 10 }, (_, index) => item({ kind: "TASK", id: 100 + index, reason }));
    setMockHomeOverview({
      priority: tasks("OVERDUE"),
      priorityHasMore: true,
      overdue: { items: tasks("OVERDUE"), hasMore: true },
      waiting: { items: [], hasMore: false },
    });
    renderOffice(<HomeScreen />, { role: "OWNER" });
    for (const name of ["먼저 할 일", "기한이 지난 업무"]) {
      const card = await region(name);
      expect(within(card).getByText("더 있음")).not.toBeNull();
      expect(
        within(card)
          .getByRole("link", { name: /업무 목록에서 나머지/ })
          .getAttribute("href"),
      ).toBe("/tasks");
      expect(card.textContent).not.toMatch(/전체|모두|\d+건/);
    }
    const waiting = await region("답변을 기다리는 방문");
    expect(within(waiting).queryByText("더 있음")).toBeNull();
    expect(within(waiting).getByText("답변을 기다리는 방문이 없습니다.")).not.toBeNull();
  });

  it("먼저 할 일이 더 있는지 알려 주지 않는 서버에서 꽉 차면 더 있을 수 있다고 알린다", async () => {
    setMockWorkFeatures({ homeOverview: true });
    setMockHomeOverview({
      priority: Array.from({ length: 10 }, (_, index) => item({ kind: "TASK", id: 100 + index })),
      priorityHasMore: undefined,
    });
    renderOffice(<HomeScreen />, { role: "OWNER" });
    const card = await region("먼저 할 일");
    expect(within(card).getByText(/더 있을 수 있습니다/)).not.toBeNull();
    expect(within(card).queryByText("더 있음")).toBeNull();
  });

  it("내 담당만 보기를 켜면 서버에 내 담당만 묻고 다른 담당의 업무가 빠진다", async () => {
    setMockWorkFeatures({ homeOverview: true });
    setMockWorkState({
      todayVisits: [],
      tasks: [
        buildMockTask({ taskId: 1, title: "내 업무", dueDate: daysAgo(2) }),
        buildMockTask({
          taskId: 2,
          title: "동료 업무",
          dueDate: daysAgo(1),
          assigneeMembershipId: 1,
          assigneeName: "김대표",
        }),
      ],
    });
    const user = userEvent.setup();
    renderOffice(<HomeScreen />, { role: "AGENT" });
    const overdue = await region("기한이 지난 업무");
    expect(within(overdue).getAllByRole("button")).toHaveLength(2);
    await user.click(screen.getByRole("switch", { name: "내 담당만 보기" }));
    await waitFor(() => expect(count("GET /api/home/overview?mine=true")).toBe(1));
    const mine = await region("기한이 지난 업무");
    expect(within(mine).getByRole("button", { name: /내 업무/ })).not.toBeNull();
    expect(within(mine).queryByText("동료 업무")).toBeNull();
    expect(screen.getByText("내 담당 중 오늘 방문과 업무가 없습니다.")).not.toBeNull();
    expect(screen.getByText(/내 담당이 아닌 일정도 함께 보입니다/)).not.toBeNull();
  });

  it("중개보조원에게는 전환 없이 본인 담당만 보이고, 열 수 없는 화면의 항목을 빼며 계약 현황도 없다", async () => {
    setMockWorkFeatures({ homeOverview: true });
    setMockWorkState({ callerRole: "DEPUTY" });
    setMockHomeOverview({
      recent: {
        items: [
          item({ kind: "CONTRACT", id: 13, title: "계약 항목" }),
          item({ kind: "COORDINATION", id: 805, title: "방문 항목" }),
        ],
        hasMore: false,
      },
    });
    renderOffice(<HomeScreen />, { role: "DEPUTY" });
    const recent = await region("최근 연 항목");
    expect(within(recent).getByRole("link", { name: /방문 항목/ })).not.toBeNull();
    expect(screen.queryByText("계약 항목")).toBeNull();
    expect(screen.queryByRole("switch", { name: "내 담당만 보기" })).toBeNull();
    expect(count("GET /api/home/overview")).toBe(1);
    await userEvent.setup().click(screen.getByRole("button", { name: /현황 보기/ }));
    expect(await screen.findByRole("region", { name: "방문 조율 현황" })).not.toBeNull();
    expect(screen.queryByText(/계약 만기/)).toBeNull();
    expect(screen.queryByText(/후속업무/)).toBeNull();
  });

  it("계약에서 생긴 업무는 그 계약으로 보내고, 원본을 볼 수 없거나 방문에서 생긴 업무는 창으로 연다", async () => {
    setMockWorkFeatures({ homeOverview: true });
    setMockHomeOverview({
      today: {
        items: [
          item({
            kind: "TASK",
            id: 1,
            title: "잔금",
            sourceType: "CONTRACT_BALANCE",
            sourceId: 61,
          }),
          item({
            kind: "TASK",
            id: 2,
            title: "만기",
            sourceType: "CONTRACT_MATURITY",
            sourceId: null,
          }),
          item({ kind: "TASK", id: 3, title: "안내", sourceType: "VISIT", sourceId: 5001 }),
          item({ kind: "TASK", id: 4, title: "이전 응답" }),
        ],
        hasMore: false,
      },
    });
    renderOffice(<HomeScreen />, { role: "OWNER" });
    const card = await region("오늘 일정과 업무");
    expect(
      within(card)
        .getAllByRole("link")
        .map((link) => link.getAttribute("href")),
    ).toEqual(["/contracts/61"]);
    expect(within(card).getAllByRole("button")).toHaveLength(3);
  });

  it.each<[string, boolean, string, string]>([
    ["한 건 조회가 있는 서버에서는 그 업무만 받아", true, "GET /api/tasks/6001", "GET /api/tasks"],
    ["한 건 조회가 없는 서버에서는 목록에서 찾아", false, "GET /api/tasks", "GET /api/tasks/6001"],
  ])("%s 창을 연다", async (_name, taskDetail, used, unused) => {
    setMockWorkFeatures({ homeOverview: true, taskDetail });
    renderOffice(<HomeScreen />, { role: "OWNER" });
    const card = await region("오늘 일정과 업무");
    await userEvent
      .setup()
      .click(within(card).getByRole("button", { name: /방문 안내 문자 확인/ }));
    expect(await screen.findByRole("dialog")).not.toBeNull();
    expect(count(used)).toBe(1);
    expect(count(unused)).toBe(0);
  });

  it("한 건 조회에서 볼 수 없는 업무이면 창 대신 이유를 알린다", async () => {
    setMockWorkFeatures({ homeOverview: true, taskDetail: true });
    setMockHomeOverview({
      today: { items: [item({ kind: "TASK", id: 999, title: "사라진 업무" })], hasMore: false },
    });
    renderOffice(<HomeScreen />, { role: "OWNER" });
    const card = await region("오늘 일정과 업무");
    await userEvent.setup().click(within(card).getByRole("button", { name: /사라진 업무/ }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "업무 정보를 불러오지 못했습니다",
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("업무를 누르면 저장된 값을 채운 창이 열린다", async () => {
    setMockWorkFeatures({ homeOverview: true });
    renderOffice(<HomeScreen />, { role: "OWNER" });
    const card = await region("오늘 일정과 업무");
    await userEvent
      .setup()
      .click(within(card).getByRole("button", { name: /방문 안내 문자 확인/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByDisplayValue("방문 안내 문자 확인")).not.toBeNull();
  });
});

describe("최근 연 항목 기록", () => {
  it("상세를 열면 한 번 남기고 홈을 다시 읽게 한다", async () => {
    setMockWorkFeatures({ homeOverview: true });
    const { queryClient } = renderOffice(<RecordRecentView targetType="CUSTOMER" targetId={7} />, {
      role: "AGENT",
    });
    queryClient.setQueryData(homeKeys.overview(false), {});
    await waitFor(() =>
      expect(queryClient.getQueryState(homeKeys.overview(false))?.isInvalidated).toBe(true),
    );
    expect(getMockRecentViews()).toEqual([{ targetType: "CUSTOMER", targetId: 7 }]);
  });

  it.each<[string, RenderOptions, Record<string, boolean>]>([
    ["기능이 없으면", { role: "OWNER" }, {}],
    ["읽기 전용 사무소이면", { role: "OWNER", isReadOnly: true }, { homeOverview: true }],
    ["중개보조원의 고객이면", { role: "DEPUTY" }, { homeOverview: true }],
  ])("%s 보내지 않는다", async (_name, options, features) => {
    setMockWorkFeatures(features);
    const { queryClient } = renderOffice(
      <RecordRecentView targetType="CUSTOMER" targetId={7} />,
      options,
    );
    await waitFor(() => expect(count("GET /api/work/features")).toBe(1));
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    await delay(50);
    expect(count("POST /api/home/recent")).toBe(0);
  });

  it("중개보조원의 방문은 남기고, 실패해도 화면에 아무것도 보이지 않는다", async () => {
    setMockWorkFeatures({ homeOverview: true });
    server.use(http.post("/api/home/recent", () => mockErrors.forbidden()));
    renderOffice(
      <>
        <p>방문 상세</p>
        <RecordRecentView targetType="VISIT" targetId={801} />
      </>,
      { role: "DEPUTY" },
    );
    await waitFor(() => expect(count("POST /api/home/recent")).toBe(1));
    await delay(50);
    expect(screen.getByText("방문 상세")).not.toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
