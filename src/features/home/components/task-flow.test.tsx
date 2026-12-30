// @vitest-environment jsdom
import { QueryClient } from "@tanstack/react-query";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http } from "msw";
import { HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { errorResponse, mockErrors } from "@/mocks/error-responses";
import {
  buildMockTask,
  getMockWorkState,
  resetMockWorkState,
  setMockWorkState,
} from "@/mocks/handlers/work";
import {
  getMockOfficeState,
  resetMockOfficeState,
  setMockOfficeState,
} from "@/mocks/handlers/office";
import { server, startMockServer } from "@/mocks/server";
import { homeKeys } from "../hooks/home-queries";
import { assignableMembersKey } from "@/shared/session/assignable-members";
import { renderOffice } from "@/shared/testing/office-render";
import { TaskListScreen } from "./task-list-screen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/tasks",
}));

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

function mockMe(membershipId: number, role: "OWNER" | "AGENT" | "DEPUTY") {
  server.use(
    http.get("/api/memberships/me", () =>
      HttpResponse.json({
        membershipId,
        officeId: 12,
        officeName: "사이로 공인중개사사무소",
        role,
        status: "APPROVED",
        requestSource: "REQUEST",
        createdAt: "2026-11-10T09:00:00+09:00",
        updatedAt: "2026-11-10T09:00:00+09:00",
        version: 1,
      }),
    ),
  );
}

/** 같은 담당자(2번)의 미완료 업무 n건. 쪽당 25건이면 26건은 2쪽에 1건이 남는다. */
function manyTasks(count: number) {
  return Array.from({ length: count }, (_, index) =>
    buildMockTask({
      taskId: 3000 + index + 1,
      title: `일감 ${index + 1}`,
      assigneeMembershipId: 2,
      dueDate: "2026-11-20",
    }),
  );
}

/** 빈 목록 안내와 '총 N건'(N>0)이 동시에 보이는 순간이 있었는지 지켜본다. */
function watchEmptyWithCount() {
  let bad = false;
  const check = () => {
    const empty =
      screen.queryByText("표시할 업무가 없습니다.") !== null ||
      screen.queryByText("선택한 담당자의 업무가 없습니다.") !== null;
    const count = screen.queryByText(/^총 [1-9][\d,]*건$/) !== null;
    if (empty && count) bad = true;
  };
  const observer = new MutationObserver(check);
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  return { bad: () => bad, stop: () => observer.disconnect() };
}

beforeEach(() => mockMe(2, "OWNER"));

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockWorkState();
  resetMockOfficeState();
});

afterAll(() => stopServer());

/** 열려 있는 후보 목록(listbox)의 첫 후보. 담당자 <select>의 <option>과 섞이지 않게 목록 안에서만 찾는다. */
async function firstCandidate(dialog: HTMLElement) {
  const listbox = await within(dialog).findByRole("listbox");
  return within(listbox).getAllByRole("option")[0] as HTMLElement;
}

async function openCreate(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "+ 업무 만들기" }));
  return screen.findByRole("dialog");
}

describe("업무 목록 요청 취소", () => {
  it("상태 칩을 바꾸면 아직 끝나지 않은 이전 목록 요청을 취소한다", async () => {
    let firstSignal: AbortSignal | undefined;
    server.use(
      http.get("/api/tasks", async ({ request }) => {
        firstSignal ??= request.signal;
        await new Promise<void>((resolve) => {
          if (request.signal.aborted) resolve();
          else request.signal.addEventListener("abort", () => resolve(), { once: true });
        });
      }),
    );
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    await waitFor(() => expect(firstSignal).toBeDefined());
    await user.click(screen.getByRole("button", { name: "완료" }));
    await waitFor(() => expect(firstSignal?.aborted).toBe(true));
  });
});

describe("업무 목록과 업무 팝업", () => {
  it("로딩 뒤 미완료 업무를 보여주고 완료 탭으로 바꾼다", async () => {
    setMockWorkState({
      tasks: [
        buildMockTask({ taskId: 1, title: "미완료 업무" }),
        buildMockTask({ taskId: 2, title: "끝낸 업무", status: "DONE" }),
      ],
    });
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    expect(document.querySelector("[aria-busy=true]")).not.toBeNull();
    expect(await screen.findByText("미완료 업무")).not.toBeNull();
    expect(screen.queryByText("끝낸 업무")).toBeNull();
    await user.click(screen.getByRole("button", { name: "완료" }));
    expect(await screen.findByText("끝낸 업무")).not.toBeNull();
  });

  it("업무가 없으면 빈 안내를 보여준다", async () => {
    setMockWorkState({ tasks: [] });
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    expect(await screen.findByText("표시할 업무가 없습니다.")).not.toBeNull();
  });

  it("목록 조회 오류는 다시 시도할 수 있다", async () => {
    server.use(http.get("/api/tasks", () => mockErrors.server()));
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    expect(
      await screen.findByText(
        "서버에서 요청을 처리하지 못했습니다. 원인은 아직 확인되지 않았으며, 저장하던 내용이 있었다면 저장되었는지 확인한 뒤 다시 시도해 주세요.",
      ),
    ).not.toBeNull();
    expect(screen.getByRole("button", { name: "다시 시도" })).not.toBeNull();
  });

  it("제목을 비우면 필드 오류를 보이고 저장하지 않는다", async () => {
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    const dialog = await openCreate(user);
    await user.click(within(dialog).getByRole("button", { name: /^(저장|업무 생성)$/ }));
    expect(await within(dialog).findByText("제목을 입력해 주세요.")).not.toBeNull();
    expect(getMockWorkState().tasks).toHaveLength(1);
  });

  it("제목이 100자를 넘으면 막는다", async () => {
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    const dialog = await openCreate(user);
    const title = within(dialog).getByLabelText(/제목/);
    title.removeAttribute("maxlength");
    await user.click(title);
    await user.paste("가".repeat(101));
    await user.click(within(dialog).getByRole("button", { name: /^(저장|업무 생성)$/ }));
    expect(await within(dialog).findByText("제목은 100자까지 입력할 수 있습니다.")).not.toBeNull();
  });

  it("업무를 만들면 목록에 나타난다", async () => {
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    const dialog = await openCreate(user);
    await user.type(within(dialog).getByLabelText(/제목/), "새 업무");
    await waitFor(() =>
      expect((within(dialog).getByLabelText(/담당자/) as HTMLSelectElement).value).not.toBe(""),
    );
    await user.click(within(dialog).getByRole("button", { name: /^(저장|업무 생성)$/ }));
    expect(await screen.findByText("새 업무")).not.toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("서버가 필드 오류를 돌려주면 해당 입력 아래에 보인다", async () => {
    server.use(
      http.post("/api/tasks", () =>
        mockErrors.validation([
          { field: "dueDate", code: "OUT_OF_RANGE", message: "서버: 예정일이 올바르지 않습니다." },
        ]),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    const dialog = await openCreate(user);
    await user.type(within(dialog).getByLabelText(/제목/), "새 업무");
    await waitFor(() =>
      expect((within(dialog).getByLabelText(/담당자/) as HTMLSelectElement).value).not.toBe(""),
    );
    await user.click(within(dialog).getByRole("button", { name: /^(저장|업무 생성)$/ }));
    expect(
      await within(dialog).findByText("허용 범위를 벗어났습니다. 값을 확인해 주세요."),
    ).not.toBeNull();
    expect(within(dialog).queryByText(/서버:/)).toBeNull();
  });

  it("자동 생성 업무는 제목 수정과 삭제가 막히고 완료 처리와 메모만 가능하다", async () => {
    setMockWorkState({
      tasks: [buildMockTask({ taskId: 3, title: "잔금 예정", sourceType: "CONTRACT_BALANCE" })],
    });
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "업무 잔금 예정 열기" }));
    const dialog = await screen.findByRole("dialog");
    expect((within(dialog).getByLabelText(/제목/) as HTMLInputElement).disabled).toBe(true);
    expect(within(dialog).queryByRole("button", { name: "삭제" })).toBeNull();
    expect(within(dialog).getByText(/원천이 바뀌면 함께 갱신/)).not.toBeNull();
    await user.type(within(dialog).getByLabelText(/메모/), "확인함");
    await user.click(within(dialog).getByRole("button", { name: /^(저장|업무 생성)$/ }));
    await waitFor(() => expect(getMockWorkState().tasks[0]?.memo).toBe("확인함"));
  });

  it("서버가 새로 더한 출처의 업무가 섞여 있어도 목록을 열고 일반 업무로 보여준다", async () => {
    setMockWorkState({
      tasks: [
        buildMockTask({ taskId: 31, title: "새 출처 업무", sourceType: "SOMETHING_NEW" }),
        buildMockTask({ taskId: 32, title: "직접 만든 업무" }),
      ],
    });
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    const opener = await screen.findByRole("button", { name: "업무 새 출처 업무 열기" });
    expect(screen.getByRole("button", { name: "업무 직접 만든 업무 열기" })).not.toBeNull();
    expect(within(opener.closest("tr") as HTMLElement).getByText("업무")).not.toBeNull();
    expect(screen.queryByText(/SOMETHING_NEW/)).toBeNull();
    // 자동으로 생긴 업무일 수 있어 서버가 거절할 제목 수정과 삭제는 열지 않는다.
    await user.click(opener);
    const dialog = await screen.findByRole("dialog");
    expect((within(dialog).getByLabelText(/제목/) as HTMLInputElement).disabled).toBe(true);
    expect(within(dialog).queryByRole("button", { name: "삭제" })).toBeNull();
    expect(within(dialog).queryByText(/SOMETHING_NEW/)).toBeNull();
  });

  it("계약에서 생긴 업무는 구분 칸에서 해당 계약으로 이동한다", async () => {
    setMockWorkState({
      tasks: [
        buildMockTask({
          taskId: 21,
          title: "잔금 확인",
          sourceType: "CONTRACT_BALANCE",
          sourceId: 601,
        }),
        buildMockTask({ taskId: 22, title: "방문 확인", sourceType: "VISIT", sourceId: 5001 }),
      ],
    });
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    const link = await screen.findByRole("link", { name: "업무 잔금 확인의 계약 보기" });
    expect(link.getAttribute("href")).toBe("/contracts/601");
    expect(screen.queryByRole("link", { name: "업무 방문 확인의 계약 보기" })).toBeNull();
    expect(screen.getByRole("button", { name: "업무 방문 확인 열기" })).not.toBeNull();
  });

  it("완료 처리와 완료 취소를 할 수 있다", async () => {
    setMockWorkState({ tasks: [buildMockTask({ taskId: 4, title: "전화하기" })] });
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "업무 전화하기 열기" }));
    await user.click(await screen.findByRole("button", { name: "완료 처리" }));
    await waitFor(() => expect(getMockWorkState().tasks[0]?.status).toBe("DONE"));
    await user.click(screen.getByRole("button", { name: "완료" }));
    await user.click(await screen.findByRole("button", { name: "업무 전화하기 열기" }));
    await user.click(await screen.findByRole("button", { name: "완료 취소" }));
    await waitFor(() => expect(getMockWorkState().tasks[0]?.status).toBe("TODO"));
  });

  it("직접 만든 업무는 확인 뒤 삭제한다", async () => {
    setMockWorkState({ tasks: [buildMockTask({ taskId: 5, title: "지울 업무" })] });
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "업무 지울 업무 열기" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "삭제" }));
    await user.click(await within(dialog).findByRole("button", { name: "삭제 확인" }));
    await waitFor(() => expect(getMockWorkState().tasks).toHaveLength(0));
  });

  it("삭제 확인은 포커스를 받고 ESC로 닫히며 업무 대화상자는 남는다", async () => {
    setMockWorkState({ tasks: [buildMockTask({ taskId: 6, title: "지킬 업무" })] });
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "업무 지킬 업무 열기" }));
    const dialog = await screen.findByRole("dialog");
    const deleteButton = within(dialog).getByRole("button", { name: "삭제" });
    await user.click(deleteButton);
    const confirm = await within(dialog).findByRole("alertdialog", { name: "업무 삭제 확인" });
    expect(document.activeElement).toBe(confirm);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(within(dialog).queryByRole("alertdialog")).toBeNull());
    expect(screen.getByRole("dialog")).toBe(dialog);
    expect(document.activeElement).toBe(deleteButton);
    expect(getMockWorkState().tasks).toHaveLength(1);
  });

  it("자동 업무 삭제가 403이면 안내 문구를 보여준다", async () => {
    server.use(
      http.patch("/api/tasks/:taskId", () =>
        errorResponse(403, "AUTO_TASK_IMMUTABLE", "자동 생성 업무는 고칠 수 없습니다."),
      ),
    );
    setMockWorkState({ tasks: [buildMockTask({ taskId: 6, title: "고칠 업무" })] });
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "업무 고칠 업무 열기" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: /^(저장|업무 생성)$/ }));
    expect(
      await within(dialog).findByText(/자동으로 만들어진 업무는 제목·담당자·예정일/),
    ).not.toBeNull();
  });

  it("다른 사용자가 먼저 고치면 버전 충돌 안내를 보여준다", async () => {
    server.use(http.patch("/api/tasks/:taskId", () => mockErrors.versionConflict(3)));
    setMockWorkState({ tasks: [buildMockTask({ taskId: 7, title: "충돌 업무" })] });
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "업무 충돌 업무 열기" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "완료 처리" }));
    expect(await within(dialog).findByText(/다른 사용자가 먼저 수정했습니다/)).not.toBeNull();
  });

  it("삭제 대상이 이미 없으면 404 안내를 보여준다", async () => {
    server.use(http.delete("/api/tasks/:taskId", () => mockErrors.notFound()));
    setMockWorkState({ tasks: [buildMockTask({ taskId: 8, title: "사라질 업무" })] });
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "업무 사라질 업무 열기" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "삭제" }));
    await user.click(await within(dialog).findByRole("button", { name: "삭제 확인" }));
    expect(await within(dialog).findByText(/이미 삭제되었을 수 있습니다/)).not.toBeNull();
  });

  it("제출이 너무 잦으면 429 안내를 보여준다", async () => {
    server.use(http.post("/api/tasks", () => mockErrors.rateLimited(30)));
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    const dialog = await openCreate(user);
    await user.type(within(dialog).getByLabelText(/제목/), "새 업무");
    await waitFor(() =>
      expect((within(dialog).getByLabelText(/담당자/) as HTMLSelectElement).value).not.toBe(""),
    );
    await user.click(within(dialog).getByRole("button", { name: /^(저장|업무 생성)$/ }));
    expect(await within(dialog).findByText(/요청이 너무 많습니다/)).not.toBeNull();
  });

  it("중개보조원은 담당자를 바꾸지 못하고 본인 업무만 보인다", async () => {
    setMockWorkState({
      callerRole: "DEPUTY",
      callerMembershipId: 7,
      tasks: [
        buildMockTask({ taskId: 1, title: "내 서무", assigneeMembershipId: 7 }),
        buildMockTask({ taskId: 2, title: "남의 업무", assigneeMembershipId: 2 }),
      ],
    });
    mockMe(7, "DEPUTY");
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "DEPUTY" });
    expect(await screen.findByText("내 서무")).not.toBeNull();
    expect(screen.queryByText("남의 업무")).toBeNull();
    const dialog = await openCreate(user);
    expect((within(dialog).getByLabelText(/담당자/) as HTMLSelectElement).disabled).toBe(true);
    expect(
      within(dialog).getByText("이 계정은 본인 업무만 만들고 고칠 수 있습니다."),
    ).not.toBeNull();
  });

  it("담당자 필터로 내 업무와 다른 구성원의 업무를 나눠 본다", async () => {
    setMockWorkState({
      tasks: [
        buildMockTask({ taskId: 31, title: "내 전화", assigneeMembershipId: 2 }),
        buildMockTask({
          taskId: 32,
          title: "대표 서류",
          assigneeMembershipId: 1,
          assigneeName: "김대표",
        }),
      ],
    });
    const requested: Array<string | null> = [];
    server.use(
      http.get("/api/tasks", ({ request }) => {
        requested.push(new URL(request.url).searchParams.get("assigneeMembershipId"));
        return undefined;
      }),
    );
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    expect(await screen.findByText("내 전화")).not.toBeNull();
    expect(screen.getByText("대표 서류")).not.toBeNull();
    const filter = await screen.findByRole("combobox", { name: "담당자" });
    await waitFor(() =>
      expect(within(filter).getByRole("option", { name: "김대표" })).not.toBeNull(),
    );
    await user.selectOptions(filter, "내 업무");
    // 로딩 중에는 이전 행이 없으므로, 새 행이 보이는 것과 이전 행이 없는 것을 한 번에 기다린다.
    await waitFor(() => {
      expect(screen.getByText("내 전화")).not.toBeNull();
      expect(screen.queryByText("대표 서류")).toBeNull();
    });
    expect(requested.at(-1)).toBe("2");
    await user.selectOptions(filter, "김대표");
    expect(await screen.findByText("대표 서류")).not.toBeNull();
    expect(screen.queryByText("내 전화")).toBeNull();
    expect(requested.at(-1)).toBe("1");
    await user.selectOptions(filter, "전체 담당자");
    expect(await screen.findByText("내 전화")).not.toBeNull();
    expect(requested[0]).toBeNull();
  });

  it("내 정보는 내 업무를 골랐을 때만 받고, 받기 전에는 전체 목록을 내 업무처럼 보이지 않는다", async () => {
    setMockWorkState({
      tasks: [
        buildMockTask({ taskId: 33, title: "내 일", assigneeMembershipId: 2 }),
        buildMockTask({
          taskId: 34,
          title: "남의 일",
          assigneeMembershipId: 1,
          assigneeName: "김대표",
        }),
      ],
    });
    let meRequests = 0;
    let releaseMe: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      releaseMe = resolve;
    });
    server.use(
      http.get("/api/memberships/me", async () => {
        meRequests += 1;
        await gate;
        return undefined;
      }),
    );
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    expect(await screen.findByText("남의 일")).not.toBeNull();
    expect(meRequests).toBe(0);
    await user.selectOptions(await screen.findByRole("combobox", { name: "담당자" }), "내 업무");
    await waitFor(() => expect(meRequests).toBe(1));
    expect(screen.queryByText("남의 일")).toBeNull();
    expect(screen.queryByText("내 일")).toBeNull();
    // 내 번호를 기다리는 동안에는 '총 0건' 같은 건수를 보이지 않고 불러오는 중으로 둔다.
    expect(screen.queryByText(/^(총|현재 화면) .*건$/)).toBeNull();
    expect(document.querySelector("[aria-busy=true]")).not.toBeNull();
    releaseMe();
    expect(await screen.findByText("내 일")).not.toBeNull();
    expect(await screen.findByText("총 1건")).not.toBeNull();
    expect(screen.queryByText("남의 일")).toBeNull();
  });

  it("저장 뒤 목록을 다시 받는 동안에는 이전 행과 건수를 보이지 않는다", async () => {
    setMockWorkState({ tasks: [buildMockTask({ taskId: 81, title: "재조회 업무" })] });
    let listRequests = 0;
    let releaseList: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      releaseList = resolve;
    });
    server.use(
      http.get("/api/tasks", async () => {
        listRequests += 1;
        if (listRequests > 1) await gate;
        return undefined;
      }),
    );
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "업무 재조회 업무 열기" }));
    const dialog = await screen.findByRole("dialog");
    expect(screen.getByText("총 1건")).not.toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "완료 처리" }));
    await waitFor(() => expect(listRequests).toBe(2));
    expect(screen.queryByText(/^(총|현재 화면) .*건$/)).toBeNull();
    expect(screen.queryByRole("button", { name: "업무 재조회 업무 열기" })).toBeNull();
    expect(document.querySelector("[aria-busy=true]")).not.toBeNull();
    releaseList();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByText("표시할 업무가 없습니다.")).not.toBeNull();
  });

  it("충돌 뒤 목록 재조회가 실패하면 쓰기를 계속 막고 다시 시도로 복구한다", async () => {
    setMockWorkState({ tasks: [buildMockTask({ taskId: 71, title: "복구 업무" })] });
    let failList = false;
    server.use(http.get("/api/tasks", () => (failList ? mockErrors.server() : undefined)));
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "업무 복구 업무 열기" }));
    const dialog = await screen.findByRole("dialog");
    setMockWorkState({
      tasks: [buildMockTask({ taskId: 71, title: "남이 고친 복구 업무", version: 2 })],
    });
    await user.click(within(dialog).getByRole("button", { name: "완료 처리" }));
    await within(dialog).findByRole("button", { name: "최신 내용 불러오기" });
    failList = true;
    await user.click(within(dialog).getByRole("button", { name: "최신 내용 불러오기" }));
    expect(await within(dialog).findByText(/최신 내용을 불러오지 못했습니다/)).not.toBeNull();
    for (const name of ["저장", "완료 처리", "삭제"]) {
      expect(
        (within(dialog).getByRole("button", { name }) as HTMLButtonElement).disabled,
        `${name} 버튼은 잠겨 있어야 한다`,
      ).toBe(true);
    }
    expect((within(dialog).getByLabelText(/할 일 제목/) as HTMLInputElement).value).toBe(
      "복구 업무",
    );
    failList = false;
    await user.click(within(dialog).getByRole("button", { name: "다시 시도" }));
    await waitFor(() =>
      expect(
        (within(screen.getByRole("dialog")).getByLabelText(/할 일 제목/) as HTMLInputElement).value,
      ).toBe("남이 고친 복구 업무"),
    );
    expect(
      (
        within(screen.getByRole("dialog")).getByRole("button", {
          name: "저장",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
  });

  it("내 번호를 다시 확인하는 동안에는 충돌 복구가 담당자 조건 없는 목록을 부르지 않는다", async () => {
    setMockWorkState({
      tasks: [
        buildMockTask({ taskId: 72, title: "내 충돌 업무", assigneeMembershipId: 2 }),
        buildMockTask({
          taskId: 73,
          title: "남의 업무",
          assigneeMembershipId: 1,
          assigneeName: "김대표",
        }),
      ],
    });
    const requested: Array<string | null> = [];
    let hold = false;
    let releaseMe: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      releaseMe = resolve;
    });
    server.use(
      http.get("/api/tasks", ({ request }) => {
        requested.push(new URL(request.url).searchParams.get("assigneeMembershipId"));
        return undefined;
      }),
      http.get("/api/memberships/me", async () => {
        if (hold) await gate;
        return undefined;
      }),
    );
    const user = userEvent.setup();
    const view = renderOffice(<TaskListScreen />, { role: "OWNER" });
    const filter = await screen.findByRole("combobox", { name: "담당자" });
    await waitFor(() =>
      expect(within(filter).getByRole("option", { name: "내 업무" })).not.toBeNull(),
    );
    await user.selectOptions(filter, "내 업무");
    await user.click(await screen.findByRole("button", { name: "업무 내 충돌 업무 열기" }));
    const dialog = await screen.findByRole("dialog");
    server.use(http.patch("/api/tasks/:taskId", () => mockErrors.versionConflict(5)));
    await user.click(within(dialog).getByRole("button", { name: "완료 처리" }));
    await within(dialog).findByRole("button", { name: "최신 내용 불러오기" });
    // 내 번호를 다시 받는 중이라 담당자 조건을 확정할 수 없다.
    hold = true;
    void view.queryClient.invalidateQueries({ queryKey: homeKeys.myMembership });
    await waitFor(() =>
      expect(view.queryClient.isFetching({ queryKey: homeKeys.myMembership })).toBe(1),
    );
    const before = requested.length;
    await user.click(within(dialog).getByRole("button", { name: "최신 내용 불러오기" }));
    expect(await within(dialog).findByText(/최신 내용을 불러오지 못했습니다/)).not.toBeNull();
    expect(requested.slice(before)).not.toContain(null);
    expect(screen.getByRole("dialog")).not.toBeNull();
    expect(
      (within(dialog).getByRole("button", { name: "저장" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    releaseMe();
  });

  it("삭제 확인을 열어 둔 채 완료 처리가 충돌하면 확인 창이 닫히고 삭제 요청은 가지 않는다", async () => {
    setMockWorkState({ tasks: [buildMockTask({ taskId: 74, title: "지우면 안 되는 업무" })] });
    let deletes = 0;
    server.use(
      http.patch("/api/tasks/:taskId", () => mockErrors.versionConflict(5)),
      http.delete("/api/tasks/:taskId", () => {
        deletes += 1;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "업무 지우면 안 되는 업무 열기" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "삭제" }));
    expect(within(dialog).getByRole("alertdialog", { name: "업무 삭제 확인" })).not.toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "완료 처리" }));
    await within(dialog).findByRole("button", { name: "최신 내용 불러오기" });
    expect(within(dialog).queryByRole("alertdialog", { name: "업무 삭제 확인" })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "삭제 확인" })).toBeNull();
    expect(deletes).toBe(0);
    expect(getMockWorkState().tasks).toHaveLength(1);
  });

  it("업무 창을 닫으면 눌렀던 행이 사라져도 포커스가 문서 맨 위로 떨어지지 않는다", async () => {
    setMockWorkState({ tasks: [buildMockTask({ taskId: 75, title: "끝낼 업무" })] });
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "업무 끝낼 업무 열기" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "완료 처리" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await screen.findByText("표시할 업무가 없습니다.");
    await waitFor(() => {
      expect(document.activeElement).not.toBe(document.body);
      expect(document.activeElement?.querySelector("table")).not.toBeNull();
    });
  });

  it("구성원 목록을 다시 불러오는 동안에는 업무 창의 실패 안내가 남아 있지 않다", async () => {
    setMockWorkState({ tasks: [buildMockTask({ taskId: 76, title: "구성원 업무" })] });
    let calls = 0;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get("/api/offices/current/memberships", async () => {
        calls += 1;
        if (calls <= 2) return mockErrors.server();
        await gate;
        return undefined;
      }),
    );
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "업무 구성원 업무 열기" }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText(/구성원 목록을 불러오지 못해/);
    await user.click(within(dialog).getByRole("button", { name: "구성원 목록 다시 불러오기" }));
    await waitFor(() => expect(calls).toBe(3));
    expect(within(dialog).queryByText(/구성원 목록을 불러오지 못해/)).toBeNull();
    release();
    await waitFor(() =>
      expect(
        within(within(dialog).getByLabelText(/담당자/)).getByRole("option", { name: "김대표" }),
      ).not.toBeNull(),
    );
  });

  it("내 번호를 다시 받는 동안 새 업무 창은 캐시의 내 번호를 기본 담당자로 쓰지 않는다", async () => {
    const user = userEvent.setup();
    let hold = false;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get("/api/memberships/me", async () => {
        if (hold) await gate;
        return undefined;
      }),
    );
    const view = renderOffice(<TaskListScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "+ 업무 만들기" }));
    let dialog = await screen.findByRole("dialog");
    await waitFor(() =>
      expect((within(dialog).getByLabelText(/담당자/) as HTMLSelectElement).value).toBe("2"),
    );
    await user.click(within(dialog).getByRole("button", { name: "취소" }));
    hold = true;
    // 창을 닫아 관찰자가 없으므로 낡음 표시만 되고, 다시 열 때 내 번호를 새로 받는다.
    await view.queryClient.invalidateQueries({ queryKey: homeKeys.myMembership });
    await user.click(screen.getByRole("button", { name: "+ 업무 만들기" }));
    dialog = await screen.findByRole("dialog");
    await waitFor(() =>
      expect(view.queryClient.isFetching({ queryKey: homeKeys.myMembership })).toBe(1),
    );
    expect((within(dialog).getByLabelText(/담당자/) as HTMLSelectElement).value).toBe("");
    release();
    await waitFor(() =>
      expect((within(dialog).getByLabelText(/담당자/) as HTMLSelectElement).value).toBe("2"),
    );
  });

  it("승인 구성원이 100명을 넘어도 담당자 필터에서 뒤쪽 구성원을 고를 수 있다", async () => {
    const base = getMockOfficeState().members;
    const template = base[1];
    if (!template) throw new Error("모의 구성원이 없습니다.");
    const many = Array.from({ length: 130 }, (_, index) => ({
      ...template,
      membershipId: 100 + index,
      userId: 1000 + index,
      displayName: `구성원${index + 1}`,
    }));
    setMockOfficeState({ members: many });
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    const filter = await screen.findByRole("combobox", { name: "담당자" });
    await waitFor(() =>
      expect(within(filter).getByRole("option", { name: "구성원130" })).not.toBeNull(),
    );
    expect(within(filter).getByRole("option", { name: "구성원1" })).not.toBeNull();
  });

  it("모의 업무 API는 보이지 않는 기존 업무의 변경·삭제에 404가 아니라 403을 돌려준다", async () => {
    setMockWorkState({
      callerRole: "DEPUTY",
      callerMembershipId: 7,
      tasks: [
        buildMockTask({ taskId: 201, title: "남의 업무", assigneeMembershipId: 1 }),
        buildMockTask({
          taskId: 202,
          title: "계약 업무",
          assigneeMembershipId: 7,
          sourceType: "CONTRACT_BALANCE",
          sourceId: 9,
        }),
      ],
    });
    const origin = window.location.origin;
    const call = (method: string, id: number) =>
      fetch(`${origin}/api/tasks/${id}`, {
        method,
        headers: { "Content-Type": "application/json", "If-Match": "1" },
        body: method === "PATCH" ? JSON.stringify({ memo: "x" }) : undefined,
      });
    expect((await call("PATCH", 201)).status).toBe(403);
    expect((await call("DELETE", 201)).status).toBe(403);
    expect((await call("PATCH", 202)).status).toBe(403);
    expect((await call("DELETE", 202)).status).toBe(403);
    expect((await call("PATCH", 999)).status).toBe(404);
    expect((await call("DELETE", 999)).status).toBe(404);
    expect(getMockWorkState().tasks).toHaveLength(2);
  });

  it("구성원 목록을 다시 받는 동안에도 고른 담당자가 그대로 보이고 그 번호로 저장된다", async () => {
    setMockWorkState({
      tasks: [buildMockTask({ taskId: 77, title: "넘길 업무", assigneeMembershipId: 2 })],
    });
    let hold = false;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let patchBody: Record<string, unknown> | null = null;
    server.use(
      http.get("/api/offices/current/memberships", async () => {
        if (hold) await gate;
        return undefined;
      }),
      http.patch("/api/tasks/:taskId", async ({ request }) => {
        patchBody = (await request.clone().json()) as Record<string, unknown>;
        return undefined;
      }),
    );
    const user = userEvent.setup();
    const view = renderOffice(<TaskListScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "업무 넘길 업무 열기" }));
    const dialog = await screen.findByRole("dialog");
    const assignee = within(dialog).getByLabelText(/담당자/) as HTMLSelectElement;
    await waitFor(() =>
      expect(within(assignee).getByRole("option", { name: "김대표" })).not.toBeNull(),
    );
    await user.selectOptions(assignee, "김대표");
    hold = true;
    void view.queryClient.invalidateQueries({ queryKey: assignableMembersKey });
    await waitFor(() =>
      expect(view.queryClient.isFetching({ queryKey: assignableMembersKey })).toBe(1),
    );
    const shown = within(dialog).getByLabelText(/담당자/) as HTMLSelectElement;
    expect(shown.value).toBe("1");
    expect(shown.selectedOptions[0]?.textContent).toBe("김대표");
    await user.click(within(dialog).getByRole("button", { name: "저장" }));
    await waitFor(() => expect(patchBody).not.toBeNull());
    expect(patchBody).toMatchObject({ assigneeMembershipId: 1 });
    release();
  });

  it("다시 검색하는 동안에도 고른 관련 고객이 그대로 보인다", async () => {
    setMockWorkState({ tasks: [buildMockTask({ taskId: 78, title: "고객 연결 업무" })] });
    let hold = false;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.post("/api/customers/slice", async () => {
        if (hold) await gate;
        return undefined;
      }),
    );
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "업무 고객 연결 업무 열기" }));
    const dialog = await screen.findByRole("dialog");
    const field = within(dialog).getByRole("combobox", { name: /관련 고객/ });
    await user.type(field, "박법인");
    await user.click(await firstCandidate(dialog));
    expect(within(dialog).getByText("선택한 고객")).not.toBeNull();
    expect(within(dialog).getByText("박법인", { selector: "p span.font-semibold" })).not.toBeNull();
    hold = true;
    await user.type(field, "김수");
    await waitFor(() =>
      expect(within(dialog).getByText("고객 후보를 찾는 중입니다.")).not.toBeNull(),
    );
    // 새 검색이 끝나기 전에도 고른 고객은 그대로 있고, 다른 고객 후보는 보이지 않는다.
    expect(within(dialog).getByText("박법인", { selector: "p span.font-semibold" })).not.toBeNull();
    expect(within(dialog).queryByRole("listbox")).toBeNull();
    release();
  });

  it("업무를 열 때는 고객·매물 목록을 받아 오지 않고, 검색해서 고른 고객·매물의 번호로 저장한다", async () => {
    const requested: string[] = [];
    let created: Record<string, unknown> | null = null;
    server.use(
      http.post("/api/customers/slice", () => {
        requested.push("customers");
        return undefined;
      }),
      http.post("/api/properties/slice", () => {
        requested.push("properties");
        return undefined;
      }),
      http.post("/api/tasks", async ({ request }) => {
        created = (await request.clone().json()) as Record<string, unknown>;
        return undefined;
      }),
    );
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    const dialog = await openCreate(user);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(requested).toEqual([]);
    await user.type(within(dialog).getByLabelText(/제목/), "연결 업무");
    await user.type(within(dialog).getByRole("combobox", { name: /관련 고객/ }), "박법인");
    await user.click(await firstCandidate(dialog));
    await user.type(within(dialog).getByRole("combobox", { name: /관련 매물/ }), "정릉 상가");
    await user.click(await firstCandidate(dialog));
    await waitFor(() =>
      expect((within(dialog).getByLabelText(/담당자/) as HTMLSelectElement).value).not.toBe(""),
    );
    await user.click(within(dialog).getByRole("button", { name: /^(저장|업무 생성)$/ }));
    await waitFor(() => expect(created).not.toBeNull());
    expect(created).toMatchObject({
      title: "연결 업무",
      relatedCustomerId: 303,
      relatedPropertyId: 502,
    });
    expect(Object.keys(created ?? {}).sort()).toEqual([
      "assigneeMembershipId",
      "dueDate",
      "dueTime",
      "memo",
      "relatedCustomerId",
      "relatedPropertyId",
      "title",
    ]);
    expect(requested).toEqual(["customers", "properties"]);
  });

  it("고르지 않으면 관련 고객·매물은 비워서 저장하고, 해제하면 다시 비운다", async () => {
    let created: Record<string, unknown> | null = null;
    server.use(
      http.post("/api/tasks", async ({ request }) => {
        created = (await request.clone().json()) as Record<string, unknown>;
        return undefined;
      }),
    );
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    const dialog = await openCreate(user);
    await user.type(within(dialog).getByLabelText(/제목/), "연결 없음");
    await user.type(within(dialog).getByRole("combobox", { name: /관련 고객/ }), "박법인");
    await user.click(await firstCandidate(dialog));
    await user.click(within(dialog).getByRole("button", { name: /관련 고객\(선택\) 선택 해제/ }));
    expect(within(dialog).queryByText("선택한 고객")).toBeNull();
    await waitFor(() =>
      expect((within(dialog).getByLabelText(/담당자/) as HTMLSelectElement).value).not.toBe(""),
    );
    await user.click(within(dialog).getByRole("button", { name: /^(저장|업무 생성)$/ }));
    await waitFor(() => expect(created).not.toBeNull());
    expect(created).toMatchObject({ relatedCustomerId: null, relatedPropertyId: null });
  });

  it("기존 업무를 열면 연결된 고객·매물 이름이 목록을 받지 않고도 보인다", async () => {
    setMockWorkState({
      tasks: [
        buildMockTask({
          taskId: 91,
          title: "연결된 업무",
          relatedCustomerId: 303,
          relatedCustomerName: "박법인",
          relatedPropertyId: 502,
          relatedPropertyName: "정릉 상가",
        }),
      ],
    });
    let slices = 0;
    server.use(
      http.post("/api/customers/slice", () => {
        slices += 1;
        return undefined;
      }),
      http.post("/api/properties/slice", () => {
        slices += 1;
        return undefined;
      }),
    );
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "업무 연결된 업무 열기" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("박법인", { selector: "p span.font-semibold" })).not.toBeNull();
    expect(
      within(dialog).getByText("정릉 상가", { selector: "p span.font-semibold" }),
    ).not.toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(slices).toBe(0);
  });

  it("중개보조원의 업무 창에는 고객·매물 칸이 없고 고객·매물 API를 부르지 않는다", async () => {
    setMockWorkState({ callerRole: "DEPUTY", callerMembershipId: 7, tasks: [] });
    mockMe(7, "DEPUTY");
    let slices = 0;
    server.use(
      http.post("/api/customers/slice", () => {
        slices += 1;
        return mockErrors.forbidden();
      }),
      http.post("/api/properties/slice", () => {
        slices += 1;
        return mockErrors.forbidden();
      }),
    );
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "DEPUTY" });
    const dialog = await openCreate(user);
    expect(within(dialog).queryByRole("combobox", { name: /관련 고객/ })).toBeNull();
    expect(within(dialog).queryByRole("combobox", { name: /관련 매물/ })).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(slices).toBe(0);
  });

  it("보조 계정이 자기 방문 자동 업무의 담당자를 바꾸려 하면 모의 서버도 자동 업무 제한으로 답한다", async () => {
    setMockWorkState({
      callerRole: "DEPUTY",
      callerMembershipId: 7,
      tasks: [
        buildMockTask({
          taskId: 203,
          title: "보조 방문",
          assigneeMembershipId: 7,
          sourceType: "VISIT",
          sourceId: 9,
        }),
      ],
    });
    const response = await fetch(`${window.location.origin}/api/tasks/203`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "If-Match": "1" },
      body: JSON.stringify({ assigneeMembershipId: 1 }),
    });
    expect(response.status).toBe(403);
    const body = (await response.json()) as { code?: string; error?: { code?: string } };
    expect(body.code ?? body.error?.code).toBe("AUTO_TASK_IMMUTABLE");
  });

  it("저장 응답을 기다리는 사이 담당자 칸을 바꿔도 안내는 저장한 담당자를 말한다", async () => {
    setMockWorkState({
      tasks: [buildMockTask({ taskId: 79, title: "저장 중 변경", assigneeMembershipId: 2 })],
    });
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.patch("/api/tasks/:taskId", async () => {
        await gate;
        return undefined;
      }),
    );
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "업무 저장 중 변경 열기" }));
    const dialog = await screen.findByRole("dialog");
    const assignee = within(dialog).getByLabelText(/담당자/) as HTMLSelectElement;
    await waitFor(() =>
      expect(within(assignee).getByRole("option", { name: "김대표" })).not.toBeNull(),
    );
    await user.selectOptions(assignee, "김대표");
    await user.click(within(dialog).getByRole("button", { name: "저장" }));
    // 응답 전에 다른 담당자로 바꾼다. 요청은 이미 김대표로 갔다.
    await user.selectOptions(assignee, "이중개");
    release();
    expect(await screen.findByText(/담당자를 김대표님으로 바꿨습니다/)).not.toBeNull();
    expect(getMockWorkState().tasks[0]?.assigneeMembershipId).toBe(1);
  });

  it("모의 업무 API는 헤더 검증을 먼저 하고 승인되지 않은 구성원에게는 재배정하지 않는다", async () => {
    setMockWorkState({
      tasks: [buildMockTask({ taskId: 204, title: "재배정 검증", assigneeMembershipId: 2 })],
    });
    const base = getMockOfficeState().members;
    setMockOfficeState({
      members: base.map((item) =>
        item.membershipId === 1 ? { ...item, status: "SUSPENDED" as const } : item,
      ),
    });
    const origin = window.location.origin;
    const patch = (id: number, body: unknown, ifMatch?: string) =>
      fetch(`${origin}/api/tasks/${id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...(ifMatch ? { "If-Match": ifMatch } : {}),
        },
        body: JSON.stringify(body),
      });
    // 헤더가 없으면 업무를 찾기 전에 요청 검증 오류(400)를 돌려준다.
    expect((await patch(999, { memo: "x" })).status).toBe(400);
    // 정지된 구성원은 승인된 구성원이 아니므로 배정할 수 없다.
    const refused = await patch(204, { assigneeMembershipId: 1 }, "1");
    expect(refused.status).toBe(400);
    const refusedBody = (await refused.json()) as { fieldErrors?: Array<{ field: string }> };
    expect(refusedBody.fieldErrors?.[0]?.field).toBe("assigneeMembershipId");
    expect(getMockWorkState().tasks[0]?.assigneeMembershipId).toBe(2);
    expect(getMockWorkState().tasks[0]?.version).toBe(1);
    // 승인된 구성원에게는 이름과 함께 바뀐다.
    const ok = await patch(204, { assigneeMembershipId: 2, memo: "확인" }, "1");
    expect(ok.status).toBe(200);
  });

  it("모의 업무 API는 백엔드처럼 If-Match 형식을 먼저 검증하고 따옴표 값도 받아들인다", async () => {
    setMockWorkState({
      tasks: [buildMockTask({ taskId: 205, title: "형식 검증", assigneeMembershipId: 2 })],
    });
    const origin = window.location.origin;
    const patch = (id: number, ifMatch: string | null, body: unknown) =>
      fetch(`${origin}/api/tasks/${id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...(ifMatch === null ? {} : { "If-Match": ifMatch }),
        },
        body: JSON.stringify(body),
      });
    // 없는 업무라도 형식이 틀린 헤더는 업무를 찾기 전에 400이다.
    expect((await patch(999, "abc", { memo: "x" })).status).toBe(400);
    expect((await patch(205, "0", { memo: "x" })).status).toBe(400);
    expect((await patch(205, "1.5", { memo: "x" })).status).toBe(400);
    // 따옴표로 감싼 값은 벗겨서 읽는다(버전 1이므로 409가 아니라 성공).
    const quoted = await patch(205, '"1"', { assigneeMembershipId: 1 });
    expect(quoted.status).toBe(200);
    const body = (await quoted.json()) as { assigneeMembershipId: number; assigneeName: string };
    // 실제 재배정과 이름 갱신까지 확인한다.
    expect(body.assigneeMembershipId).toBe(1);
    expect(body.assigneeName).toBe("김대표");
  });

  it("모의 업무 생성도 정지된 구성원에게는 배정하지 않는다", async () => {
    const base = getMockOfficeState().members;
    setMockOfficeState({
      members: base.map((item) =>
        item.membershipId === 1 ? { ...item, status: "SUSPENDED" as const } : item,
      ),
    });
    const post = (assigneeMembershipId: number) =>
      fetch(`${window.location.origin}/api/tasks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "배정 검증", assigneeMembershipId, dueDate: "2026-11-20" }),
      });
    const before = getMockWorkState().tasks.length;
    const refused = await post(1);
    expect(refused.status).toBe(400);
    expect(getMockWorkState().tasks).toHaveLength(before);
    expect((await post(2)).status).toBe(201);
  });

  it("저장 응답을 기다리는 동안 Esc로는 닫히지 않아 다음 창이 닫히는 일이 없다", async () => {
    setMockWorkState({
      tasks: [
        buildMockTask({ taskId: 80, title: "저장하는 업무" }),
        buildMockTask({ taskId: 81, title: "다음 업무" }),
      ],
    });
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.patch("/api/tasks/:taskId", async () => {
        await gate;
        return undefined;
      }),
    );
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "업무 저장하는 업무 열기" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "저장" }));
    await user.keyboard("{Escape}");
    // 응답 전에는 창이 그대로 남는다.
    expect(screen.getByRole("dialog")).not.toBeNull();
    release();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // 이어서 연 다음 업무 창은 이전 저장의 뒤늦은 응답과 무관하게 열려 있다.
    await user.click(await screen.findByRole("button", { name: "업무 다음 업무 열기" }));
    expect(await screen.findByRole("dialog")).not.toBeNull();
  });

  it("마지막 쪽의 유일한 업무를 다른 사람에게 재배정하면 남은 마지막 쪽으로 옮기고 빈 안내를 보이지 않는다", async () => {
    setMockWorkState({ tasks: manyTasks(26) });
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    const filter = await screen.findByRole("combobox", { name: "담당자" });
    await waitFor(() =>
      expect(within(filter).getByRole("option", { name: "이중개" })).not.toBeNull(),
    );
    await user.selectOptions(filter, "이중개");
    expect(await screen.findByText("총 26건")).not.toBeNull();
    await user.click(
      within(screen.getByRole("navigation", { name: "업무 목록 페이지 이동" })).getByRole(
        "button",
        { name: "2쪽" },
      ),
    );
    await user.click(await screen.findByRole("button", { name: "업무 일감 26 열기" }));
    const dialog = await screen.findByRole("dialog");
    const assignee = within(dialog).getByLabelText(/담당자/) as HTMLSelectElement;
    await waitFor(() =>
      expect(within(assignee).getByRole("option", { name: "김대표" })).not.toBeNull(),
    );
    await user.selectOptions(assignee, "김대표");
    const seen = watchEmptyWithCount();
    await user.click(within(dialog).getByRole("button", { name: "저장" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByText("총 25건")).not.toBeNull();
    expect(await screen.findByRole("button", { name: "업무 일감 25 열기" })).not.toBeNull();
    expect(screen.queryByText("선택한 담당자의 업무가 없습니다.")).toBeNull();
    expect(seen.bad()).toBe(false);
    seen.stop();
  });

  it("마지막 쪽의 유일한 업무를 완료하면 남은 마지막 쪽으로 옮긴다", async () => {
    setMockWorkState({ tasks: manyTasks(26) });
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    expect(await screen.findByText("총 26건")).not.toBeNull();
    await user.click(
      within(screen.getByRole("navigation", { name: "업무 목록 페이지 이동" })).getByRole(
        "button",
        { name: "2쪽" },
      ),
    );
    await user.click(await screen.findByRole("button", { name: "업무 일감 26 열기" }));
    const seen = watchEmptyWithCount();
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "완료 처리" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByText("총 25건")).not.toBeNull();
    expect(await screen.findByRole("button", { name: "업무 일감 25 열기" })).not.toBeNull();
    expect(screen.queryByText("표시할 업무가 없습니다.")).toBeNull();
    expect(seen.bad()).toBe(false);
    seen.stop();
  });

  it("마지막 쪽의 유일한 업무를 삭제하면 남은 마지막 쪽으로 옮긴다", async () => {
    setMockWorkState({ tasks: manyTasks(26) });
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    expect(await screen.findByText("총 26건")).not.toBeNull();
    await user.click(
      within(screen.getByRole("navigation", { name: "업무 목록 페이지 이동" })).getByRole(
        "button",
        { name: "2쪽" },
      ),
    );
    await user.click(await screen.findByRole("button", { name: "업무 일감 26 열기" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "삭제" }));
    await user.click(within(dialog).getByRole("button", { name: "삭제 확인" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByText("총 25건")).not.toBeNull();
    expect(screen.queryByText("표시할 업무가 없습니다.")).toBeNull();
  });

  it("충돌 복구 재조회로 현재 쪽이 없어져도 남은 마지막 쪽으로 옮기고 빈 안내를 보이지 않는다", async () => {
    setMockWorkState({ tasks: manyTasks(26) });
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    expect(await screen.findByText("총 26건")).not.toBeNull();
    await user.click(
      within(screen.getByRole("navigation", { name: "업무 목록 페이지 이동" })).getByRole(
        "button",
        { name: "2쪽" },
      ),
    );
    await user.click(await screen.findByRole("button", { name: "업무 일감 26 열기" }));
    const dialog = await screen.findByRole("dialog");
    server.use(http.patch("/api/tasks/:taskId", () => mockErrors.versionConflict(5)));
    await user.click(within(dialog).getByRole("button", { name: "완료 처리" }));
    await within(dialog).findByRole("button", { name: "최신 내용 불러오기" });
    // 다른 사용자가 그 업무를 지워 마지막 쪽 자체가 없어진 상황이다.
    setMockWorkState({ tasks: manyTasks(25) });
    const seen = watchEmptyWithCount();
    await user.click(within(dialog).getByRole("button", { name: "최신 내용 불러오기" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByText("총 25건")).not.toBeNull();
    expect(await screen.findByRole("button", { name: "업무 일감 25 열기" })).not.toBeNull();
    expect(screen.queryByText("표시할 업무가 없습니다.")).toBeNull();
    expect(seen.bad()).toBe(false);
    seen.stop();
  });

  it("구성원 목록을 받지 못하면 담당자 선택에서 알리고 다시 불러올 수 있다", async () => {
    let failMembers = true;
    server.use(
      http.get("/api/offices/current/memberships", () =>
        failMembers ? mockErrors.server() : undefined,
      ),
    );
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    expect(await screen.findByText(/구성원 목록을 불러오지 못해/)).not.toBeNull();
    failMembers = false;
    await user.click(screen.getByRole("button", { name: "구성원 목록 다시 불러오기" }));
    const filter = await screen.findByRole("combobox", { name: "담당자" });
    await waitFor(() =>
      expect(within(filter).getByRole("option", { name: "김대표" })).not.toBeNull(),
    );
    expect(screen.queryByText(/구성원 목록을 불러오지 못해/)).toBeNull();
  });

  it("방문 자동 업무의 담당자 변경 안내는 권한에 맞게 다르다", async () => {
    setMockWorkState({
      callerRole: "DEPUTY",
      callerMembershipId: 7,
      tasks: [
        buildMockTask({
          taskId: 52,
          title: "보조 방문",
          sourceType: "VISIT",
          sourceId: 9,
          assigneeMembershipId: 7,
        }),
      ],
    });
    mockMe(7, "DEPUTY");
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "DEPUTY" });
    await user.click(await screen.findByRole("button", { name: "업무 보조 방문 열기" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByText(/방문 조율 상세의 '담당자 변경'/)).toBeNull();
    expect(within(dialog).getByText(/담당자 변경은 대표에게 요청해 주세요/)).not.toBeNull();
  });

  it("모의 업무 API의 담당자 이름은 구성원 목록과 같은 구성원 상태에서 나온다", async () => {
    const base = getMockOfficeState().members;
    const agent = base.find((item) => item.membershipId === 2);
    if (!agent) throw new Error("모의 구성원 2번이 없습니다.");
    // 이름이 바뀐 구성원과 새 구성원을 만들어, 고정 표가 아니라 구성원 상태를 읽는지 본다.
    setMockOfficeState({
      members: [
        ...base.map((item) =>
          item.membershipId === 2 ? { ...item, displayName: "개명한중개" } : item,
        ),
        { ...agent, membershipId: 9, userId: 109, displayName: "새구성원" },
      ],
    });
    const origin = window.location.origin;
    const post = await fetch(`${origin}/api/tasks`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "이름 확인", assigneeMembershipId: 9, dueDate: "2026-11-20" }),
    });
    const created = (await post.json()) as {
      taskId: number;
      version: number;
      assigneeName: string;
    };
    const listed = (await (
      await fetch(`${origin}/api/offices/current/memberships?size=100`)
    ).json()) as {
      items: Array<{ membershipId: number; displayName: string }>;
    };
    expect(created.assigneeName).toBe(
      listed.items.find((item) => item.membershipId === 9)?.displayName,
    );
    let version = created.version;
    for (const item of listed.items) {
      const patched = await fetch(`${origin}/api/tasks/${created.taskId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", "If-Match": String(version) },
        body: JSON.stringify({ assigneeMembershipId: item.membershipId }),
      });
      const body = (await patched.json()) as { assigneeName: string; version: number };
      expect(body.assigneeName, `${item.membershipId}번`).toBe(item.displayName);
      version = body.version;
    }
  });

  it("내 정보를 받지 못하면 내 업무를 보여 주지 않고 다시 시도할 수 있다", async () => {
    server.use(http.get("/api/memberships/me", () => mockErrors.server()));
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    await user.selectOptions(await screen.findByRole("combobox", { name: "담당자" }), "내 업무");
    expect(
      await screen.findByText("내 정보를 확인하지 못해 내 업무를 불러오지 못했습니다."),
    ).not.toBeNull();
    expect(screen.getByRole("button", { name: "다시 시도" })).not.toBeNull();
    expect(screen.queryByText(/^(총|현재 화면) .*건$/)).toBeNull();
  });

  it("업무 목록을 받지 못하면 0건이라고 보이지 않고 다시 시도할 수 있다", async () => {
    let fail = true;
    server.use(http.get("/api/tasks", () => (fail ? mockErrors.server() : undefined)));
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    expect(await screen.findByRole("button", { name: "다시 시도" })).not.toBeNull();
    expect(screen.queryByText(/^(총|현재 화면) .*건$/)).toBeNull();
    fail = false;
    setMockWorkState({ tasks: [buildMockTask({ taskId: 91, title: "복구된 업무" })] });
    await user.click(screen.getByRole("button", { name: "다시 시도" }));
    expect(await screen.findByText("총 1건")).not.toBeNull();
  });

  it("본인 업무만 보는 계정에는 담당자 필터를 보이지 않는다", async () => {
    setMockWorkState({
      callerRole: "DEPUTY",
      callerMembershipId: 7,
      tasks: [buildMockTask({ taskId: 1, title: "내 서무", assigneeMembershipId: 7 })],
    });
    mockMe(7, "DEPUTY");
    renderOffice(<TaskListScreen />, { role: "DEPUTY" });
    expect(await screen.findByText("내 서무")).not.toBeNull();
    expect(screen.queryByRole("combobox", { name: "담당자" })).toBeNull();
  });

  it("업무의 담당자를 다른 직원으로 바꾸면 안내하고 담당자 필터 목록에서는 빠진다", async () => {
    setMockWorkState({
      tasks: [buildMockTask({ taskId: 41, title: "넘길 업무", assigneeMembershipId: 2 })],
    });
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    const filter = await screen.findByRole("combobox", { name: "담당자" });
    await waitFor(() =>
      expect(within(filter).getByRole("option", { name: "내 업무" })).not.toBeNull(),
    );
    await user.selectOptions(filter, "내 업무");
    await user.click(await screen.findByRole("button", { name: "업무 넘길 업무 열기" }));
    const dialog = await screen.findByRole("dialog");
    const assignee = within(dialog).getByLabelText(/담당자/) as HTMLSelectElement;
    await waitFor(() =>
      expect(within(assignee).getByRole("option", { name: "김대표" })).not.toBeNull(),
    );
    await user.selectOptions(assignee, "김대표");
    await user.click(within(dialog).getByRole("button", { name: "저장" }));
    await waitFor(() => expect(getMockWorkState().tasks[0]?.assigneeMembershipId).toBe(1));
    expect(getMockWorkState().tasks[0]?.assigneeName).toBe("김대표");
    expect(
      await screen.findByText(/'넘길 업무' 업무의 담당자를 김대표님으로 바꿨습니다\./),
    ).not.toBeNull();
    expect(
      screen.getByText(/지금 선택한 담당자의 목록에서는 이 업무가 보이지 않습니다/),
    ).not.toBeNull();
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "업무 넘길 업무 열기" })).toBeNull(),
    );
    // 창이 닫히고 목록이 다시 받아진 뒤에도 포커스는 사라진 행이 아니라 안내에 있다.
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(document.activeElement?.textContent).toContain("담당자를 김대표님으로 바꿨습니다");
    });
  });

  it("방문에서 생긴 업무는 담당자를 방문 조율에서 바꾸라고 안내한다", async () => {
    setMockWorkState({
      tasks: [buildMockTask({ taskId: 51, title: "방문 준비", sourceType: "VISIT", sourceId: 9 })],
    });
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "업무 방문 준비 열기" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/방문 조율 상세의 '담당자 변경'/)).not.toBeNull();
    expect((within(dialog).getByLabelText(/담당자/) as HTMLSelectElement).disabled).toBe(true);
  });

  it("구성원 목록을 받지 못하면 본인만 고를 수 있다고 알린다", async () => {
    server.use(http.get("/api/offices/current/memberships", () => mockErrors.server()));
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    const dialog = await openCreate(user);
    expect(await within(dialog).findByText(/구성원 목록을 불러오지 못해/)).not.toBeNull();
  });

  it("충돌이 나면 저장을 막고 최신 내용을 불러온 뒤 다시 저장할 수 있다", async () => {
    setMockWorkState({ tasks: [buildMockTask({ taskId: 61, title: "원래 제목" })] });
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "업무 원래 제목 열기" }));
    const dialog = await screen.findByRole("dialog");
    // 창을 연 뒤 다른 사용자가 먼저 고친 상황이다.
    setMockWorkState({
      tasks: [buildMockTask({ taskId: 61, title: "남이 고친 제목", version: 2 })],
    });
    await user.type(within(dialog).getByLabelText(/메모/), "내 메모");
    await user.click(within(dialog).getByRole("button", { name: "저장" }));
    expect(await within(dialog).findByText(/다른 사용자가 먼저 수정했습니다/)).not.toBeNull();
    expect(within(dialog).getByText(/지금 입력한 내용은 사라지고/)).not.toBeNull();
    expect(
      (within(dialog).getByRole("button", { name: "저장" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(
      (within(dialog).getByRole("button", { name: "완료 처리" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    await user.click(within(dialog).getByRole("button", { name: "최신 내용 불러오기" }));
    await waitFor(() =>
      expect(
        (within(screen.getByRole("dialog")).getByLabelText(/할 일 제목/) as HTMLInputElement).value,
      ).toBe("남이 고친 제목"),
    );
    const reloaded = screen.getByRole("dialog");
    // 복구 버튼이 사라져도 포커스가 문서 맨 위로 떨어지지 않고 창 안에 남는다.
    await waitFor(() => {
      expect(document.activeElement).not.toBe(document.body);
      expect(reloaded.contains(document.activeElement)).toBe(true);
    });
    expect(within(reloaded).queryByText(/다른 사용자가 먼저 수정했습니다/)).toBeNull();
    expect((within(reloaded).getByLabelText(/메모/) as HTMLInputElement).value).toBe("");
    await user.type(within(reloaded).getByLabelText(/메모/), "확인 뒤 메모");
    await user.click(within(reloaded).getByRole("button", { name: "저장" }));
    await waitFor(() => expect(getMockWorkState().tasks[0]?.memo).toBe("확인 뒤 메모"));
    expect(getMockWorkState().tasks[0]?.title).toBe("남이 고친 제목");
    expect(getMockWorkState().tasks[0]?.version).toBe(3);
  });

  it("충돌 뒤 업무가 이미 없으면 창을 닫고 이유를 알린다", async () => {
    setMockWorkState({ tasks: [buildMockTask({ taskId: 62, title: "사라진 업무" })] });
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "업무 사라진 업무 열기" }));
    const dialog = await screen.findByRole("dialog");
    server.use(http.patch("/api/tasks/:taskId", () => mockErrors.versionConflict(5)));
    await user.click(within(dialog).getByRole("button", { name: "완료 처리" }));
    await within(dialog).findByRole("button", { name: "최신 내용 불러오기" });
    setMockWorkState({ tasks: [] });
    await user.click(within(dialog).getByRole("button", { name: "최신 내용 불러오기" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByText(/삭제되었거나 지금 보기 조건/)).not.toBeNull();
    await waitFor(() =>
      expect(document.activeElement?.textContent).toContain("삭제되었거나 지금 보기 조건"),
    );
  });

  it("읽기 전용 상태에서는 저장 버튼이 비활성이다", async () => {
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER", isReadOnly: true });
    expect(
      ((await screen.findByRole("button", { name: "+ 업무 만들기" })) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    void user;
  });
});

describe("업무 생성 응답이 유실됐을 때", () => {
  const UNKNOWN_COPY =
    /저장 결과를 확인하지 못했습니다\. 같은 내용을 다시 저장하기 전에 업무 목록에서/;

  async function fillAndSave(user: ReturnType<typeof userEvent.setup>) {
    const dialog = await openCreate(user);
    await user.type(within(dialog).getByLabelText(/제목/), "응답 유실 업무");
    await waitFor(() =>
      expect((within(dialog).getByLabelText(/담당자/) as HTMLSelectElement).value).not.toBe(""),
    );
    await user.click(within(dialog).getByRole("button", { name: "업무 생성" }));
    return dialog;
  }

  const lostResponses: Array<[string, () => Response]> = [
    ["연결 끊김", () => HttpResponse.error()],
    ["서버 오류 500", () => mockErrors.server()],
    ["서버 응답 불가 503", () => mockErrors.maintenance()],
    ["게이트웨이 시간 초과 504", () => errorResponse(504, "GATEWAY_TIMEOUT", "게이트웨이")],
    ["요청 시간 초과 408", () => errorResponse(408, "TEMPORARY_ERROR", "시간 초과")],
  ];

  it.each(lostResponses)(
    "%s이면 저장 여부를 먼저 확인하라는 안내를 한 번만 보이고 자동으로 다시 보내지 않는다",
    async (_name, respond) => {
      let posts = 0;
      server.use(
        http.post("/api/tasks", () => {
          posts += 1;
          return respond();
        }),
      );
      const user = userEvent.setup();
      renderOffice(<TaskListScreen />, { role: "OWNER" });
      const dialog = await fillAndSave(user);
      expect(await within(dialog).findByText(UNKNOWN_COPY)).not.toBeNull();
      // 자동 재전송이 있다면 대기 시간 안에 두 번째 요청이 나갔을 것이다.
      await new Promise((resolve) => setTimeout(resolve, 300));
      const create = within(dialog).getByRole("button", { name: "업무 생성" });
      expect(create.hasAttribute("disabled")).toBe(true);
      await user.click(create);
      expect(posts).toBe(1);
      expect(within(dialog).getAllByRole("alert")).toHaveLength(1);
      expect(screen.getAllByText(/저장 결과를 확인하지 못했습니다/)).toHaveLength(1);
      expect(document.body.textContent).not.toMatch(
        /Failed to fetch|서버에 연결하지 못했습니다|인터넷 연결/,
      );
      expect(getMockWorkState().tasks).toHaveLength(1);
    },
  );

  it("응답을 받지 못한 뒤에도 Enter를 누른 채 두는 반복 입력은 받지 않는다", async () => {
    server.use(http.post("/api/tasks", () => HttpResponse.error()));
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    const dialog = await fillAndSave(user);
    await within(dialog).findByText(UNKNOWN_COPY);
    const create = within(dialog).getByRole("button", { name: "업무 생성" });
    expect(fireEvent.keyDown(create, { key: "Enter", repeat: true })).toBe(false);
    expect(fireEvent.keyDown(create, { key: "Enter", repeat: false })).toBe(true);
  });

  it("변경 요청의 자동 재시도가 켜진 클라이언트에서도 업무 생성 요청은 한 번만 나간다", async () => {
    let posts = 0;
    server.use(
      http.post("/api/tasks", () => {
        posts += 1;
        return HttpResponse.error();
      }),
    );
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, {
      role: "OWNER",
      queryClient: new QueryClient({
        defaultOptions: {
          queries: { retry: false, networkMode: "always", refetchOnWindowFocus: false },
          mutations: { retry: 3, retryDelay: 1, networkMode: "always" },
        },
      }),
    });
    const dialog = await fillAndSave(user);
    await within(dialog).findByText(UNKNOWN_COPY);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(posts).toBe(1);
  });

  it("업무 목록 확인은 입력을 보존하고 재조회에 실패하면 재전송을 막는다", async () => {
    let posts = 0;
    server.use(
      http.post("/api/tasks", () => {
        posts += 1;
        // 서버는 업무를 만들었지만 응답이 끊긴 상황이다.
        setMockWorkState({
          tasks: [
            ...getMockWorkState().tasks,
            buildMockTask({ taskId: 777, title: "응답 유실 업무", assigneeMembershipId: 2 }),
          ],
        });
        return HttpResponse.error();
      }),
    );
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    const dialog = await fillAndSave(user);
    await within(dialog).findByText(UNKNOWN_COPY);
    const check = within(dialog).getByRole("link", { name: /업무 목록에서 확인하기/ });
    expect(check.getAttribute("href")).toBe("/tasks");
    expect(check.getAttribute("target")).toBe("_blank");
    const confirm = within(dialog).getByRole("button", { name: /변경이 반영되지/ });
    const create = within(dialog).getByRole("button", { name: "업무 생성" });
    server.use(
      http.get("/api/tasks", () => HttpResponse.json({}, { status: 403 }), { once: true }),
    );
    await user.click(check);
    await within(dialog).findByText(/최신 내용을 불러오지 못했습니다/);
    expect(confirm.hasAttribute("disabled")).toBe(true);
    expect(within(dialog).getByDisplayValue("응답 유실 업무")).not.toBeNull();
    await user.click(check);
    await waitFor(() => expect(confirm.hasAttribute("disabled")).toBe(false));
    expect(create.hasAttribute("disabled")).toBe(true);
    expect(await screen.findByText("응답 유실 업무")).not.toBeNull();
    expect(posts).toBe(1);
  });

  it("서버가 분명히 거절한 409에는 미확정 안내와 확인 버튼을 보이지 않는다", async () => {
    server.use(
      http.post("/api/tasks", () => errorResponse(409, "ASSIGNEE_NOT_ELIGIBLE", "담당자 불가")),
    );
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    const dialog = await fillAndSave(user);
    expect(await within(dialog).findByRole("alert")).not.toBeNull();
    expect(within(dialog).queryByText(/저장 결과를 확인하지 못했습니다/)).toBeNull();
    expect(within(dialog).queryByRole("link", { name: /업무 목록에서 확인하기/ })).toBeNull();
  });

  it("저장 버튼을 빠르게 두 번 눌러도 요청은 한 번만 나간다", async () => {
    let posts = 0;
    server.use(
      http.post("/api/tasks", async () => {
        posts += 1;
        await delay(150);
        return HttpResponse.error();
      }),
    );
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    const dialog = await openCreate(user);
    await user.type(within(dialog).getByLabelText(/제목/), "더블 클릭 업무");
    await waitFor(() =>
      expect((within(dialog).getByLabelText(/담당자/) as HTMLSelectElement).value).not.toBe(""),
    );
    await user.dblClick(within(dialog).getByRole("button", { name: "업무 생성" }));
    await within(dialog).findByText(UNKNOWN_COPY);
    expect(posts).toBe(1);
  });

  it("업무 수정은 버전을 함께 보내 재전송해도 중복되지 않으므로 생성용 안내를 쓰지 않는다", async () => {
    setMockWorkState({ tasks: [buildMockTask({ taskId: 9, title: "수정할 업무" })] });
    server.use(http.patch("/api/tasks/:taskId", () => HttpResponse.error()));
    const user = userEvent.setup();
    renderOffice(<TaskListScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "업무 수정할 업무 열기" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/메모/), "수정");
    await user.click(within(dialog).getByRole("button", { name: "저장" }));
    expect(await within(dialog).findByRole("alert")).not.toBeNull();
    expect(within(dialog).queryByRole("link", { name: /업무 목록에서 확인하기/ })).toBeNull();
  });
});
