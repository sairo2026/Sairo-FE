// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { OpsAccessGate } from "@/features/auth/components/ops-access-gate";
import { operatorQueryKey } from "@/features/auth/hooks/use-auth-context";
import { errorResponse, mockErrors } from "@/mocks/error-responses";
import { resetMockOperators, setMockOperatorRepresentative } from "@/mocks/handlers/ops-operators";
import {
  markMockStepUp,
  resetMockOpsSession,
  setMockOperator,
  setMockOperatorRoles,
} from "@/mocks/handlers/ops-session";
import { server, startMockServer } from "@/mocks/server";
import { setStepUpHandler } from "@/shared/api/auth-events";
import { apiFetch } from "@/shared/api/client";
import { createQueryClient } from "@/shared/api/query-client";
import { forgetConfirmedSessionPrincipalInTab } from "@/shared/session/session-principal";
import { OpsSessionProvider } from "../model/ops-session";
import type { OpsRole } from "../model/roles";
import { OperatorListScreen } from "./operator-list";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/ops/operators",
  useSearchParams: () => new URLSearchParams(),
}));

let stopServer: () => void;
beforeAll(() => {
  stopServer = startMockServer();
});
afterEach(() => {
  cleanup();
  setStepUpHandler(null);
  server.resetHandlers();
  resetMockOpsSession();
  resetMockOperators();
});
afterAll(() => stopServer());

function renderList(roles: OpsRole[] = ["SECURITY_ADMIN"]) {
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <OpsSessionProvider value={{ operatorId: 1, name: "운영 김사이", roles }}>
        <OperatorListScreen />
      </OpsSessionProvider>
    </QueryClientProvider>,
  );
}

async function loaded() {
  await screen.findByText("박지원");
}

function rowOf(name: string): HTMLElement {
  const row = screen.getByText(name).closest("tr");
  if (!row) throw new Error("행을 찾을 수 없습니다.");
  return row;
}

describe("운영자 목록", () => {
  it("로딩 뒤 이름과 상태와 역할을 보인다", async () => {
    renderList();
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
    await loaded();
    expect(within(rowOf("박지원")).getByText("개인정보담당")).toBeTruthy();
    expect(within(rowOf("이퇴사")).getByText("비활성")).toBeTruthy();
    expect(within(rowOf("최보안")).getByText("활성")).toBeTruthy();
  });

  it("5분 이내 재인증이 필요하다는 안내와 이동 링크를 보인다", async () => {
    renderList();
    await loaded();
    expect(screen.getByText(/모두 5분 이내 재인증이 필요하고/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "운영자 초대 관리" }).getAttribute("href")).toBe(
      "/ops/operators/invitations",
    );
    expect(screen.getByRole("link", { name: "감사 이력" }).getAttribute("href")).toBe(
      "/ops/audit-log",
    );
  });

  it("보안관리자가 아니면 접근 불가 안내를 보인다", () => {
    renderList(["OPS"]);
    expect(screen.getByRole("alert").textContent).toContain("보안관리자");
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("본인 계정에는 표시 이름 변경만 보이고 다른 계정은 기존 관리 동작을 유지한다", async () => {
    renderList();
    await loaded();
    const own = within(rowOf("운영 김사이"));
    const other = within(rowOf("박지원"));
    expect(own.queryByRole("button", { name: /비활성화|역할 지정/ })).toBeNull();
    expect(own.getByText("본인 계정")).toBeTruthy();
    expect(own.getByRole("button", { name: "표시 이름 변경" })).toBeTruthy();
    expect(other.queryByRole("button", { name: "표시 이름 변경" })).toBeNull();
    expect(other.getByRole("button", { name: "박지원 역할 지정" })).toBeTruthy();
    expect(other.getByRole("button", { name: "박지원 비활성화" })).toBeTruthy();
  });

  it("서버 오류는 안내하고 다시 시도하면 불러온다", async () => {
    const user = userEvent.setup();
    let fail = true;
    server.use(http.get("/api/ops/operators", () => (fail ? mockErrors.server() : undefined)));
    renderList();
    expect(await screen.findByText(/서버에서 요청을 처리하지 못했습니다/)).toBeTruthy();
    fail = false;
    await user.click(screen.getByRole("button", { name: "다시 시도" }));
    await loaded();
  });

  it("운영자가 없으면 빈 목록 안내를 보인다", async () => {
    server.use(
      http.get("/api/ops/operators", () =>
        HttpResponse.json({ items: [], page: 0, size: 25, totalElements: 0 }),
      ),
    );
    renderList();
    expect(await screen.findByText("등록된 운영자가 없습니다.")).toBeTruthy();
  });

  it("요청 한도를 넘으면 안내한다", async () => {
    server.use(http.get("/api/ops/operators", () => mockErrors.rateLimited(10)));
    renderList();
    expect(await screen.findByText(/요청이 너무 많습니다/)).toBeTruthy();
  });

  it("서버가 403을 돌려주면 권한 안내를 보인다", async () => {
    server.use(http.get("/api/ops/operators", () => mockErrors.forbidden()));
    renderList();
    expect(await screen.findByText("이 처리를 할 수 있는 운영 역할이 아닙니다.")).toBeTruthy();
  });
});

describe("본인 표시 이름 변경", () => {
  const path = "/api/ops/operators/me/display-name";

  async function openDisplayName(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole("button", { name: "표시 이름 변경" }));
    return within(screen.getByRole("dialog", { name: "내 표시 이름 변경" }));
  }

  it("세션이 만료되어 401이 오면 저장되지 않았음을 알리고 다시 로그인하도록 안내한다", async () => {
    const user = userEvent.setup();
    server.use(http.post(path, () => mockErrors.unauthenticated()));
    render(
      <QueryClientProvider client={createQueryClient()}>
        <OpsAccessGate>
          <OperatorListScreen />
        </OpsAccessGate>
      </QueryClientProvider>,
    );
    const dialog = await openDisplayName(user);
    fireEvent.change(dialog.getByRole("textbox", { name: "표시 이름" }), {
      target: { value: "김태환" },
    });
    await user.click(dialog.getByRole("textbox", { name: "표시 이름" }));
    await user.keyboard("{Enter}");

    expect(await screen.findByText(/운영자 로그인이 만료되었습니다/)).toBeTruthy();
    expect(screen.getByRole("dialog", { name: "내 표시 이름 변경" })).toBeTruthy();
  });

  it("재인증 후 이름만 전송하고 목록과 현재 운영자 정보를 다시 불러온다", async () => {
    const user = userEvent.setup();
    const requests: unknown[] = [];
    const sequence: string[] = [];
    const confirm = vi.fn(async () => {
      sequence.push("재인증");
      markMockStepUp();
      return true;
    });
    setStepUpHandler(confirm);
    // 서버(BE #609)는 표시 이름 변경에 재인증을 요구하지 않지만, 요구하는 응답이 오면 재인증 뒤 한 번 다시 보낸다.
    let attempts = 0;
    server.use(
      http.get("/api/ops/me", ({ request }) => {
        sequence.push(`현재 운영자 ${request.cache}`);
      }),
      http.post(path, async ({ request }) => {
        sequence.push("이름 변경");
        requests.push(await request.clone().json());
        attempts += 1;
        if (attempts === 1) return mockErrors.stepUpRequired();
      }),
    );
    const client = createQueryClient();
    render(
      <QueryClientProvider client={client}>
        <OpsAccessGate>
          <OperatorListScreen />
        </OpsAccessGate>
      </QueryClientProvider>,
    );
    const dialog = await openDisplayName(user);
    sequence.length = 0;
    expect(dialog.getByText(/재인증 없이 저장/)).toBeTruthy();
    const name = `🟣${"가".repeat(49)}`;
    fireEvent.change(dialog.getByRole("textbox", { name: "표시 이름" }), {
      target: { value: `　${name}　` },
    });
    await user.click(dialog.getByRole("textbox", { name: "표시 이름" }));
    await user.keyboard("{Enter}");

    expect(await screen.findByRole("status")).toHaveProperty(
      "textContent",
      "표시 이름을 변경했습니다.",
    );
    expect(confirm).toHaveBeenCalledOnce();
    expect(requests).toEqual([{ name }, { name }]);
    expect(sequence).toEqual([
      "현재 운영자 no-store",
      "이름 변경",
      "재인증",
      "현재 운영자 no-store",
      "이름 변경",
      "현재 운영자 no-store",
    ]);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText("운영 김사이")).toBeNull();
    expect(within(rowOf(name)).getByText("본인 계정")).toBeTruthy();
    expect(rowOf("박지원")).toBeTruthy();
    expect(client.getQueryData(operatorQueryKey)).toMatchObject({ operatorId: 1, name });
  });

  it.each([
    ["　", "표시 이름을 입력해 주세요."],
    ["가".repeat(51), "표시 이름은 50자 이하로 입력해 주세요."],
    ["<b>이름</b>", "HTML은 입력할 수 없습니다."],
  ])("비어 있거나 허용되지 않는 이름을 요청 전에 막는다 (%s)", async (value, message) => {
    const user = userEvent.setup();
    const send = vi.fn(() => mockErrors.server());
    server.use(http.post(path, send));
    renderList();
    const dialog = await openDisplayName(user);
    const field = dialog.getByRole("textbox", { name: "표시 이름" });
    fireEvent.change(field, { target: { value } });
    await user.click(dialog.getByRole("button", { name: "저장" }));
    expect(dialog.getByRole("alert").textContent).toBe(message);
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(send).not.toHaveBeenCalled();
  });

  it("재인증 없이 저장되면 확인 코드를 묻지 않고 실제 저장 응답의 이름을 목록에 반영한다", async () => {
    const user = userEvent.setup();
    const confirm = vi.fn(async () => true);
    setStepUpHandler(confirm);
    renderList();
    const dialog = await openDisplayName(user);
    await user.type(dialog.getByRole("textbox", { name: "표시 이름" }), "김사이 운영");
    await user.click(dialog.getByRole("button", { name: "저장" }));
    expect(await screen.findByRole("status")).toHaveProperty(
      "textContent",
      "표시 이름을 변경했습니다.",
    );
    expect(confirm).not.toHaveBeenCalled();
    expect(within(await waitFor(() => rowOf("김사이 운영"))).getByText("본인 계정")).toBeTruthy();
  });

  it("본인 확인 중 로그인이 바뀌면 이전 운영자의 늦은 응답으로 이름을 보내지 않는다", async () => {
    const user = userEvent.setup();
    const sent = vi.fn();
    server.use(
      http.get("/api/ops/me", () => {
        forgetConfirmedSessionPrincipalInTab("operator");
        return undefined;
      }),
      http.post(path, () => {
        sent();
        return undefined;
      }),
    );
    renderList();
    const dialog = await openDisplayName(user);
    await user.type(dialog.getByRole("textbox", { name: "표시 이름" }), "김사이 운영");
    await user.click(dialog.getByRole("button", { name: "저장" }));
    expect(await dialog.findByRole("alert")).toBeTruthy();
    expect(sent).not.toHaveBeenCalled();
    expect(rowOf("운영 김사이")).toBeTruthy();
  });

  it("서버 오류로 저장되지 않으면 성공으로 표시하지 않는다", async () => {
    const user = userEvent.setup();
    server.use(http.post(path, () => mockErrors.server()));
    renderList();
    const dialog = await openDisplayName(user);
    await user.type(dialog.getByRole("textbox", { name: "표시 이름" }), "김사이 운영");
    await user.click(dialog.getByRole("button", { name: "저장" }));
    expect((await dialog.findByRole("alert")).textContent).toContain(
      "서버에서 요청을 처리하지 못했습니다",
    );
    expect(screen.queryByText("표시 이름을 변경했습니다.")).toBeNull();
    expect(rowOf("운영 김사이")).toBeTruthy();
  });

  it("재인증을 취소하면 입력을 유지하고 성공을 표시하지 않는다", async () => {
    const user = userEvent.setup();
    setStepUpHandler(async () => false);
    server.use(http.post(path, () => mockErrors.stepUpRequired()));
    renderList();
    const dialog = await openDisplayName(user);
    const name = dialog.getByRole<HTMLInputElement>("textbox", { name: "표시 이름" });
    await user.type(name, "시험 운영");
    await user.click(dialog.getByRole("button", { name: "저장" }));
    expect((await dialog.findByRole("alert")).textContent).toContain("본인 확인이 필요합니다");
    expect(name.value).toBe("시험 운영");
    expect(rowOf("운영 김사이")).toBeTruthy();
  });

  it("보안관리자가 아니면 표시 이름 변경이 보이지 않고 서버도 요청을 거절한다", async () => {
    setMockOperatorRoles(["OPS"]);
    markMockStepUp();
    renderList(["OPS"]);
    expect(screen.queryByRole("button", { name: "표시 이름 변경" })).toBeNull();
    await expect(
      apiFetch(path, { method: "POST", body: { name: "시험 운영" } }),
    ).rejects.toMatchObject({
      status: 403,
      code: "FORBIDDEN",
    });
  });

  it("같은 이름을 다시 저장하면 성공 응답을 받고 감사 기록은 추가되지 않는다", async () => {
    markMockStepUp();
    await expect(
      apiFetch(path, { method: "POST", body: { name: " 운영 김사이 " } }),
    ).resolves.toMatchObject({ operatorId: 1, name: "운영 김사이" });
    await expect(
      apiFetch("/api/ops/audit-log?actionType=OPERATOR_DISPLAY_NAME_CHANGED"),
    ).resolves.toMatchObject({ items: [] });
  });

  it.each([
    ["저장 전", 0],
    ["재인증 중", 1],
  ])("%s 계정이 변경되면 새 계정에 이름 변경을 전송하지 않는다", async (_, expectedAttempts) => {
    const user = userEvent.setup();
    const next = { operatorId: 3, name: "최보안", roles: ["SECURITY_ADMIN"] };
    const send = vi.fn(() => mockErrors.stepUpRequired());
    server.use(http.post(path, send));
    setStepUpHandler(async () => {
      setMockOperator(next);
      return true;
    });
    render(
      <QueryClientProvider client={createQueryClient()}>
        <OpsAccessGate>
          <OperatorListScreen />
        </OpsAccessGate>
      </QueryClientProvider>,
    );
    const dialog = await openDisplayName(user);
    const name = dialog.getByRole("textbox", { name: "표시 이름" });
    await user.type(name, "이전 세션 입력");
    if (expectedAttempts === 0) setMockOperator(next);
    await user.click(dialog.getByRole("button", { name: "저장" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await screen.findByRole("button", { name: "표시 이름 변경" });
    expect(within(rowOf("최보안")).getByText("본인 계정")).toBeTruthy();
    expect(send).toHaveBeenCalledTimes(expectedAttempts);
  });

  it("운영자 세션이 바뀌면 이전 폼과 입력을 폐기한다", async () => {
    const user = userEvent.setup();
    const client = createQueryClient();
    const current = { operatorId: 1, name: "운영 김사이", roles: ["SECURITY_ADMIN"] as OpsRole[] };
    const next = { ...current, operatorId: 3, name: "최보안" };
    const renderSession = (session: typeof current) => (
      <QueryClientProvider client={client}>
        <OpsSessionProvider value={session}>
          <OperatorListScreen />
        </OpsSessionProvider>
      </QueryClientProvider>
    );
    const view = render(renderSession(current));
    const previous = await openDisplayName(user);
    await user.type(previous.getByRole("textbox", { name: "표시 이름" }), "이전 세션 입력");
    setMockOperator(next);
    view.rerender(renderSession(next));
    expect(screen.queryByRole("dialog")).toBeNull();
    const dialog = await openDisplayName(user);
    expect(dialog.getByRole<HTMLInputElement>("textbox", { name: "표시 이름" }).value).toBe("");
    expect(within(rowOf("최보안")).getByText("본인 계정")).toBeTruthy();
  });
});

describe("역할 지정", () => {
  async function openRoles(user: ReturnType<typeof userEvent.setup>, name: string) {
    await loaded();
    await user.click(screen.getByRole("button", { name: `${name} 역할 지정` }));
    return screen.getByRole("dialog");
  }

  it("현재 역할이 선택된 채 열리고 재인증 안내를 보인다", async () => {
    const user = userEvent.setup();
    renderList();
    const dialog = await openRoles(user, "박지원");
    expect((within(dialog).getByLabelText("개인정보담당") as HTMLInputElement).checked).toBe(true);
    expect((within(dialog).getByLabelText("결제담당") as HTMLInputElement).checked).toBe(false);
    expect(within(dialog).getAllByRole("checkbox")).toHaveLength(8);
    expect(dialog.textContent).toContain("5분 이내 재인증");
  });

  it("역할을 바꿔 저장하면 목록에 반영된다", async () => {
    const user = userEvent.setup();
    markMockStepUp();
    renderList();
    const dialog = await openRoles(user, "박지원");
    await user.click(within(dialog).getByLabelText("결제담당"));
    await user.click(within(dialog).getByRole("button", { name: "역할 저장" }));
    expect(await screen.findByText("박지원 역할을 저장했습니다.")).toBeTruthy();
    await waitFor(() => expect(within(rowOf("박지원")).getByText("결제담당")).toBeTruthy());
  });

  it("역할이 하나도 없으면 요청 없이 안내한다", async () => {
    const user = userEvent.setup();
    const spy = vi.fn();
    server.use(http.post("/api/ops/operators/:id/roles", () => spy()));
    renderList();
    const dialog = await openRoles(user, "박지원");
    await user.click(within(dialog).getByLabelText("개인정보담당"));
    await user.click(within(dialog).getByRole("button", { name: "역할 저장" }));
    expect(await within(dialog).findByText("역할을 하나 이상 선택해 주세요.")).toBeTruthy();
    expect(spy).not.toHaveBeenCalled();
  });

  it("재인증이 없으면 저장하지 못하고 안내한다", async () => {
    const user = userEvent.setup();
    renderList();
    const dialog = await openRoles(user, "박지원");
    await user.click(within(dialog).getByRole("button", { name: "역할 저장" }));
    expect(
      await within(dialog).findByText(
        "중요한 작업이라 본인 확인이 필요합니다. 확인을 마친 뒤 이어서 진행해 주세요.",
      ),
    ).toBeTruthy();
  });

  it("역할 회수 중 서버가 마지막 보안관리자로 판단하면 안내한다", async () => {
    const user = userEvent.setup();
    markMockStepUp();
    server.use(
      http.post("/api/ops/operators/3/roles", () =>
        errorResponse(409, "LAST_SECURITY_ADMIN", "마지막"),
      ),
    );
    renderList();
    const dialog = await openRoles(user, "최보안");
    await user.click(within(dialog).getByLabelText("보안관리자"));
    await user.click(within(dialog).getByLabelText("운영담당"));
    await user.click(within(dialog).getByRole("button", { name: "역할 저장" }));
    expect(
      await within(dialog).findByText(/마지막 활성 보안관리자의 역할은 회수하거나/),
    ).toBeTruthy();
  });

  it("본인 역할 변경을 서버가 거절한다", async () => {
    markMockStepUp();
    await expect(
      apiFetch("/api/ops/operators/1/roles", {
        method: "POST",
        body: { roles: ["SECURITY_ADMIN"] },
      }),
    ).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
  });

  it("서버 검증 실패와 404를 안내한다", async () => {
    const user = userEvent.setup();
    markMockStepUp();
    server.use(http.post("/api/ops/operators/:id/roles", () => mockErrors.notFound()));
    renderList();
    const dialog = await openRoles(user, "박지원");
    await user.click(within(dialog).getByRole("button", { name: "역할 저장" }));
    expect(await within(dialog).findByText("대상을 찾을 수 없습니다.")).toBeTruthy();
  });

  it("취소하면 대화상자가 닫힌다", async () => {
    const user = userEvent.setup();
    renderList();
    const dialog = await openRoles(user, "박지원");
    await user.click(within(dialog).getByRole("button", { name: "취소" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("비활성화와 재활성화", () => {
  it("비활성화는 사유가 있어야 하고 종료한 세션 수와 무효화한 승인 수를 안내한다", async () => {
    const user = userEvent.setup();
    markMockStepUp();
    renderList();
    await loaded();
    await user.click(screen.getByRole("button", { name: "박지원 비활성화" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog.textContent).toContain("5분 이내 재인증");
    const submit = within(dialog).getByRole("button", { name: "비활성화" });
    expect(submit.getAttribute("aria-disabled")).toBe("true");
    await user.type(within(dialog).getByLabelText("비활성화 사유"), "부서 이동");
    await user.click(submit);
    expect(await screen.findByText(/종료한 세션 2개, 무효화한 미실행 승인 3건입니다/)).toBeTruthy();
    await waitFor(() => expect(within(rowOf("박지원")).getByText("비활성")).toBeTruthy());
    expect(within(rowOf("박지원")).getByRole("button", { name: "박지원 재활성화" })).toBeTruthy();
  });

  it("재인증이 없으면 비활성화하지 못하고 안내한다", async () => {
    const user = userEvent.setup();
    renderList();
    await loaded();
    await user.click(screen.getByRole("button", { name: "박지원 비활성화" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText("비활성화 사유"), "사유");
    await user.click(within(dialog).getByRole("button", { name: "비활성화" }));
    expect(
      await within(dialog).findByText(
        "중요한 작업이라 본인 확인이 필요합니다. 확인을 마친 뒤 이어서 진행해 주세요.",
      ),
    ).toBeTruthy();
  });

  it("마지막 보안관리자를 비활성화하려 하면 안내한다", async () => {
    const user = userEvent.setup();
    server.use(
      http.post("/api/ops/operators/:id/disable", () =>
        errorResponse(409, "LAST_SECURITY_ADMIN", "마지막"),
      ),
    );
    renderList();
    await loaded();
    await user.click(screen.getByRole("button", { name: "최보안 비활성화" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText("비활성화 사유"), "사유");
    await user.click(within(dialog).getByRole("button", { name: "비활성화" }));
    expect(
      await within(dialog).findByText(/마지막 활성 보안관리자의 역할은 회수할 수 없습니다/),
    ).toBeTruthy();
  });

  it("재활성화는 사유 없이 확인만으로 처리한다", async () => {
    const user = userEvent.setup();
    markMockStepUp();
    renderList();
    await loaded();
    await user.click(screen.getByRole("button", { name: "이퇴사 재활성화" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).queryByRole("textbox")).toBeNull();
    expect(dialog.textContent).toContain("5분 이내 재인증");
    await user.click(within(dialog).getByRole("button", { name: "재활성화" }));
    expect(await screen.findByText("이퇴사 계정을 다시 활성화했습니다.")).toBeTruthy();
    await waitFor(() => expect(within(rowOf("이퇴사")).getByText("활성")).toBeTruthy());
  });

  it("재활성화에 재인증이 없으면 안내한다", async () => {
    const user = userEvent.setup();
    renderList();
    await loaded();
    await user.click(screen.getByRole("button", { name: "이퇴사 재활성화" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "재활성화" }));
    expect(
      await screen.findByText(
        "중요한 작업이라 본인 확인이 필요합니다. 확인을 마친 뒤 이어서 진행해 주세요.",
      ),
    ).toBeTruthy();
  });

  it("이미 활성인 계정을 재활성화하면 상태 전이 오류를 안내한다", async () => {
    const user = userEvent.setup();
    server.use(
      http.post("/api/ops/operators/:id/enable", () =>
        errorResponse(409, "INVALID_TRANSITION", "활성"),
      ),
    );
    renderList();
    await loaded();
    await user.click(screen.getByRole("button", { name: "이퇴사 재활성화" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "재활성화" }));
    expect(await screen.findByText(/지금 상태에서는 할 수 없는 처리/)).toBeTruthy();
  });
});

describe("대표 지정과 회수", () => {
  const REP_ROLES: OpsRole[] = ["SECURITY_ADMIN", "REPRESENTATIVE"];

  it("대표가 아닌 보안관리자에게는 대표 지정·회수 버튼이 없다", async () => {
    renderList();
    await loaded();
    expect(screen.queryByRole("button", { name: /대표 지정|대표 회수/ })).toBeNull();
  });

  it("대표는 사유와 재인증 뒤 다른 운영자를 대표로 지정하고 실제 응답의 결과를 안내한다", async () => {
    const user = userEvent.setup();
    setMockOperatorRoles(REP_ROLES);
    setStepUpHandler(async () => {
      markMockStepUp();
      return true;
    });
    let sent: unknown = null;
    server.use(
      http.post("/api/ops/operators/:id/representative", async ({ request }) => {
        sent = await request.clone().json();
        return undefined;
      }),
    );
    renderList(REP_ROLES);
    await loaded();
    await user.click(screen.getByRole("button", { name: "박지원 대표 지정" }));
    const dialog = screen.getByRole("dialog", { name: "박지원 대표 지정" });
    expect(dialog.textContent).toContain("두 운영자 규칙");
    const submit = within(dialog).getByRole("button", { name: "대표 지정" });
    expect(submit.getAttribute("aria-disabled")).toBe("true");
    await user.type(within(dialog).getByLabelText("지정 사유"), "공동 대표 선임");
    await user.click(submit);
    expect(await screen.findByText(/박지원 계정을 대표로 지정했습니다/)).toBeTruthy();
    expect(screen.getByText(/지금 활성 대표 1명입니다/)).toBeTruthy();
    expect(sent).toEqual({ reason: "공동 대표 선임" });
    expect(
      await within(rowOf("박지원")).findByRole("button", { name: "박지원 대표 회수" }),
    ).toBeTruthy();
  });

  it("마지막 활성 대표는 회수하지 못하고 서버 거절 사유를 대화상자에 남긴다", async () => {
    const user = userEvent.setup();
    setMockOperatorRoles(REP_ROLES);
    setMockOperatorRepresentative(2, true);
    markMockStepUp();
    renderList(REP_ROLES);
    await loaded();
    await user.click(await screen.findByRole("button", { name: "박지원 대표 회수" }));
    const dialog = screen.getByRole("dialog", { name: "박지원 대표 회수" });
    await user.type(within(dialog).getByLabelText("회수 사유"), "퇴임");
    await user.click(within(dialog).getByRole("button", { name: "대표 회수" }));
    expect(
      await within(dialog).findByText(/마지막 활성 대표는 회수하거나 비활성화할 수 없습니다/),
    ).toBeTruthy();
    expect(screen.queryByText(/대표에서 회수했습니다/)).toBeNull();
  });

  it("대표가 본인 대표 권한을 회수할 때 본인 세션이 끝날 수 있다고 경고하고 다시 로그인을 안내한다", async () => {
    const user = userEvent.setup();
    setMockOperatorRoles(REP_ROLES);
    setMockOperatorRepresentative(1, true);
    setMockOperatorRepresentative(2, true);
    markMockStepUp();
    renderList(REP_ROLES);
    await loaded();
    await user.click(await screen.findByRole("button", { name: "운영 김사이 대표 회수" }));
    const dialog = screen.getByRole("dialog", { name: "운영 김사이 대표 회수" });
    expect(dialog.textContent).toContain("본인 세션을 포함해 모든 세션과 신뢰 기기가 끝나");
    await user.type(within(dialog).getByLabelText("회수 사유"), "대표 교체");
    await user.click(within(dialog).getByRole("button", { name: "대표 회수" }));
    expect(await screen.findByText(/본인 세션도 끝났을 수 있으니/)).toBeTruthy();
  });

  it("다른 운영자 대표를 회수할 때는 본인 세션 경고를 보이지 않는다", async () => {
    const user = userEvent.setup();
    setMockOperatorRoles(REP_ROLES);
    setMockOperatorRepresentative(2, true);
    renderList(REP_ROLES);
    await loaded();
    await user.click(await screen.findByRole("button", { name: "박지원 대표 회수" }));
    expect(screen.getByRole("dialog").textContent).not.toContain("본인 세션");
  });

  it("재인증을 마치지 못하면 대표로 지정하지 않는다", async () => {
    const user = userEvent.setup();
    setMockOperatorRoles(REP_ROLES);
    setStepUpHandler(async () => false);
    renderList(REP_ROLES);
    await loaded();
    await user.click(screen.getByRole("button", { name: "박지원 대표 지정" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText("지정 사유"), "공동 대표 선임");
    await user.click(within(dialog).getByRole("button", { name: "대표 지정" }));
    expect(await within(dialog).findByText(/본인 확인이 필요합니다/)).toBeTruthy();
    expect(screen.queryByText(/대표로 지정했습니다/)).toBeNull();
  });

  it("역할 지정으로 대표 권한을 보내지 않고 서버가 거절하면 대표 지정 기능을 안내한다", async () => {
    const user = userEvent.setup();
    markMockStepUp();
    // 대상이 이미 대표여도 역할 지정 요청에는 대표 권한을 싣지 않는다.
    setMockOperatorRepresentative(2, true);
    const sent: string[][] = [];
    server.use(
      http.post("/api/ops/operators/2/roles", async ({ request }) => {
        sent.push(((await request.clone().json()) as { roles: string[] }).roles);
        return errorResponse(409, "REPRESENTATIVE_ROLE_NOT_ASSIGNABLE", "x");
      }),
    );
    renderList();
    await loaded();
    await user.click(screen.getByRole("button", { name: "박지원 역할 지정" }));
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByLabelText("결제담당"));
    await user.click(within(dialog).getByRole("button", { name: "역할 저장" }));
    expect(
      await within(dialog).findByText(/대표 권한은 역할 지정으로 줄 수 없습니다/),
    ).toBeTruthy();
    expect(sent).toHaveLength(1);
    expect([...(sent[0] ?? [])].sort()).toEqual(["BILLING", "PRIVACY"]);
  });
});
