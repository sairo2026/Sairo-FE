// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { getResponse, http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { launchAvailabilityFixture } from "@/mocks/handlers";
import { resetMockOfficeState, setMockOfficeState } from "@/mocks/handlers/office";
import { openTaskHandlers } from "@/mocks/handlers/open-tasks";
import {
  buildMockTask,
  getMockWorkState,
  resetMockWorkState,
  setMockWorkState,
} from "@/mocks/handlers/work";
import { resetMockWorkFeatures, setMockWorkFeatures } from "@/mocks/handlers/work-features";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { OpenTasksScreen } from "./open-tasks-screen";
import { TaskListScreen } from "./task-list-screen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/tasks",
}));

const OPENED_AT = "2026-11-10T09:00:00+09:00";

let stopServer: () => void;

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
      createdAt: OPENED_AT,
      updatedAt: OPENED_AT,
      version: 1,
    },
  });
}

/** 대표(1번)가 올려 둔 업무 하나. */
function openKeyTask() {
  setMockWorkState({
    tasks: [
      buildMockTask({
        taskId: 1,
        title: "열쇠 찾기",
        assigneeMembershipId: 1,
        assigneeName: "김대표",
      }),
    ],
    openTasks: { 1: { openedBy: 1, claimedBy: null, openedAt: OPENED_AT } },
  });
}

beforeAll(() => {
  stopServer = startMockServer();
});

beforeEach(() => {
  setMockWorkFeatures({ openTasks: true });
  server.use(
    http.get("/api/public/launch-availability", () =>
      HttpResponse.json({ ...launchAvailabilityFixture, workSharingAvailable: true }),
    ),
  );
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockWorkFeatures();
  resetMockWorkState();
  resetMockOfficeState();
});

afterAll(() => stopServer());

describe("업무 목록의 올린 업무", () => {
  it.each([null, { openTasks: false }])(
    "기능이 없거나 꺼진 서버에서는 지금 화면 그대로다",
    async (features) => {
      setMockWorkFeatures(features);
      signInAs(2, "AGENT");
      openKeyTask();
      const user = userEvent.setup();
      renderOffice(<TaskListScreen />, { role: "AGENT" });
      expect(await screen.findByText("개인")).not.toBeNull();
      expect(await screen.findByRole("button", { name: "공유 업무 만들기" })).not.toBeNull();
      expect(screen.queryByText("맡을 사람을 기다리는 중")).toBeNull();
      expect(screen.queryByRole("link", { name: "맡을 사람을 기다리는 업무" })).toBeNull();
      expect(screen.queryByRole("button", { name: /내가 맡기/ })).toBeNull();
      await user.click(screen.getByRole("button", { name: "업무 열쇠 찾기 열기" }));
      expect(await screen.findByRole("dialog")).not.toBeNull();
      expect(screen.queryByRole("region", { name: "맡을 사람 구하기" })).toBeNull();
    },
  );

  it("맡은 뒤에는 반납이 아니라 다시 올리기를 쓴다", async () => {
    signInAs(2, "AGENT");
    openKeyTask();
    const recalls: string[] = [];
    server.use(
      http.post("/api/work/recall", () => {
        recalls.push("recall");
        return undefined;
      }),
    );
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "AGENT" });
    expect(await screen.findByText("맡을 사람을 기다리는 중")).not.toBeNull();
    expect(screen.queryByText("개인")).toBeNull();
    await user.click(await screen.findByRole("button", { name: "업무 열쇠 찾기 내가 맡기" }));
    expect(await screen.findByText(/'열쇠 찾기' 업무를 맡았습니다/)).not.toBeNull();
    expect(getMockWorkState().tasks[0]?.assigneeMembershipId).toBe(2);

    expect(await screen.findByText("올린 업무 · 이중개님이 맡음")).not.toBeNull();
    const putBack = await screen.findByRole("button", { name: "업무 열쇠 찾기 다시 올리기" });
    expect(screen.queryByRole("button", { name: /반납/ })).toBeNull();
    await waitFor(() => expect(putBack).toHaveProperty("disabled", false));
    await user.click(putBack);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/담당자가 올린 사람으로 돌아가고/)).not.toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "다시 올리기" }));
    expect(await screen.findByText(/'열쇠 찾기' 업무를 다시 올렸습니다/)).not.toBeNull();
    expect(getMockWorkState().tasks[0]?.assigneeMembershipId).toBe(1);
    expect(recalls).toEqual([]);
  });

  it("업무 창에서 올리고, 고친 내용이 있으면 먼저 저장하게 한다", async () => {
    signInAs(2, "AGENT");
    setMockWorkState({ tasks: [buildMockTask({ taskId: 1, title: "서류 정리" })] });
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "AGENT" });
    // 줄마다 올리기 버튼을 두지 않는다.
    expect(screen.queryByRole("button", { name: /맡을 사람 구하기/ })).toBeNull();
    await user.click(await screen.findByRole("button", { name: "업무 서류 정리 열기" }));
    const dialog = await screen.findByRole("dialog");
    const offer = await within(dialog).findByRole("button", { name: "맡을 사람 구하기" });
    await user.type(within(dialog).getByLabelText(/메모/), "급함");
    expect(offer).toHaveProperty("disabled", true);
    expect(within(dialog).getByText(/고친 내용을 먼저 저장해 주세요/)).not.toBeNull();
    await user.clear(within(dialog).getByLabelText(/메모/));
    await user.click(offer);
    expect(await screen.findByText(/'서류 정리' 업무를 올렸습니다/)).not.toBeNull();
    expect(getMockWorkState().openTasks[1]?.openedBy).toBe(2);

    await screen.findByText("맡을 사람을 기다리는 중");
    await user.click(screen.getByRole("button", { name: "업무 서류 정리 열기" }));
    expect(
      await screen.findByText(/담당자를 바꾸거나 공동 담당자를 정하면 더 이상/),
    ).not.toBeNull();
  });
});

describe("맡을 사람을 기다리는 업무 화면", () => {
  it("다른 구성원이 먼저 맡았으면 알리고 목록을 다시 받는다", async () => {
    signInAs(2, "AGENT");
    openKeyTask();
    const user = userEvent.setup();
    renderOffice(<OpenTasksScreen />, { role: "AGENT" });
    const take = await screen.findByRole("button", { name: "열쇠 찾기 내가 맡기" });
    // 남이 올린 업무는 대표만 내릴 수 있다.
    expect(screen.queryByRole("button", { name: /내리기/ })).toBeNull();
    const [task] = getMockWorkState().tasks;
    if (!task) throw new Error("업무가 없습니다.");
    setMockWorkState({
      tasks: [{ ...task, assigneeMembershipId: 4, assigneeName: "최중개", version: 2 }],
      openTasks: { 1: { openedBy: 1, claimedBy: 4, openedAt: OPENED_AT } },
    });
    await user.click(take);
    expect(await screen.findByText(/다른 구성원이 먼저 맡은 업무입니다/)).not.toBeNull();
    expect(await screen.findByText("맡을 사람을 기다리는 업무가 없습니다")).not.toBeNull();
  });

  it("맡기 응답을 받지 못하면 실패라고 하지 않고 확인할 곳을 알린다", async () => {
    signInAs(2, "AGENT");
    openKeyTask();
    server.use(
      http.post("/api/tasks/:taskId/take", async ({ request }) => {
        await getResponse(openTaskHandlers, request.clone());
        return HttpResponse.error();
      }),
    );
    const user = userEvent.setup();
    renderOffice(<OpenTasksScreen />, { role: "AGENT" });
    await user.click(await screen.findByRole("button", { name: "열쇠 찾기 내가 맡기" }));
    expect(await screen.findByText(/처리 결과를 확인하지 못했습니다/)).not.toBeNull();
    expect(screen.queryByText(/맡지 못했습니다/)).toBeNull();
    expect(getMockWorkState().tasks[0]?.assigneeMembershipId).toBe(2);
  });

  it("새 업무를 올리다 응답을 잃어도 같은 키로 확인해 한 번만 만든다", async () => {
    signInAs(2, "AGENT");
    setMockWorkState({ tasks: [] });
    const keys: (string | null)[] = [];
    server.use(
      http.post("/api/tasks/open", async ({ request }) => {
        keys.push(request.headers.get("Idempotency-Key"));
        if (keys.length > 1) return undefined;
        await getResponse(openTaskHandlers, request.clone());
        return HttpResponse.error();
      }),
    );
    const user = userEvent.setup();
    renderOffice(<OpenTasksScreen />, { role: "AGENT" });
    await user.click(await screen.findByRole("button", { name: "+ 업무 올리기" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/할 일 제목/), "현장 사진 찍기");
    await user.click(within(dialog).getByRole("button", { name: "올리기" }));
    expect(await within(dialog).findByText(/올라갔는지 확인하지 못했습니다/)).not.toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "다시 확인" }));
    expect(await screen.findByText(/'현장 사진 찍기' 업무를 올렸습니다/)).not.toBeNull();
    expect(getMockWorkState().tasks).toHaveLength(1);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
    // 내가 올린 업무는 맡는 대신 내릴 수 있다.
    expect(
      await screen.findByRole("button", { name: "현장 사진 찍기 올린 업무 내리기" }),
    ).not.toBeNull();
    expect(screen.queryByRole("button", { name: "현장 사진 찍기 내가 맡기" })).toBeNull();
  });

  it("읽기 전용 사무소에서는 보기만 한다", async () => {
    signInAs(2, "AGENT");
    openKeyTask();
    renderOffice(<OpenTasksScreen />, { role: "AGENT", isReadOnly: true });
    expect(await screen.findByText("열쇠 찾기")).not.toBeNull();
    expect(screen.queryByRole("button", { name: /내가 맡기/ })).toBeNull();
    expect(screen.getByRole("button", { name: "+ 업무 올리기" })).toHaveProperty("disabled", true);
  });
});
