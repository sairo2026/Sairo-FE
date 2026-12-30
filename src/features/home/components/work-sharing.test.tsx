// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { getResponse, http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { errorResponse } from "@/mocks/error-responses";
import { launchAvailabilityFixture } from "@/mocks/handlers";
import { resetMockCustomerState } from "@/mocks/handlers/customer";
import { resetMockOfficeState, setMockOfficeState } from "@/mocks/handlers/office";
import {
  buildMockTask,
  getMockWorkState,
  recordMockAssignment,
  resetMockWorkState,
  setMockWorkState,
} from "@/mocks/handlers/work";
import { workSharingHandlers } from "@/mocks/handlers/work-sharing";
import { server, startMockServer } from "@/mocks/server";
import { assignableMembersKey } from "@/shared/session/assignable-members";
import { renderOffice } from "@/shared/testing/office-render";
import { parseTaskListPreset } from "../model/work-scope";
import { SharedCustomersScreen } from "./shared-customers-screen";
import { TaskListScreen } from "./task-list-screen";
import { WorkStatusScreen } from "./work-status-screen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/tasks",
}));

let stopServer: () => void;
let listQueries: URLSearchParams[] = [];

function recordListQueries() {
  listQueries = [];
  server.events.removeAllListeners();
  server.events.on("request:start", ({ request }) => {
    const url = new URL(request.url);
    if (url.pathname === "/api/tasks" && request.method === "GET")
      listQueries.push(url.searchParams);
  });
}

function signInAs(membershipId: number, role: "OWNER" | "AGENT" | "DEPUTY") {
  setMockWorkState({ callerRole: role, callerMembershipId: membershipId });
  setMockOfficeState({
    myMembership: {
      membershipId,
      officeId: 12,
      officeName: "사이로 공인중개사사무소",
      role,
      status: "APPROVED",
      requestSource: "REQUEST",
      createdAt: "2026-11-10T09:00:00+09:00",
      updatedAt: "2026-11-10T09:00:00+09:00",
      version: 1,
    },
  });
}

function shareTask() {
  setMockWorkState({
    tasks: [
      buildMockTask({
        taskId: 1,
        title: "사진 촬영",
        assigneeMembershipId: 1,
        assigneeName: "김대표",
      }),
    ],
    taskShares: { 1: [1, 2] },
  });
}

beforeAll(() => {
  stopServer = startMockServer();
});

beforeEach(() => {
  recordListQueries();
  server.use(
    http.get("/api/public/launch-availability", () =>
      HttpResponse.json({ ...launchAvailabilityFixture, workSharingAvailable: true }),
    ),
  );
});

afterEach(() => {
  cleanup();
  server.events.removeAllListeners();
  server.resetHandlers();
  resetMockWorkState();
  resetMockOfficeState();
  resetMockCustomerState();
});

afterAll(() => stopServer());

describe("업무 구분과 검색", () => {
  beforeEach(() => {
    signInAs(2, "AGENT");
    setMockWorkState({
      tasks: [
        buildMockTask({ taskId: 1, title: "내 업무 하나" }),
        buildMockTask({ taskId: 2, title: "받은 업무 하나" }),
        buildMockTask({ taskId: 3, title: "함께 할 업무", memo: "열쇠 챙기기" }),
      ],
      taskShares: { 3: [1, 2] },
    });
    recordMockAssignment(2, { action: "ASSIGN", actorId: 1, fromId: 1, toId: 2 });
  });

  it("개인·배정·공유로 나눠 보고 배정한 사람을 알려 준다", async () => {
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "AGENT" });
    expect(await screen.findByText("내 업무 하나")).not.toBeNull();
    expect(screen.getByText("김대표님이 배정")).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "배정 업무" }));
    await waitFor(() => expect(screen.queryByText("내 업무 하나")).toBeNull());
    expect(await screen.findByText("받은 업무 하나")).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "공유 업무" }));
    expect(await screen.findByText("함께 할 업무")).not.toBeNull();
    expect(screen.queryByText("받은 업무 하나")).toBeNull();
    expect(listQueries.at(-1)?.get("view")).toBe("SHARED");
  });

  it("참여자 조건은 공유 업무에서만 보이고 서버에 보낸다", async () => {
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "AGENT" });
    await screen.findByText("내 업무 하나");
    expect(screen.queryByLabelText("참여자")).toBeNull();
    await user.click(screen.getByRole("button", { name: "공유 업무" }));
    await user.selectOptions(await screen.findByLabelText("참여자"), "me");
    await waitFor(() => expect(listQueries.at(-1)?.get("participantMembershipId")).toBe("2"));
    await user.click(screen.getByRole("button", { name: "개인 업무" }));
    await waitFor(() => expect(listQueries.at(-1)?.get("view")).toBe("PERSONAL"));
    expect(listQueries.at(-1)?.has("participantMembershipId")).toBe(false);
  });

  it("제목과 메모에서 찾고 검색어를 주소에 남기지 않는다", async () => {
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "AGENT" });
    await screen.findByText("내 업무 하나");
    await user.type(screen.getByLabelText("업무 검색"), "열쇠");
    await waitFor(() => expect(screen.queryByText("내 업무 하나")).toBeNull());
    expect(await screen.findByText("함께 할 업무")).not.toBeNull();
    expect(window.location.href).not.toContain(encodeURIComponent("열쇠"));
    await user.clear(screen.getByLabelText("업무 검색"));
    expect(await screen.findByText("내 업무 하나")).not.toBeNull();
  });

  it("주소로 받은 조건은 번호와 정해진 구분만 쓴다", () => {
    expect(parseTaskListPreset({ assignee: "3", view: "SHARED", participant: "2" })).toEqual({
      assignee: "3",
      view: "SHARED",
      participant: "2",
    });
    expect(parseTaskListPreset({ assignee: "김대표", view: "ALL", participant: "2" })).toEqual({
      assignee: "",
      view: "",
      participant: "",
    });
  });
});

describe("공유 업무 맡기·반납·회수", () => {
  it("참여자가 맡고 다시 반납한다", async () => {
    signInAs(2, "AGENT");
    shareTask();
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "AGENT" });
    await user.click(await screen.findByRole("button", { name: "업무 사진 촬영 내가 맡기" }));
    expect(await screen.findByText("'사진 촬영' 업무를 맡았습니다.")).not.toBeNull();
    expect(getMockWorkState().tasks[0]?.assigneeMembershipId).toBe(2);
    await user.click(await screen.findByRole("button", { name: "업무 사진 촬영 반납" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "반납" }),
    );
    expect(await screen.findByText(/업무를 반납했습니다\. 지금 담당자는 김대표님/)).not.toBeNull();
    expect(getMockWorkState().tasks[0]?.assigneeMembershipId).toBe(1);
  });

  it("다른 사람이 먼저 맡았으면 누가 맡았는지 알리고 목록을 다시 받는다", async () => {
    signInAs(1, "OWNER");
    shareTask();
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    const claim = await screen.findByRole("button", { name: "업무 사진 촬영 내가 맡기" });
    // 화면이 목록을 받은 뒤 이중개가 먼저 맡아 version이 올라간 상황이다.
    const [task] = getMockWorkState().tasks;
    if (!task) throw new Error("업무가 없습니다.");
    setMockWorkState({
      tasks: [{ ...task, assigneeMembershipId: 2, assigneeName: "이중개", version: 2 }],
    });
    recordMockAssignment(1, { action: "CLAIM", actorId: 2, fromId: 1, toId: 2 });
    const before = listQueries.length;
    await user.click(claim);
    expect(await screen.findByText(/이중개님이 '사진 촬영' 업무를 먼저 맡았습니다/)).not.toBeNull();
    await waitFor(() => expect(listQueries.length).toBeGreaterThan(before));
    expect(await screen.findByText("공유 · 담당 정해짐")).not.toBeNull();
  });

  it("내용만 바뀐 409는 맡은 사람이 있다고 하지 않고 다시 누르게 한다", async () => {
    signInAs(2, "AGENT");
    shareTask();
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "AGENT" });
    const claim = await screen.findByRole("button", { name: "업무 사진 촬영 내가 맡기" });
    setMockWorkState({ tasks: getMockWorkState().tasks.map((item) => ({ ...item, version: 2 })) });
    await user.click(claim);
    expect(await screen.findByText(/그사이 '사진 촬영' 업무의 내용이 바뀌었습니다/)).not.toBeNull();
    expect(screen.queryByText(/먼저 맡았습니다/)).toBeNull();
  });

  it("맡기 응답을 받지 못했지만 처리되었으면 실패라고 하지 않는다", async () => {
    signInAs(2, "AGENT");
    shareTask();
    server.use(
      http.post("/api/tasks/:taskId/claim", () => {
        const [task] = getMockWorkState().tasks;
        if (task) {
          setMockWorkState({
            tasks: [{ ...task, assigneeMembershipId: 2, assigneeName: "이중개", version: 2 }],
          });
        }
        recordMockAssignment(1, { action: "CLAIM", actorId: 2, fromId: 1, toId: 2 });
        return HttpResponse.error();
      }),
    );
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "AGENT" });
    await user.click(await screen.findByRole("button", { name: "업무 사진 촬영 내가 맡기" }));
    expect(await screen.findByText("'사진 촬영' 업무는 이미 내가 맡고 있습니다.")).not.toBeNull();
  });

  it("대표는 직원에게 배정한 업무를 회수한다", async () => {
    signInAs(1, "OWNER");
    setMockWorkState({ tasks: [buildMockTask({ taskId: 1, title: "서류 정리" })] });
    recordMockAssignment(1, { action: "ASSIGN", actorId: 1, fromId: 1, toId: 2 });
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "업무 서류 정리 회수" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "회수" }),
    );
    expect(await screen.findByText(/회수했습니다\. 이제 내가 담당자입니다/)).not.toBeNull();
  });

  it("읽기 전용과 중개보조원에게는 맡기와 공유 업무 만들기가 없다", async () => {
    signInAs(2, "AGENT");
    shareTask();
    renderOffice(<TaskListScreen />, { role: "AGENT", isReadOnly: true });
    expect(await screen.findByText("참여 김대표, 이중개")).not.toBeNull();
    expect(screen.queryByRole("button", { name: /내가 맡기/ })).toBeNull();
    cleanup();
    signInAs(3, "DEPUTY");
    setMockWorkState({
      tasks: [
        ...getMockWorkState().tasks,
        buildMockTask({
          taskId: 2,
          title: "내가 맡은 안내",
          assigneeMembershipId: 3,
          assigneeName: "박보조",
        }),
      ],
    });
    renderOffice(<TaskListScreen />, { role: "DEPUTY" });
    expect(await screen.findByText("내가 맡은 안내")).not.toBeNull();
    // 다른 사람이 담당인 공유 업무는 중개보조원에게 오지 않는다.
    expect(screen.queryByText("사진 촬영")).toBeNull();
    expect(screen.queryByRole("button", { name: /내가 맡기/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "공유 업무 만들기" })).toBeNull();
  });
});

describe("공유 업무 만들기", () => {
  async function openDialog() {
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "공유 업무 만들기" }));
    return { user, dialog: await screen.findByRole("dialog") };
  }

  beforeEach(() => signInAs(1, "OWNER"));

  it("함께 맡을 사람을 골라 만들고 보조원과 나는 고를 수 없다", async () => {
    const { user, dialog } = await openDialog();
    const agent = await within(dialog).findByLabelText("이중개");
    expect(within(dialog).queryByLabelText("김대표")).toBeNull();
    expect(within(dialog).queryByLabelText("박보조")).toBeNull();
    await user.type(within(dialog).getByLabelText(/할 일 제목/), "매물 사진 촬영");
    await user.click(within(dialog).getByRole("button", { name: "공유 업무 만들기" }));
    expect(
      await within(dialog).findByText("함께 맡을 사람을 한 명 이상 골라 주세요."),
    ).not.toBeNull();
    await user.click(agent);
    await user.click(within(dialog).getByRole("button", { name: "공유 업무 만들기" }));
    expect(
      await screen.findByText(/공유 업무를 만들었습니다\. 나를 포함해 2명이 함께 봅니다/),
    ).not.toBeNull();
    expect(Object.values(getMockWorkState().taskShares)).toEqual([[1, 2]]);
  });

  /** 첫 요청은 서버가 저장까지 마친 뒤 응답만 잃는다. */
  function loseFirstResponse() {
    const keys: (string | null)[] = [];
    server.use(
      http.post("/api/tasks/shared", async ({ request }) => {
        keys.push(request.headers.get("Idempotency-Key"));
        if (keys.length > 1) return undefined;
        await getResponse(workSharingHandlers, request.clone());
        return HttpResponse.error();
      }),
    );
    return keys;
  }

  function createdCount() {
    return getMockWorkState().tasks.filter((item) => item.title === "매물 사진 촬영").length;
  }

  async function submitAndLose() {
    const keys = loseFirstResponse();
    const user = userEvent.setup();
    const view = renderOffice(<TaskListScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "공유 업무 만들기" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(await within(dialog).findByLabelText("이중개"));
    await user.type(within(dialog).getByLabelText(/할 일 제목/), "매물 사진 촬영");
    await user.click(within(dialog).getByRole("button", { name: "공유 업무 만들기" }));
    await within(dialog).findByText(/만들어졌는지 확인하지 못했습니다/);
    expect(createdCount()).toBe(1);
    return { keys, user, dialog, view };
  }

  it("저장된 뒤 응답을 잃어도 같은 키로 다시 확인해 한 번만 만든다", async () => {
    const { keys, user, dialog } = await submitAndLose();
    await user.click(within(dialog).getByRole("button", { name: "다시 확인" }));
    expect(await screen.findByText(/공유 업무를 만들었습니다/)).not.toBeNull();
    expect(keys).toHaveLength(2);
    expect(keys[0]).not.toBeNull();
    expect(keys[0]).toBe(keys[1]);
    expect(createdCount()).toBe(1);
  });

  it("결과를 모르는 채 구성원 재조회까지 실패해도 다시 확인할 수 있다", async () => {
    const { keys, user, dialog, view } = await submitAndLose();
    server.use(
      http.get("/api/offices/current/memberships", () =>
        errorResponse(400, "INVALID_REQUEST", "입력값을 확인해 주세요."),
      ),
    );
    await view.queryClient.refetchQueries({ queryKey: assignableMembersKey });
    const reload = await within(dialog).findByRole("button", { name: "다시 불러오기" });
    expect(reload.matches(":disabled")).toBe(false);
    await user.click(within(dialog).getByRole("button", { name: "다시 확인" }));
    expect(await screen.findByText(/공유 업무를 만들었습니다/)).not.toBeNull();
    expect(keys[0]).toBe(keys[1]);
    expect(createdCount()).toBe(1);
  });

  it("다시 확인하다 권한 오류가 나면 처음 요청의 키를 버리지 않는다", async () => {
    const { keys, user, dialog } = await submitAndLose();
    server.use(
      http.post(
        "/api/tasks/shared",
        ({ request }) => {
          keys.push(request.headers.get("Idempotency-Key"));
          return errorResponse(403, "FORBIDDEN", "권한이 없습니다.");
        },
        { once: true },
      ),
    );
    await user.click(within(dialog).getByRole("button", { name: "다시 확인" }));
    await waitFor(() => expect(keys).toHaveLength(2));
    const recheck = await within(dialog).findByRole("button", { name: "다시 확인" });
    await waitFor(() => expect(recheck.getAttribute("aria-busy")).toBeNull());
    await user.click(recheck);
    expect(await screen.findByText(/공유 업무를 만들었습니다/)).not.toBeNull();
    expect(new Set(keys).size).toBe(1);
    expect(createdCount()).toBe(1);
  });
});

describe("공유 업무 기능 확인 실패", () => {
  it("버튼을 말없이 없애지 않고 알린 뒤 다시 확인하면 쓸 수 있다", async () => {
    signInAs(2, "AGENT");
    shareTask();
    server.use(
      http.get(
        "/api/public/launch-availability",
        () => errorResponse(500, "INTERNAL_ERROR", "일시적인 오류가 발생했습니다."),
        { once: true },
      ),
    );
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "AGENT" });
    expect(await screen.findByText(/공유 업무를 쓸 수 있는지 확인하지 못해/)).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "다시 확인" }));
    expect(await screen.findByRole("button", { name: "업무 사진 촬영 내가 맡기" })).not.toBeNull();
    expect(screen.queryByText(/공유 업무를 쓸 수 있는지 확인하지 못해/)).toBeNull();
  });
});

describe("업무 현황과 공유받은 고객", () => {
  it("대표는 구성원별 건수를 보고 그 사람의 업무 목록으로 간다", async () => {
    signInAs(1, "OWNER");
    renderOffice(<WorkStatusScreen />, { role: "OWNER" });
    const link = await screen.findByRole("link", { name: "이중개님의 미완료 업무 1건 보기" });
    expect(link.getAttribute("href")).toBe("/tasks?assignee=2");
  });

  it("대표가 아니면 업무 현황을 서버에 묻지 않고 막는다", () => {
    const asked = vi.fn();
    server.use(
      http.get("/api/offices/current/work-status", () => {
        asked();
        return errorResponse(403, "FORBIDDEN", "권한이 없습니다.");
      }),
    );
    renderOffice(<WorkStatusScreen />, { role: "AGENT" });
    expect(screen.getByText("접근 권한이 없습니다")).not.toBeNull();
    expect(asked).not.toHaveBeenCalled();
  });

  it("공유받은 고객은 내가 공동 담당자인 고객만 보인다", async () => {
    signInAs(2, "AGENT");
    renderOffice(<SharedCustomersScreen />, { role: "AGENT" });
    const link = await screen.findByRole("link", { name: "김수요" });
    expect(link.getAttribute("href")).toBe("/customers/302");
    expect(screen.queryByText("박법인")).toBeNull();
  });
});
