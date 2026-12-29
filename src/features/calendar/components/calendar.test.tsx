// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mockErrors } from "@/mocks/error-responses";
import {
  buildMockCalendarItem,
  resetMockCalendar,
  setMockCalendarItems,
} from "@/mocks/handlers/calendar";
import { resetMockWorkFeatures, setMockWorkFeatures } from "@/mocks/handlers/work-features";
import { buildMockTask, resetMockWorkState, setMockWorkState } from "@/mocks/handlers/work";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { expectNoAxeViolations } from "@/shared/testing/route-a11y";
import { CalendarScreen } from "./calendar-screen";
import { WorkCalendarLink } from "./work-calendar-link";

const navigation = vi.hoisted(() => ({ search: "" }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/calendar",
  useSearchParams: () => new URLSearchParams(navigation.search),
}));

let stopServer: () => void;
let requests: URL[] = [];

beforeAll(() => {
  stopServer = startMockServer();
});

beforeEach(() => {
  navigation.search = "date=2026-11-10";
  requests = [];
  server.events.on("request:start", ({ request }) => {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/calendar/")) requests.push(url);
  });
  setMockWorkState({
    tasks: [
      buildMockTask({ taskId: 1, title: "등기 서류 확인", dueDate: "2026-11-10" }),
      buildMockTask({
        taskId: 2,
        title: "끝난 서류 정리",
        dueDate: "2026-11-10",
        status: "DONE",
      }),
    ],
  });
});

afterEach(() => {
  cleanup();
  server.events.removeAllListeners();
  server.resetHandlers();
  resetMockWorkFeatures();
  resetMockCalendar();
  resetMockWorkState();
  window.history.replaceState(null, "", "/");
});

afterAll(() => stopServer());

const lastItems = () => requests.filter((url) => url.pathname.endsWith("/items")).at(-1);

describe("큰 달력", () => {
  it("월 칸에 종류별 건수를 보이고 고른 날의 일정을 원래 화면으로 잇는다", async () => {
    const user = userEvent.setup();
    const { container } = renderOffice(<CalendarScreen />, { role: "OWNER" });
    const cell = await screen.findByRole("button", { name: "11월 10일 화요일 방문 1건 업무 1건" });
    expect(cell.tabIndex).toBe(0);
    const visit = await screen.findByRole("link", { name: /방문.*정릉 푸른아파트/ });
    expect(visit.getAttribute("href")).toBe("/coordinations/801");
    expect(screen.getByRole("button", { name: /등기 서류 확인/ })).toBeTruthy();
    expect(screen.queryByText("끝난 서류 정리")).toBeNull();
    await expectNoAxeViolations(container);

    await user.click(screen.getByRole("button", { name: "11월 20일 금요일 계약 1건 정산 1건" }));
    const balance = await screen.findByRole("link", { name: /잔금 예정/ });
    expect(balance.getAttribute("href")).toBe("/contracts/601");
    expect(screen.getByRole("link", { name: /중개보수 수납.*수납 완료 전/ })).toBeTruthy();
    expect(window.location.search).toContain("date=2026-11-20");
  });

  it("종류와 끝난 일정 조건을 서버에 그대로 보낸다", async () => {
    const user = userEvent.setup();
    renderOffice(<CalendarScreen />, { role: "OWNER" });
    await screen.findByRole("button", { name: /등기 서류 확인/ });
    const types = screen.getByRole("group", { name: "일정 종류" });
    await user.click(within(types).getByRole("button", { name: "업무" }));
    await user.click(screen.getByRole("checkbox", { name: "끝난 일정 포함" }));
    expect(await screen.findByRole("button", { name: /끝난 서류 정리/ })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /정릉 푸른아파트/ })).toBeNull();
    expect(lastItems()?.searchParams.get("types")).toBe("TASK");
    expect(lastItems()?.searchParams.get("includeDone")).toBe("true");
  });

  it("끝난 방문과 납부도 기본으로 빼고, 중개보수는 계약 정산 상태가 아니라 수납 여부로 보인다", async () => {
    setMockWorkState({ tasks: [], todayVisits: [] });
    setMockCalendarItems([
      buildMockCalendarItem({ kind: "VISIT", id: 1, status: "COMPLETED", done: true }),
      buildMockCalendarItem({ kind: "BALANCE_DUE", id: 2, done: true }),
      buildMockCalendarItem({ kind: "FEE_DUE", id: 3, status: "SCHEDULED", done: true }),
      buildMockCalendarItem({ kind: "FEE_DUE", id: 4, status: "COMPLETE", title: "길음 상가" }),
    ]);
    const user = userEvent.setup();
    renderOffice(<CalendarScreen />, { role: "OWNER" });
    expect((await screen.findByRole("link", { name: /길음 상가/ })).textContent).toContain(
      "수납 완료 전",
    );
    expect(screen.queryByRole("link", { name: /정릉 푸른아파트/ })).toBeNull();
    await user.click(screen.getByRole("checkbox", { name: "끝난 일정 포함" }));
    expect(await screen.findByRole("link", { name: /방문 완료/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /잔금 예정.*입금 완료/ })).toBeTruthy();
    expect(screen.getAllByRole("link", { name: /중개보수 수납/ })).toHaveLength(2);
  });

  it("담당자로 거른다", async () => {
    const user = userEvent.setup();
    renderOffice(<CalendarScreen />, { role: "AGENT" });
    const select = await screen.findByLabelText<HTMLSelectElement>("담당자");
    await waitFor(() => expect(select.options.length).toBeGreaterThan(1));
    const member = select.options[1]?.value ?? "";
    await user.selectOptions(select, member);
    await waitFor(() => expect(lastItems()?.searchParams.get("memberId")).toBe(member));
  });

  it("일·주·월을 바꾸고 앞뒤로 옮기면 그 기간만 묻는다", async () => {
    const user = userEvent.setup();
    renderOffice(<CalendarScreen />, { role: "OWNER" });
    await user.click(screen.getByRole("button", { name: "주" }));
    expect(screen.getByRole("heading", { name: "2026년 11월 8일 ~ 11월 14일" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "다음 주" }));
    await waitFor(() => expect(lastItems()?.searchParams.get("from")).toBe("2026-11-15"));
    expect(lastItems()?.searchParams.get("to")).toBe("2026-11-21");
    await user.click(screen.getByRole("button", { name: "일" }));
    await user.click(screen.getByRole("button", { name: "이전 날" }));
    await waitFor(() => expect(lastItems()?.searchParams.get("to")).toBe("2026-11-16"));
    expect(await screen.findByText("11월 16일 월요일에는 일정이 없습니다")).toBeTruthy();
  });

  it("방향키로 다음 달까지 넘어가도 포커스가 고른 날에 남는다", async () => {
    navigation.search = "date=2026-11-30";
    const user = userEvent.setup();
    renderOffice(<CalendarScreen />, { role: "OWNER" });
    const cell = await screen.findByRole("button", { name: /^11월 30일/ });
    cell.focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("heading", { name: "2026년 12월" })).toBeTruthy();
    expect(document.activeElement?.getAttribute("data-date")).toBe("2026-12-01");
  });

  it("업무를 누르면 업무 창이 열리고, 완료하면 달력에서 빠진다", async () => {
    const user = userEvent.setup();
    renderOffice(<CalendarScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: /등기 서류 확인/ }));
    const dialog = await screen.findByRole("dialog", { name: "업무 수정" });
    await user.click(within(dialog).getByRole("button", { name: "완료 처리" }));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /등기 서류 확인/ })).toBeNull(),
    );
  });

  it("그 사이 사라진 업무는 이유를 알리고 업무 목록으로 잇는다", async () => {
    setMockWorkState({ tasks: [] });
    setMockCalendarItems([
      buildMockCalendarItem({ kind: "TASK", id: 77, parentId: null, title: "사라진 업무" }),
    ]);
    const user = userEvent.setup();
    renderOffice(<CalendarScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: /사라진 업무/ }));
    expect(await screen.findByText(/이 업무가 삭제되었거나/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "업무 목록 보기" }).getAttribute("href")).toBe(
      "/tasks",
    );
  });

  it("중개보조원에게는 담당자와 계약·정산 조건을 보이지 않는다", async () => {
    navigation.search = "date=2026-11-10&member=9&types=CONTRACT";
    renderOffice(<CalendarScreen />, { role: "DEPUTY" });
    await waitFor(() => expect(lastItems()).toBeTruthy());
    expect(screen.queryByLabelText("담당자")).toBeNull();
    expect(screen.queryByRole("button", { name: "계약" })).toBeNull();
    expect(lastItems()?.searchParams.has("memberId")).toBe(false);
    expect(lastItems()?.searchParams.has("types")).toBe(false);
  });

  it("50건이 넘으면 이어서 불러온다", async () => {
    setMockWorkState({ tasks: [], todayVisits: [] });
    setMockCalendarItems(
      Array.from({ length: 51 }, (_, index) =>
        buildMockCalendarItem({ kind: "LEASE_END", id: index + 1, title: `계약 ${index + 1}호` }),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<CalendarScreen />, { role: "OWNER" });
    await screen.findByText("계약 50호");
    expect(screen.queryByText("계약 51호")).toBeNull();
    await user.click(screen.getByRole("button", { name: "더 보기" }));
    expect(await screen.findByText("계약 51호")).toBeTruthy();
  });

  it("건수 조회만 실패하면 일정 없음이라고 하지 않고 목록은 그대로 보인다", async () => {
    server.use(http.get("/api/calendar/days", () => mockErrors.forbidden()));
    renderOffice(<CalendarScreen />, { role: "OWNER" });
    expect(await screen.findByRole("button", { name: "건수 다시 불러오기" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "11월 10일 화요일" })).toBeTruthy();
    expect(await screen.findByRole("button", { name: /등기 서류 확인/ })).toBeTruthy();
  });
});

describe("홈의 큰 달력 링크", () => {
  it("기능이 있는 서버에서만 보인다", async () => {
    setMockWorkFeatures({ calendarRange: true });
    renderOffice(<WorkCalendarLink />, { role: "DEPUTY" });
    expect((await screen.findByRole("link", { name: /큰 달력 보기/ })).getAttribute("href")).toBe(
      "/calendar",
    );
  });
});
