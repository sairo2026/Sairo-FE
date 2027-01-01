// @vitest-environment jsdom
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildMockTask, resetMockWorkState, setMockWorkState } from "@/mocks/handlers/work";
import { server, startMockServer } from "@/mocks/server";
import {
  confirmSessionPrincipalInTab,
  forgetConfirmedSessionPrincipalInTab,
  resetConfirmedSessionPrincipalsForTest,
} from "@/shared/session/session-principal";
import {
  testUrlSearchText,
  trackHistoryReplace,
  visitTestUrl,
} from "@/shared/testing/navigation-search";
import { renderOffice } from "@/shared/testing/office-render";
import { TaskListRoute } from "./task-list-route";

vi.mock("next/navigation", async () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/tasks",
  useSearchParams: (await import("@/shared/testing/navigation-search")).useTestSearchParams,
}));

let queries: URLSearchParams[] = [];
let stopServer: () => void;
let stopTracking: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

beforeEach(() => {
  queries = [];
  visitTestUrl("/tasks");
  confirmSessionPrincipalInTab("member", { userId: 7, officeId: 12 });
  stopTracking = trackHistoryReplace();
  confirmSessionPrincipalInTab("member", { userId: 7, officeId: 12 });
  server.use(
    http.get("/api/tasks", ({ request }) => {
      queries.push(new URL(request.url).searchParams);
      return undefined;
    }),
  );
  setMockWorkState({
    tasks: Array.from({ length: 30 }, (_, index) =>
      buildMockTask({ taskId: index + 1, title: `열쇠 확인 ${index + 1}` }),
    ),
  });
});

afterEach(() => {
  cleanup();
  stopTracking();
  server.resetHandlers();
  resetMockWorkState();
  resetConfirmedSessionPrincipalsForTest();
});

afterAll(() => stopServer());

describe("업무 목록 뒤로 가기", () => {
  it("구분·검색어·쪽을 되살리되 검색어는 주소에 남기지 않고, 계정이 바뀌면 지운다", async () => {
    const user = userEvent.setup();
    renderOffice(<TaskListRoute />, { role: "AGENT" });
    await screen.findByText("열쇠 확인 1");
    await user.click(screen.getByRole("button", { name: "개인 업무" }));
    await user.type(screen.getByLabelText("업무 검색"), "열쇠");
    await waitFor(() => expect(queries.at(-1)?.get("q")).toBe("열쇠"));
    await user.click(await screen.findByRole("button", { name: "2쪽" }));
    await waitFor(() => expect(queries.at(-1)?.get("page")).toBe("1"));
    const address = new URLSearchParams(window.location.search);
    expect(address.get("view")).toBe("PERSONAL");
    expect(address.get("page")).toBe("2");
    expect(testUrlSearchText()).not.toContain("열쇠");

    cleanup();
    queries = [];
    renderOffice(<TaskListRoute />, { role: "AGENT" });
    await waitFor(() => expect(queries[0]?.get("q")).toBe("열쇠"));
    expect(queries[0]?.get("view")).toBe("PERSONAL");
    expect(queries[0]?.get("page")).toBe("1");

    act(() => forgetConfirmedSessionPrincipalInTab("member"));
    expect(screen.getByLabelText("업무 검색")).toHaveProperty("value", "");
    await waitFor(() => expect(queries.at(-1)?.has("q")).toBe(false));
  });

  it("계정 확인 전 검색은 새로 열 때 되살리지 않는다", async () => {
    resetConfirmedSessionPrincipalsForTest();
    const user = userEvent.setup();
    renderOffice(<TaskListRoute />, { role: "AGENT" });
    await screen.findByText("열쇠 확인 1");
    await user.type(screen.getByLabelText("업무 검색"), "열쇠");
    await waitFor(() => expect(queries.at(-1)?.get("q")).toBe("열쇠"));
    cleanup();
    queries = [];
    confirmSessionPrincipalInTab("member", { userId: 7, officeId: 12 });
    renderOffice(<TaskListRoute />, { role: "AGENT" });
    await waitFor(() => expect(queries[0]?.has("q")).toBe(false));
    expect(screen.getByLabelText("업무 검색")).toHaveProperty("value", "");
  });

  it("검색어를 한 글자로 줄이면 이전 검색 조건이 풀리고, 다시 열어도 좁히지 않는다", async () => {
    setMockWorkState({
      tasks: [
        buildMockTask({ taskId: 1, title: "열쇠 확인" }),
        buildMockTask({ taskId: 2, title: "방문 준비" }),
      ],
    });
    const user = userEvent.setup();
    renderOffice(<TaskListRoute />, { role: "AGENT" });
    await screen.findByText("방문 준비");
    const search = screen.getByLabelText("업무 검색");
    await user.type(search, "열쇠");
    await waitFor(() => expect(screen.queryByText("방문 준비")).toBeNull());
    expect(await screen.findByText("열쇠 확인")).not.toBeNull();
    expect(decodeURIComponent(window.location.href)).not.toContain("열쇠");

    await user.type(search, "{Backspace}");
    expect(await screen.findByText("방문 준비")).not.toBeNull();
    expect(search).toHaveProperty("value", "열");
    expect(decodeURIComponent(window.location.href)).not.toContain("열");

    cleanup();
    queries = [];
    renderOffice(<TaskListRoute />, { role: "AGENT" });
    expect(await screen.findByText("방문 준비")).not.toBeNull();
    expect(queries[0]?.has("q")).toBe(false);
  });

  it("업무 현황에서 넘어온 담당자 조건으로 연다", async () => {
    visitTestUrl("/tasks?assignee=2");
    renderOffice(<TaskListRoute />, { role: "OWNER" });
    await waitFor(() => expect(queries[0]?.get("assigneeMembershipId")).toBe("2"));
  });
});
