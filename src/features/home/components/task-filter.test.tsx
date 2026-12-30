// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mockErrors } from "@/mocks/error-responses";
import { buildMockTask, resetMockWorkState, setMockWorkState } from "@/mocks/handlers/work";
import { resetMockWorkFeatures, setMockWorkFeatures } from "@/mocks/handlers/work-features";
import { server, startMockServer } from "@/mocks/server";
import {
  confirmSessionPrincipalInTab,
  resetConfirmedSessionPrincipalsForTest,
} from "@/shared/session/session-principal";
import {
  testUrlSearchText,
  trackHistoryReplace,
  visitTestUrl,
} from "@/shared/testing/navigation-search";
import { OfficeAccessSwitch, renderOffice } from "@/shared/testing/office-render";
import type { TaskSliceParams } from "../api/home.api";
import { TaskListRoute } from "./task-list-route";

vi.mock("next/navigation", async () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/tasks",
  useSearchParams: (await import("@/shared/testing/navigation-search")).useTestSearchParams,
}));

let stopServer: () => void;
let stopTracking: () => void;
let paths: string[] = [];
let slices: TaskSliceParams[] = [];
/** 기존 목록 조회(GET /api/tasks)의 조건 */
let lists: Record<string, string>[] = [];
const record = ({ request }: { request: Request }) => {
  const { pathname, searchParams } = new URL(request.url);
  paths.push(`${request.method} ${pathname}`);
  if (request.method === "GET" && pathname === "/api/tasks") {
    lists.push(Object.fromEntries(searchParams));
  }
  if (pathname === "/api/tasks/slice") {
    void request
      .clone()
      .json()
      .then((body) => slices.push(body as TaskSliceParams));
  }
};

beforeAll(() => {
  stopServer = startMockServer();
  server.events.on("request:start", record);
});
beforeEach(() => {
  paths = [];
  slices = [];
  lists = [];
  visitTestUrl("/tasks");
  stopTracking = trackHistoryReplace();
  confirmSessionPrincipalInTab("member", { userId: 7, officeId: 12 });
  setMockWorkFeatures({ listFilters: true });
  setMockWorkState({
    tasks: Array.from({ length: 30 }, (_, index) =>
      buildMockTask({
        taskId: index + 1,
        title: `연락하기 ${index + 1}`,
        dueDate: `2026-12-${String(index + 1).padStart(2, "0")}`,
      }),
    ),
  });
});
afterEach(() => {
  cleanup();
  stopTracking();
  server.resetHandlers();
  resetMockWorkFeatures();
  resetMockWorkState();
  resetConfirmedSessionPrincipalsForTest();
});
afterAll(() => {
  server.events.removeListener("request:start", record);
  stopServer();
});

const notice = () => screen.findByText(/^쓸 수 없는 조건은 빼고 찾았습니다/);
const address = () => new URLSearchParams(window.location.search);

const open = (number: number) => ({ name: `업무 연락하기 ${number} 열기` });

describe("업무 목록 상세 조건", () => {
  it.each<[string, Record<string, boolean> | null]>([
    ["기능 이름이 없는 서버", {}],
    ["기능이 꺼진 서버", { listFilters: false }],
    ["기능 묶음이 없는 이전 서버", null],
  ])("%s에서는 기존 목록만 보이고 주소에 쪽만 남긴다", async (_name, features) => {
    setMockWorkFeatures(features);
    visitTestUrl("/tasks?source=MANUAL&dueTo=2026-12-10&sort=dueDate%2Cdesc");
    const user = userEvent.setup();
    const { queryClient } = renderOffice(<TaskListRoute />, { role: "OWNER" });
    expect(await screen.findByText("총 30건")).not.toBeNull();
    expect((await notice()).textContent).toContain("상세 조건 전체");
    expect(window.location.search).toBe("");
    await user.click(screen.getByRole("button", { name: "2쪽" }));
    expect(await screen.findByRole("button", open(30))).not.toBeNull();
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(screen.queryByRole("button", { name: /상세 조건/ })).toBeNull();
    expect(paths).not.toContain("POST /api/tasks/slice");
    expect(window.location.search).toBe("?page=2");
  });

  it("제목과 순서로 거르고 전체 건수 없이 쪽을 옮기며, 뒤로 가면 그대로 되살린다", async () => {
    const user = userEvent.setup();
    renderOffice(<TaskListRoute />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "상세 조건 열기" }));
    const panel = await screen.findByRole("form", { name: "상세 조건" });
    await user.selectOptions(within(panel).getByLabelText("순서"), "dueDate,desc");
    await user.click(within(panel).getByRole("button", { name: "조건 적용" }));
    await user.type(screen.getByLabelText("업무 검색"), "연락");
    await waitFor(() =>
      expect(slices.at(-1)).toEqual({
        criteria: { status: "TODO", q: "연락" },
        sort: "dueDate,desc",
        cursor: null,
        size: 25,
      }),
    );
    expect(await screen.findByRole("button", open(30))).not.toBeNull();
    expect(screen.queryByText(/^총 /)).toBeNull();
    await user.click(screen.getByRole("button", { name: "다음" }));
    expect(await screen.findByRole("button", open(1))).not.toBeNull();
    expect(screen.getByRole("button", { name: "다음" })).toHaveProperty("disabled", true);
    expect(testUrlSearchText()).not.toContain("연락");

    cleanup();
    paths = [];
    slices = [];
    renderOffice(<TaskListRoute />, { role: "OWNER" });
    expect(await screen.findByRole("button", open(1))).not.toBeNull();
    expect(slices[0]).toMatchObject({ criteria: { q: "연락" }, sort: "dueDate,desc" });
    expect(slices[0]?.cursor).not.toBeNull();
    expect(screen.getByLabelText("업무 검색")).toHaveProperty("value", "연락");
    expect(paths).not.toContain("GET /api/tasks");
    // 상태를 바꾸면 처음 쪽으로 돌아간다.
    await user.click(screen.getByRole("button", { name: "전체" }));
    expect(await screen.findByRole("button", open(30))).not.toBeNull();
    expect(slices.at(-1)?.cursor).toBeNull();
  });

  it("업무 구분과 참여자는 상세 조건과 함께 거른다", async () => {
    setMockWorkState({ taskShares: { 1: [1, 2], 2: [1, 3] } });
    visitTestUrl("/tasks?view=SHARED&participant=2&sort=dueDate%2Cdesc");
    renderOffice(<TaskListRoute />, { role: "OWNER" });
    expect(await screen.findByRole("button", open(1))).not.toBeNull();
    expect(screen.queryByRole("button", open(2))).toBeNull();
    expect(screen.queryByRole("button", open(30))).toBeNull();
    expect(slices[0]?.criteria).toEqual({
      status: "TODO",
      view: "SHARED",
      participantMembershipId: 2,
    });
  });

  it("이어 보던 위치를 서버가 거절하면 알리고 첫 쪽부터 다시 읽는다", async () => {
    visitTestUrl("/tasks?sort=dueDate%2Cdesc");
    const user = userEvent.setup();
    renderOffice(<TaskListRoute />, { role: "OWNER" });
    await screen.findByRole("button", open(30));
    server.use(
      http.post(
        "/api/tasks/slice",
        () => mockErrors.validation([{ field: "cursor", message: "이동 위치를 확인해 주세요." }]),
        { once: true },
      ),
    );
    await user.click(screen.getByRole("button", { name: "다음" }));
    expect(await screen.findByText("목록이 바뀌어 처음 쪽으로 돌아갑니다.")).not.toBeNull();
    expect(await screen.findByRole("button", open(30))).not.toBeNull();
    await waitFor(() => expect(slices).toHaveLength(3));
    expect(slices.at(-1)?.cursor).toBeNull();
  });

  it("주소의 예정일 범위가 거꾸로면 한 번도 보내지 않고, 뺀 조건을 알린 뒤 기본 목록을 보인다", async () => {
    visitTestUrl("/tasks?dueFrom=2026-12-20&dueTo=2026-12-10");
    const user = userEvent.setup();
    const { queryClient } = renderOffice(<TaskListRoute />, { role: "OWNER" });
    expect((await notice()).textContent).toContain("예정일 범위(끝 날짜가 시작 날짜보다 빠름)");
    expect(await screen.findByText("총 30건")).not.toBeNull();
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(slices).toHaveLength(0);
    expect(lists).toEqual([{ status: "TODO", page: "0", size: "25" }]);
    expect(window.location.search).toBe("");
    await user.click(screen.getByRole("button", { name: "닫기" }));
    expect(screen.queryByText(/^쓸 수 없는 조건은/)).toBeNull();
  });

  it("상세 조건에 예정일 범위를 거꾸로 넣으면 알리고 한 번도 보내지 않는다", async () => {
    const user = userEvent.setup();
    renderOffice(<TaskListRoute />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "상세 조건 열기" }));
    fireEvent.change(await screen.findByLabelText("예정일 시작"), {
      target: { value: "2026-12-20" },
    });
    fireEvent.change(screen.getByLabelText("예정일 끝"), { target: { value: "2026-12-10" } });
    await user.click(screen.getByRole("button", { name: "조건 적용" }));
    expect((await screen.findByRole("alert")).textContent).toContain("끝 날짜");
    await delay(50);
    expect(slices).toHaveLength(0);
    expect(screen.getByLabelText("예정일 시작")).toHaveProperty("value", "2026-12-20");
    expect(screen.getByLabelText("예정일 끝")).toHaveProperty("value", "2026-12-10");
  });

  it.each([
    ["2026-02-31", "예정일 시작(없는 날짜)"],
    ["2026-13-01", "예정일 시작(없는 날짜)"],
    ["2027-02-29", "예정일 시작(없는 날짜)"],
  ])("주소의 없는 날짜 %s는 빼고 맞는 조건만 보낸다", async (date, label) => {
    visitTestUrl(`/tasks?dueFrom=${date}&dueTo=2026-12-10`);
    renderOffice(<TaskListRoute />, { role: "OWNER" });
    expect((await notice()).textContent).toContain(label);
    expect(await screen.findByRole("button", open(10))).not.toBeNull();
    expect(slices.map((item) => item.criteria)).toEqual([{ status: "TODO", dueTo: "2026-12-10" }]);
    expect(lists).toHaveLength(0);
    expect(Object.fromEntries(address())).toEqual({ dueTo: "2026-12-10" });
  });

  it("2월 29일이 있는 해의 날짜는 그대로 보낸다", async () => {
    visitTestUrl("/tasks?dueFrom=2028-02-29");
    renderOffice(<TaskListRoute />, { role: "OWNER" });
    await waitFor(() => expect(slices[0]?.criteria.dueFrom).toBe("2028-02-29"));
    expect(screen.queryByText(/^쓸 수 없는 조건은/)).toBeNull();
  });

  it("중개보조원의 주소에 남은 계약 구분과 담당자는 보내지 않고 주소에서도 지운다", async () => {
    setMockWorkState({ callerRole: "DEPUTY" });
    visitTestUrl("/tasks?source=CONTRACT_MATURITY&dueTo=2026-12-31&assignee=2");
    renderOffice(<TaskListRoute />, { role: "DEPUTY" });
    const text = (await notice()).textContent;
    expect(text).toContain("계약 업무");
    expect(text).toContain("담당자");
    await waitFor(() => expect(slices).toHaveLength(1));
    expect(slices[0]?.criteria).toEqual({ status: "TODO", dueTo: "2026-12-31" });
    expect(lists).toHaveLength(0);
    expect(Object.fromEntries(address())).toEqual({ dueTo: "2026-12-31" });
  });

  it.each([
    ["중개보조원", "DEPUTY", { status: "TODO", dueTo: "2026-12-31" }, null],
    [
      "중개사",
      "AGENT",
      { status: "TODO", sourceType: "CONTRACT_MATURITY", dueTo: "2026-12-31" },
      "CONTRACT_MATURITY",
    ],
  ] as const)(
    "역할을 모르는 동안에는 목록을 부르지 않고 조건을 주소에 두었다가, %s로 확인되면 맞는 조건만 보낸다",
    async (_name, role, criteria, source) => {
      visitTestUrl("/tasks?source=CONTRACT_MATURITY&dueTo=2026-12-31");
      const user = userEvent.setup();
      renderOffice(
        <OfficeAccessSwitch before={{ role: null, officeId: 12 }} after={{ role, officeId: 12 }}>
          <TaskListRoute />
        </OfficeAccessSwitch>,
      );
      await delay(100);
      expect(slices).toHaveLength(0);
      expect(lists).toHaveLength(0);
      expect(address().get("source")).toBe("CONTRACT_MATURITY");
      expect(screen.queryByText(/^쓸 수 없는 조건은/)).toBeNull();
      await user.click(screen.getByRole("button", { name: "접근 상태 바꾸기" }));
      await waitFor(() => expect(slices).toHaveLength(1));
      expect(slices[0]?.criteria).toEqual(criteria);
      expect(lists).toHaveLength(0);
      expect(address().get("source")).toBe(source);
    },
  );

  it("화면을 띄운 채 중개보조원으로 바뀌면 계약 구분을 빼고 다시 찾는다", async () => {
    visitTestUrl("/tasks?source=CONTRACT_MATURITY&dueTo=2026-12-31");
    const user = userEvent.setup();
    renderOffice(
      <OfficeAccessSwitch
        before={{ role: "AGENT", officeId: 12 }}
        after={{ role: "DEPUTY", officeId: 12 }}
      >
        <TaskListRoute />
      </OfficeAccessSwitch>,
    );
    await waitFor(() => expect(slices).toHaveLength(1));
    await user.click(screen.getByRole("button", { name: "접근 상태 바꾸기" }));
    expect((await notice()).textContent).toContain("계약 업무");
    await waitFor(() => expect(slices).toHaveLength(2));
    expect(slices[1]?.criteria).toEqual({ status: "TODO", dueTo: "2026-12-31" });
    expect(address().has("source")).toBe(false);
  });

  it("계정이나 사무소가 바뀌면 검색어·이어 보던 위치·상세 조건을 남기지 않는다", async () => {
    visitTestUrl("/tasks?sort=dueDate%2Cdesc");
    const user = userEvent.setup();
    const { queryClient } = renderOffice(
      <OfficeAccessSwitch
        before={{ role: "OWNER", officeId: 12 }}
        after={{ role: "OWNER", officeId: 13 }}
      >
        <TaskListRoute />
      </OfficeAccessSwitch>,
    );
    await user.type(await screen.findByLabelText("업무 검색"), "연락");
    await waitFor(() => expect(slices.at(-1)?.criteria.q).toBe("연락"));
    await screen.findByRole("button", open(30));
    await user.click(screen.getByRole("button", { name: "다음" }));
    await screen.findByRole("button", open(1));
    expect(slices.at(-1)?.cursor).not.toBeNull();

    slices = [];
    lists = [];
    queryClient.clear();
    await user.click(screen.getByRole("button", { name: "접근 상태 바꾸기" }));
    expect(await screen.findByText("총 30건")).not.toBeNull();
    expect(screen.getByLabelText("업무 검색")).toHaveProperty("value", "");
    expect(slices).toHaveLength(0);
    expect(lists).toEqual([{ status: "TODO", page: "0", size: "25" }]);
    expect(window.location.search).toBe("");
  });

  it("상세 조건을 쓸 수 있는지 확인하지 못하면 조건 없이 보인다고 알리고 다시 확인한다", async () => {
    let isFailing = true;
    server.use(http.get("/api/work/features", () => (isFailing ? mockErrors.server() : undefined)));
    visitTestUrl("/tasks?dueTo=2026-12-10");
    const user = userEvent.setup();
    renderOffice(<TaskListRoute />, { role: "OWNER" });
    expect(await screen.findByText(/확인하지 못해 상세 조건 없이/)).not.toBeNull();
    expect(await screen.findByText("총 30건")).not.toBeNull();
    expect(slices).toHaveLength(0);
    isFailing = false;
    // 같은 이름의 단추가 다른 안내에도 있을 수 있어 이 안내 안에서 누른다.
    await user.click(
      within(screen.getByText(/확인하지 못해 상세 조건 없이/)).getByRole("button", {
        name: "다시 확인",
      }),
    );
    await waitFor(() => expect(slices[0]?.criteria.dueTo).toBe("2026-12-10"));
  });

  it("중개보조원에게는 계약 구분을 보이지 않고 담당자를 보내지 않는다", async () => {
    setMockWorkState({ callerRole: "DEPUTY" });
    const user = userEvent.setup();
    renderOffice(<TaskListRoute />, { role: "DEPUTY" });
    await user.click(await screen.findByRole("button", { name: "상세 조건 열기" }));
    const source = await screen.findByLabelText("구분");
    expect(within(source).queryByRole("option", { name: "임대 만기" })).toBeNull();
    await user.selectOptions(source, "MANUAL");
    await user.click(screen.getByRole("button", { name: "조건 적용" }));
    await waitFor(() => expect(slices).toHaveLength(1));
    expect(slices[0]?.criteria).toEqual({ status: "TODO", sourceType: "MANUAL" });
  });
});
