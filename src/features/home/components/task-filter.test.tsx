// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";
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
import { renderOffice } from "@/shared/testing/office-render";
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
const record = ({ request }: { request: Request }) => {
  const { pathname } = new URL(request.url);
  paths.push(`${request.method} ${pathname}`);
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

const open = (number: number) => ({ name: `업무 연락하기 ${number} 열기` });

describe("업무 목록 상세 조건", () => {
  it.each<[string, Record<string, boolean> | null]>([
    ["기능 이름이 없는 서버", {}],
    ["기능이 꺼진 서버", { listFilters: false }],
    ["기능 묶음이 없는 이전 서버", null],
  ])("%s에서는 기존 목록만 보이고 주소에 쪽만 남긴다", async (_name, features) => {
    setMockWorkFeatures(features);
    const user = userEvent.setup();
    const { queryClient } = renderOffice(<TaskListRoute />, { role: "OWNER" });
    expect(await screen.findByText("총 30건")).not.toBeNull();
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

  it("예정일 범위가 거꾸로면 알리고 보내지 않는다", async () => {
    visitTestUrl("/tasks?dueFrom=2026-12-20&dueTo=2026-12-10");
    const user = userEvent.setup();
    renderOffice(<TaskListRoute />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "상세 조건 1개 적용 중" }));
    await waitFor(() => expect(slices).toHaveLength(1));
    expect(await screen.findByText(/조건에 맞는 업무가 없습니다/)).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "조건 적용" }));
    expect((await screen.findByRole("alert")).textContent).toContain("끝 날짜");
    expect(slices).toHaveLength(1);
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
