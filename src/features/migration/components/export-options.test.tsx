// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { errorResponse, mockErrors } from "@/mocks/error-responses";
import { migrationState, resetMigrationState } from "@/mocks/handlers/migration";
import { resetSupportState, supportState } from "@/mocks/handlers/migration-support";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { ExportsScreen } from "./exports-screen";

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMigrationState();
  resetSupportState();
});

afterAll(() => stopServer());

function firstExport() {
  const first = supportState.exports[0];
  if (!first) throw new Error("모의 내보내기가 없습니다.");
  return first;
}

function failFirstExport(reason = "권한이 바뀌어 내보내기를 멈췄습니다.") {
  const first = firstExport();
  first.status = "FAILED";
  first.failureReason = reason;
  first.downloadUrl = null;
}

async function openFirstExport(user: ReturnType<typeof userEvent.setup>, name = "상태 보기") {
  await screen.findByRole("heading", { name: "내보내기 현황" });
  await user.click(await screen.findByRole("button", { name }));
}

describe("내보내기 현황과 추가 기능", () => {
  it("대표에게 마지막 날짜와 받을 수 있는 사람, 본인 확인, 보관 기간을 알린다", async () => {
    renderOffice(<ExportsScreen />, { role: "OWNER" });
    const overview = await screen.findByRole("region", { name: "내보내기 현황" });
    expect(within(overview).getByText("2026-11-10 08:00")).not.toBeNull();
    expect(within(overview).getByText(/그 내보내기를 만든 직원/)).not.toBeNull();
    expect(within(overview).getByText(/전체 자료를 만들거나 다시 만들 때/)).not.toBeNull();
    expect(within(overview).getByText(/만든 뒤 24시간/)).not.toBeNull();
  });

  it.each([400, 404])("서버가 요약에 %d로 답하면 추가 기능을 보이지 않는다", async (status) => {
    server.use(
      http.get("/api/exports/summary", () =>
        errorResponse(status, status === 400 ? "INVALID_REQUEST" : "RESOURCE_NOT_FOUND", "없음"),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<ExportsScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("radio", { name: "표 선택" }));
    await user.click(await screen.findByRole("button", { name: "내려받기 주소 받기" }));
    expect(await screen.findByRole("link", { name: "파일 내려받기" })).not.toBeNull();
    expect(screen.queryByRole("heading", { name: "내보내기 현황" })).toBeNull();
    expect(screen.queryByLabelText("시작일")).toBeNull();
    expect(screen.queryByRole("button", { name: "처리 기록 보기" })).toBeNull();
    expect(screen.queryByRole("button", { name: "다시 확인" })).toBeNull();
  });

  it("요약을 확인하지 못해도 기본 내보내기는 쓸 수 있고 다시 확인할 수 있다", async () => {
    server.use(http.get("/api/exports/summary", () => mockErrors.server(), { once: true }));
    const user = userEvent.setup();
    renderOffice(<ExportsScreen />, { role: "OWNER" });
    expect(await screen.findByText(/기본 내보내기는 그대로 쓸 수 있습니다/)).not.toBeNull();
    expect(await screen.findByRole("button", { name: "내보내기 만들기" })).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "다시 확인" }));
    expect(await screen.findByRole("heading", { name: "내보내기 현황" })).not.toBeNull();
  });

  it("고른 표와 등록일 기간을 보낸다", async () => {
    const user = userEvent.setup();
    renderOffice(<ExportsScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("radio", { name: "표 선택" }));
    await user.click(screen.getByRole("checkbox", { name: "고객" }));
    fireEvent.change(await screen.findByLabelText("시작일"), { target: { value: "2026-10-01" } });
    fireEvent.change(screen.getByLabelText("종료일"), { target: { value: "2026-10-31" } });
    await user.click(screen.getByRole("button", { name: "내보내기 만들기" }));
    await screen.findByText(/내보내기를 만들고 있습니다/);
    expect(firstExport()).toMatchObject({
      scope: "TABLES",
      tables: ["CUSTOMER"],
      from: "2026-10-01",
      to: "2026-10-31",
    });
    expect((await screen.findAllByText(/등록일 2026-10-01 ~ 2026-10-31/)).length).toBeGreaterThan(
      0,
    );
  });

  it("종료일이 시작일보다 앞서면 보내지 않는다", async () => {
    const user = userEvent.setup();
    renderOffice(<ExportsScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("radio", { name: "표 선택" }));
    await user.click(screen.getByRole("checkbox", { name: "고객" }));
    fireEvent.change(await screen.findByLabelText("시작일"), { target: { value: "2026-10-31" } });
    fireEvent.change(screen.getByLabelText("종료일"), { target: { value: "2026-10-01" } });
    await user.click(screen.getByRole("button", { name: "내보내기 만들기" }));
    expect(await screen.findByText(/종료일은 시작일과 같거나/)).not.toBeNull();
    expect(supportState.exports).toHaveLength(1);
  });

  it("만들기 결과를 알 수 없으면 실패로 단정하지 않는다", async () => {
    server.use(http.post("/api/exports", () => HttpResponse.error()));
    const user = userEvent.setup();
    renderOffice(<ExportsScreen />, { role: "OWNER" });
    await screen.findByRole("heading", { name: "내보내기 현황" });
    await user.click(await screen.findByRole("button", { name: "내보내기 만들기" }));
    expect(await screen.findByText(/만들어졌는지 확인하지 못했습니다/)).not.toBeNull();
  });

  it("만드는 중인 내보내기를 취소하고 같은 조건으로 다시 만든다", async () => {
    const user = userEvent.setup();
    renderOffice(<ExportsScreen />, { role: "OWNER" });
    await screen.findByRole("heading", { name: "내보내기 현황" });
    await user.click(await screen.findByRole("button", { name: "내보내기 만들기" }));
    await user.click(await screen.findByRole("button", { name: "만들기 취소" }));
    expect(await screen.findByText(/내보내기를 취소했습니다/)).not.toBeNull();
    expect(firstExport().status).toBe("CANCELLED");
    await user.click(screen.getByRole("button", { name: "같은 조건으로 다시 만들기" }));
    expect(await screen.findByText(/내보내기를 만들고 있습니다/)).not.toBeNull();
    expect(supportState.exports).toHaveLength(3);
    expect(firstExport()).toMatchObject({ scope: "FULL", status: "PENDING" });
  });

  it("이미 끝난 내보내기를 취소하면 취소되지 않았다고 알린다", async () => {
    server.use(
      http.post("/api/exports/:exportId/cancel", () =>
        errorResponse(409, "INVALID_TRANSITION", "현재 상태에서는 처리할 수 없습니다."),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<ExportsScreen />, { role: "OWNER" });
    await screen.findByRole("heading", { name: "내보내기 현황" });
    await user.click(await screen.findByRole("button", { name: "내보내기 만들기" }));
    await user.click(await screen.findByRole("button", { name: "만들기 취소" }));
    expect(await screen.findByText(/이미 끝난 내보내기라 취소하지 않았습니다/)).not.toBeNull();
  });

  it("실패 이유를 이력과 상태에 보여주고 다시 만들 수 있다", async () => {
    failFirstExport();
    const user = userEvent.setup();
    renderOffice(<ExportsScreen />, { role: "OWNER" });
    await openFirstExport(user);
    await waitFor(() =>
      expect(screen.getAllByText("권한이 바뀌어 내보내기를 멈췄습니다.")).toHaveLength(2),
    );
    await user.click(await screen.findByRole("button", { name: "같은 조건으로 다시 만들기" }));
    expect(await screen.findByText(/내보내기를 만들고 있습니다/)).not.toBeNull();
    expect(firstExport()).toMatchObject({ scope: "TABLES", tables: ["CUSTOMER"] });
  });

  it("다시 만들기 응답이 끊기면 결과를 모른다고 알리고 다시 누를 수 있다", async () => {
    failFirstExport();
    server.use(
      http.post("/api/exports/:exportId/retry", () => HttpResponse.error(), { once: true }),
    );
    const user = userEvent.setup();
    renderOffice(<ExportsScreen />, { role: "OWNER" });
    await openFirstExport(user);
    const retry = await screen.findByRole("button", { name: "같은 조건으로 다시 만들기" });
    await user.click(retry);
    expect(await screen.findByText(/다시 만들기가 시작됐는지 확인하지 못했습니다/)).not.toBeNull();
    // 두 번 누름을 막는 짧은 잠금이 풀린 뒤의 입력이 받아들여진다.
    await waitFor(
      () => {
        fireEvent.click(retry);
        expect(supportState.exports).toHaveLength(2);
      },
      { timeout: 3000 },
    );
  });

  it("전체 자료를 다시 만들 때 본인 확인이 끝나지 않았으면 안내한다", async () => {
    failFirstExport();
    firstExport().scope = "FULL";
    supportState.stepUpValid = false;
    const user = userEvent.setup();
    renderOffice(<ExportsScreen />, { role: "OWNER" });
    await openFirstExport(user);
    await user.click(await screen.findByRole("button", { name: "같은 조건으로 다시 만들기" }));
    // 정기 내보내기 설명에도 본인 확인이라는 말이 있어 거절 안내 문장으로 찾는다.
    expect(
      await screen.findByText("본인 확인이 필요합니다. 확인 후 이어서 진행해 주세요."),
    ).not.toBeNull();
    expect(supportState.exports).toHaveLength(1);
  });

  it("대표는 누가 요청했는지 처리 기록을 볼 수 있다", async () => {
    const user = userEvent.setup();
    renderOffice(<ExportsScreen />, { role: "OWNER" });
    await openFirstExport(user, "내려받기 주소 받기");
    await user.click(await screen.findByRole("button", { name: "처리 기록 보기" }));
    const list = await screen.findByRole("list", { name: "처리 기록" });
    expect(within(list).getByText("내보내기 요청")).not.toBeNull();
    expect(await within(list).findByText("김대표")).not.toBeNull();
    expect(within(list).getByText("자동 처리")).not.toBeNull();
  });

  it("직원에게는 본인 기준 안내만 보이고 처리 기록과 본인 확인 안내는 보이지 않는다", async () => {
    migrationState.callerRole = "AGENT";
    const user = userEvent.setup();
    renderOffice(<ExportsScreen />, { role: "AGENT" });
    const overview = await screen.findByRole("region", { name: "내보내기 현황" });
    expect(within(overview).getByText("본인과 대표")).not.toBeNull();
    expect(within(overview).queryByText("본인 확인")).toBeNull();
    await user.click(await screen.findByRole("button", { name: "내려받기 주소 받기" }));
    await screen.findByRole("link", { name: "파일 내려받기" });
    expect(screen.queryByRole("button", { name: "처리 기록 보기" })).toBeNull();
  });

  it("중개보조원에게는 요약을 묻지 않는다", async () => {
    let calls = 0;
    server.use(
      http.get("/api/exports/summary", () => {
        calls += 1;
        return mockErrors.forbidden();
      }),
    );
    renderOffice(<ExportsScreen />, { role: "DEPUTY" });
    expect(await screen.findByText("접근 권한이 없습니다")).not.toBeNull();
    expect(calls).toBe(0);
  });

  it("파일 주소를 브라우저 저장소와 화면 주소에 남기지 않는다", async () => {
    const user = userEvent.setup();
    renderOffice(<ExportsScreen />, { role: "OWNER" });
    await openFirstExport(user, "내려받기 주소 받기");
    await screen.findByRole("link", { name: "파일 내려받기" });
    const stored = JSON.stringify({ ...window.localStorage, ...window.sessionStorage });
    expect(stored).not.toContain("files.example.test");
    expect(window.location.href).not.toContain("files.example.test");
  });
});
