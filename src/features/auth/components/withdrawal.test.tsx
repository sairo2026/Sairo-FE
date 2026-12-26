// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  MOCK_WITHDRAWAL_PREVIEW,
  isMockWithdrawn,
  resetMockAccountState,
  setMockWithdrawalPreview,
} from "@/mocks/handlers/account";
import { errorResponse, mockErrors } from "@/mocks/error-responses";
import { server, startMockServer } from "@/mocks/server";
import { renderWithQuery } from "./test-utils";
import { WithdrawalScreen } from "./withdrawal-screen";
import { describeRetentionPeriod } from "../model/withdrawal-copy";
import { getWithdrawalLock, resetWithdrawalLock } from "../model/withdrawal-lock";

const navigation = vi.hoisted(() => ({ replace: vi.fn(), back: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: navigation.replace, back: navigation.back }),
  usePathname: () => "/account/withdrawal",
}));

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  cleanup();
  resetWithdrawalLock();
  server.resetHandlers();
  resetMockAccountState();
  navigation.replace.mockClear();
  navigation.back.mockClear();
});

afterAll(() => stopServer());

describe("보관 기간 문구", () => {
  it.each([
    [365, "RECORDED_AT", "기록한 날부터 1년"],
    [1095, "WITHDRAWN_AT", "탈퇴한 날부터 3년"],
    [1825, "ISSUED_AT", "발급한 날부터 5년"],
    [1095, "COMPLETED_AT", "처리 완료 후 3년"],
    [1095, "CLOSED_AT", "문의 종료 후 3년"],
    [90, "RECORDED_AT", "기록한 날부터 90일"],
  ])("%i일 %s는 %s로 쓴다", (days, anchor, expected) => {
    expect(describeRetentionPeriod(days, anchor)).toBe(expected);
  });
});

describe("회원 탈퇴 화면", () => {
  it("탈퇴 안내 본문 네 단락과 보관 항목 표를 보여준다", async () => {
    renderWithQuery(<WithdrawalScreen />);
    expect(await screen.findByRole("heading", { name: "회원 탈퇴" })).not.toBeNull();
    expect(
      screen.getByText(/탈퇴하면 즉시 로그인할 수 없고 사무소 데이터에 접근할 수 없습니다/),
    ).not.toBeNull();
    expect(screen.getByText(/삭제 대상으로 등록되며, 담당자가 확인해 삭제합니다/)).not.toBeNull();
    expect(screen.getByText(/탈퇴해도 삭제되지 않습니다/)).not.toBeNull();
    expect(screen.getByText(/탈퇴 후에는 복구할 수 없습니다/)).not.toBeNull();
    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("row")).toHaveLength(
      MOCK_WITHDRAWAL_PREVIEW.retainedItems.length + 1,
    );
    expect(within(table).getByText("개인정보 보호법, 통신비밀보호법")).not.toBeNull();
    expect(within(table).getByText("기록한 날부터 1년")).not.toBeNull();
    expect(within(table).getByText("탈퇴한 날부터 3년")).not.toBeNull();
    expect(within(table).getAllByText("기록한 날부터 5년").length).toBeGreaterThan(0);
    expect(
      screen.getByText(
        /근거를 확인하지 못한 항목은 이 표에 나오지 않으며, 삭제 대상으로 등록됩니다/,
      ),
    ).not.toBeNull();
    expect(screen.queryByText(/카카오 계정 연결도 함께/)).toBeNull();
  });

  it("카카오 계정 이용자에게는 연결 끊기 안내를 보여준다", async () => {
    setMockWithdrawalPreview({ ...MOCK_WITHDRAWAL_PREVIEW, kakaoLinked: true });
    renderWithQuery(<WithdrawalScreen />);
    expect(
      await screen.findByText(
        "카카오 계정 연결도 함께 해제를 요청합니다. 요청이 실패하면 자동으로 다시 시도합니다.",
      ),
    ).not.toBeNull();
  });

  it("확인 체크 없이는 탈퇴하지 않고 체크하면 탈퇴한 뒤 로그인으로 보낸다", async () => {
    const user = userEvent.setup();
    renderWithQuery(<WithdrawalScreen />);
    await user.click(await screen.findByRole("button", { name: "탈퇴하기" }));
    expect((await screen.findByRole("alert")).textContent).toBe("탈퇴 안내를 확인해 주세요.");
    expect(isMockWithdrawn()).toBe(false);
    await user.click(screen.getByLabelText(/^위 내용을 확인했습니다\./));
    await user.click(screen.getByRole("button", { name: "탈퇴하기" }));
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/login?notice=withdrawn"));
    expect(isMockWithdrawn()).toBe(true);
  });

  it("마지막 대표는 탈퇴 대신 대표 이전과 사무소 종료를 안내받는다", async () => {
    setMockWithdrawalPreview({ ...MOCK_WITHDRAWAL_PREVIEW, isOwner: true, isLastOwner: true });
    renderWithQuery(<WithdrawalScreen />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(
      "대표님이 사무소의 유일한 대표라서 바로 탈퇴할 수 없습니다. 아래 중 하나를 먼저 진행해 주세요.",
    );
    expect(within(alert).getByRole("link", { name: "다른 구성원에게 대표 이전" })).not.toBeNull();
    expect(within(alert).getByRole("link", { name: "사무소 종료" }).getAttribute("href")).toBe(
      "/office/close",
    );
    expect(
      within(alert).getByRole("link", { name: "다른 구성원에게 대표 이전" }).getAttribute("href"),
    ).toBe("/members/owner-transfer");
    expect(screen.queryByRole("button", { name: "탈퇴하기" })).toBeNull();
  });

  it("미리보기 뒤에 유일한 대표가 되어 서버가 거절하면 같은 안내로 바뀐다", async () => {
    const user = userEvent.setup();
    server.use(http.delete("/api/me", () => errorResponse(409, "LAST_OWNER", "유일한 대표")));
    renderWithQuery(<WithdrawalScreen />);
    await user.click(await screen.findByLabelText(/^위 내용을 확인했습니다\./));
    await user.click(screen.getByRole("button", { name: "탈퇴하기" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("유일한 대표라서 바로 탈퇴할 수 없습니다");
    expect(within(alert).getByRole("link", { name: "사무소 종료" }).getAttribute("href")).toBe(
      "/office/close",
    );
    expect(screen.queryByRole("button", { name: "탈퇴하기" })).toBeNull();
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it("서버 오류로 응답을 못 받고 세션이 끝나 있어도 탈퇴 완료로 단정하지 않고 미확정으로 안내한다", async () => {
    const user = userEvent.setup();
    let deleted = false;
    server.use(
      http.delete("/api/me", () => {
        deleted = true;
        return mockErrors.server();
      }),
      // 보내기 직전에는 세션이 살아 있고(200) 요청이 끝난 뒤에만 로그인 필요(401)가 된다.
      http.get("/api/me", () =>
        deleted
          ? errorResponse(401, "UNAUTHENTICATED", "로그인 필요")
          : HttpResponse.json({ userId: 1 }),
      ),
    );
    renderWithQuery(<WithdrawalScreen />);
    await user.click(await screen.findByLabelText(/^위 내용을 확인했습니다\./));
    await user.click(screen.getByRole("button", { name: "탈퇴하기" }));
    // 탈퇴 상태를 묻는 API가 없어 응답 유실 뒤의 로그인 종료는 탈퇴인지 일반 세션 만료인지 가를 수 없다.
    expect((await screen.findByRole("alert")).textContent).toContain(
      "탈퇴가 처리되었는지 확인하지 못했습니다",
    );
    expect(navigation.replace).not.toHaveBeenCalled();
    expect(
      screen.getByRole("link", { name: "로그인 화면에서 확인하기" }).getAttribute("href"),
    ).toBe("/login");
  });

  it("탈퇴를 확인한 뒤 보내기 전에 로그인한 계정이 바뀌면 탈퇴 요청을 보내지 않는다", async () => {
    const user = userEvent.setup();
    let reads = 0;
    let deletes = 0;
    server.use(
      http.delete("/api/me", () => {
        deletes += 1;
        return new HttpResponse(null, { status: 204 });
      }),
      // 화면을 열 때는 계정 1, 탈퇴 직전 확인에서는 계정 2로 바뀌어 있다.
      http.get("/api/me", () => {
        reads += 1;
        return HttpResponse.json({ userId: reads === 1 ? 1 : 2 });
      }),
    );
    renderWithQuery(<WithdrawalScreen />);
    await user.click(await screen.findByLabelText(/^위 내용을 확인했습니다\./));
    await waitFor(() => expect(reads).toBeGreaterThanOrEqual(1));
    await user.click(screen.getByRole("button", { name: "탈퇴하기" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "로그인한 계정이 바뀌어 탈퇴 요청을 보내지 않았습니다",
    );
    expect(deletes).toBe(0);
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it("보내기 전에 이미 로그인이 끝나 있으면 탈퇴 요청을 보내지 않고 탈퇴 완료로 표시하지 않는다", async () => {
    const user = userEvent.setup();
    let deletes = 0;
    server.use(
      http.delete("/api/me", () => {
        deletes += 1;
        return new HttpResponse(null, { status: 204 });
      }),
      http.get("/api/me", () => errorResponse(401, "UNAUTHENTICATED", "로그인 필요")),
    );
    renderWithQuery(<WithdrawalScreen />);
    await user.click(await screen.findByLabelText(/^위 내용을 확인했습니다\./));
    await user.click(screen.getByRole("button", { name: "탈퇴하기" }));
    expect((await screen.findByRole("alert")).textContent).toContain("탈퇴를 진행하지 않았습니다");
    expect(screen.getByRole("link", { name: "로그인 화면으로 가기" }).getAttribute("href")).toBe(
      "/login",
    );
    expect(deletes).toBe(0);
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it("탈퇴 응답을 기다리는 사이 화면이 오류 화면으로 바뀌었다 돌아와도 같은 요청을 다시 보내지 않고 성공 응답이면 완료한다", async () => {
    const user = userEvent.setup();
    let deletes = 0;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let previewFails = false;
    server.use(
      http.delete("/api/me", async () => {
        deletes += 1;
        await gate;
        return new HttpResponse(null, { status: 204 });
      }),
      http.get("/api/me/withdrawal-preview", () =>
        previewFails ? mockErrors.server() : HttpResponse.json(MOCK_WITHDRAWAL_PREVIEW),
      ),
    );
    const { queryClient } = renderWithQuery(<WithdrawalScreen />);
    await user.click(await screen.findByLabelText(/^위 내용을 확인했습니다\./));
    await user.click(screen.getByRole("button", { name: "탈퇴하기" }));
    await waitFor(() => expect(deletes).toBe(1));
    previewFails = true;
    await queryClient.refetchQueries({ queryKey: ["auth", "withdrawal-preview"] });
    const retry = await screen.findByRole("button", { name: /다시 시도/ });
    previewFails = false;
    await user.click(retry);
    await screen.findByRole("heading", { name: "회원 탈퇴" });
    // 새로 뜬 화면에서 다시 눌러도 응답을 기다리는 요청이 있으므로 새 요청을 보내지 않는다.
    await user.click(screen.getByLabelText(/^위 내용을 확인했습니다\./));
    await user.click(screen.getByRole("button", { name: "탈퇴하기" }));
    expect(deletes).toBe(1);
    release();
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/login?notice=withdrawn"));
    expect(deletes).toBe(1);
  });

  it("계정을 확인하지 못하면(조회 실패) 되돌릴 수 없는 탈퇴 요청을 보내지 않는다", async () => {
    const user = userEvent.setup();
    let deletes = 0;
    server.use(
      http.delete("/api/me", () => {
        deletes += 1;
        return new HttpResponse(null, { status: 204 });
      }),
      // 화면을 열 때도, 탈퇴 직전 확인에서도 계정 조회가 실패한다. 이전에는 이 경우에도 삭제를 보냈다.
      http.get("/api/me", () => mockErrors.server()),
    );
    renderWithQuery(<WithdrawalScreen />);
    await user.click(await screen.findByLabelText(/^위 내용을 확인했습니다\./));
    await user.click(screen.getByRole("button", { name: "탈퇴하기" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "화면을 열 때 계정을 확인하지 못해 탈퇴 요청을 보내지 않았습니다",
    );
    expect(deletes).toBe(0);
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it("화면을 열 때 계정 확인이 실패하면 같은 화면에서는 계속 막고, 화면을 다시 열면 진행할 수 있다", async () => {
    const user = userEvent.setup();
    let deletes = 0;
    let reads = 0;
    server.use(
      http.delete("/api/me", () => {
        deletes += 1;
        return new HttpResponse(null, { status: 204 });
      }),
      // 첫 조회(화면 열 때)는 실패, 이후는 계정 1.
      http.get("/api/me", () => {
        reads += 1;
        return reads === 1 ? mockErrors.server() : HttpResponse.json({ userId: 1 });
      }),
    );
    renderWithQuery(<WithdrawalScreen />);
    await user.click(await screen.findByLabelText(/^위 내용을 확인했습니다\./));
    await user.click(screen.getByRole("button", { name: "탈퇴하기" }));
    // 기준 계정을 알 수 없으면 지금 확인한 계정을 새 기준으로 삼지 않고 이 화면에서는 계속 보내지 않는다.
    expect((await screen.findByRole("alert")).textContent).toContain(
      "화면을 닫고 다시 열어 계정을 확인해 주세요",
    );
    await user.click(screen.getByRole("button", { name: "탈퇴하기" }));
    await user.click(screen.getByRole("button", { name: "탈퇴하기" }));
    expect(deletes).toBe(0);
    // 화면을 다시 열면 진입 시 확인이 성공해 정상 진행된다.
    cleanup();
    const readsBeforeReopen = reads;
    renderWithQuery(<WithdrawalScreen />);
    await user.click(await screen.findByLabelText(/^위 내용을 확인했습니다\./));
    await waitFor(() => expect(reads).toBeGreaterThan(readsBeforeReopen));
    await user.click(screen.getByRole("button", { name: "탈퇴하기" }));
    await waitFor(() => expect(deletes).toBe(1));
    await waitFor(() => expect(navigation.replace).toHaveBeenCalled());
  });

  it("탈퇴 직전 확인에서 계정 ID를 읽지 못하면 보내지 않는다", async () => {
    const user = userEvent.setup();
    let reads = 0;
    let deletes = 0;
    server.use(
      http.delete("/api/me", () => {
        deletes += 1;
        return new HttpResponse(null, { status: 204 });
      }),
      // 화면을 열 때는 계정 1, 탈퇴 직전에는 응답에 계정 ID가 없다.
      http.get("/api/me", () => {
        reads += 1;
        return HttpResponse.json(reads === 1 ? { userId: 1 } : {});
      }),
    );
    renderWithQuery(<WithdrawalScreen />);
    await user.click(await screen.findByLabelText(/^위 내용을 확인했습니다\./));
    await waitFor(() => expect(reads).toBeGreaterThanOrEqual(1));
    await user.click(screen.getByRole("button", { name: "탈퇴하기" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "계정을 확인하지 못했거나 바뀌어",
    );
    expect(deletes).toBe(0);
  });

  it("결과를 모르는 상태에서 화면이 오류 화면으로 바뀌었다 돌아와도 다시 누르면 삭제 전에 세션부터 확인한다", async () => {
    const user = userEvent.setup();
    let deletes = 0;
    let probes = 0;
    let previewFails = false;
    server.use(
      http.delete("/api/me", () => {
        deletes += 1;
        return HttpResponse.error();
      }),
      http.get("/api/me", () => {
        probes += 1;
        return HttpResponse.json({ userId: 1 });
      }),
      http.get("/api/me/withdrawal-preview", () =>
        previewFails ? mockErrors.server() : HttpResponse.json(MOCK_WITHDRAWAL_PREVIEW),
      ),
    );
    const { queryClient } = renderWithQuery(<WithdrawalScreen />);
    await user.click(await screen.findByLabelText(/^위 내용을 확인했습니다\./));
    await user.click(screen.getByRole("button", { name: "탈퇴하기" }));
    await screen.findByText(/탈퇴가 처리되었는지 확인하지 못했습니다/);
    expect(deletes).toBe(1);
    // 미리보기 재조회가 실패해 오류 화면으로 바뀌었다가 복구된다.
    previewFails = true;
    await queryClient.refetchQueries({ queryKey: ["auth", "withdrawal-preview"] });
    expect(await screen.findByRole("button", { name: /다시 시도/ })).not.toBeNull();
    previewFails = false;
    await user.click(screen.getByRole("button", { name: /다시 시도/ }));
    await screen.findByRole("heading", { name: "회원 탈퇴" });
    // 새로 뜬 화면도 결과 미확정 안내를 이어 보여 준다.
    expect(screen.getByText(/탈퇴가 처리되었는지 확인하지 못했습니다/)).not.toBeNull();
    probes = 0;
    await user.click(screen.getByLabelText(/^위 내용을 확인했습니다\./));
    await user.click(screen.getByRole("button", { name: "탈퇴하기" }));
    await waitFor(() => expect(deletes).toBe(2));
    // 두 번째 삭제 전에 세션 확인이 먼저 있었다.
    expect(probes).toBeGreaterThanOrEqual(1);
  });

  it("응답을 못 받았고 세션이 살아 있으면 변경되지 않았다고 단정하지 않고 로그인 확인을 안내한다", async () => {
    const user = userEvent.setup();
    server.use(http.delete("/api/me", () => mockErrors.server()));
    renderWithQuery(<WithdrawalScreen />);
    await user.click(await screen.findByLabelText(/^위 내용을 확인했습니다\./));
    await user.click(screen.getByRole("button", { name: "탈퇴하기" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("탈퇴가 처리되었는지 확인하지 못했습니다");
    expect(alert.textContent).not.toContain("아무것도 변경되지 않았습니다");
    expect(
      screen.getByRole("link", { name: "로그인 화면에서 확인하기" }).getAttribute("href"),
    ).toBe("/login");
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it("앞선 요청의 결과를 모르는 채 보낸 재요청이 401로 거절돼도 변경 없음으로 안내하지 않고 미확정을 유지한다", async () => {
    const user = userEvent.setup();
    let deletes = 0;
    server.use(
      http.delete("/api/me", () => {
        deletes += 1;
        return deletes === 1
          ? HttpResponse.error()
          : errorResponse(401, "UNAUTHENTICATED", "로그인 필요");
      }),
      http.get("/api/me", () => HttpResponse.json({ userId: 1 })),
    );
    renderWithQuery(<WithdrawalScreen />);
    await user.click(await screen.findByLabelText(/^위 내용을 확인했습니다\./));
    await user.click(screen.getByRole("button", { name: "탈퇴하기" }));
    await screen.findByText(/탈퇴가 처리되었는지 확인하지 못했습니다/);
    await user.click(screen.getByRole("button", { name: "탈퇴하기" }));
    await waitFor(() => expect(deletes).toBe(2));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("탈퇴가 처리되었는지 확인하지 못했습니다");
    expect(alert.textContent).not.toContain("아무것도 변경되지 않았습니다");
    expect(alert.textContent).not.toContain("다시 로그인해 보시면");
    expect(getWithdrawalLock()).toBe("unconfirmed");
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it("앞선 요청의 결과를 모르는 채 보낸 재요청이 마지막 대표 제한으로 거절돼도 미확정을 유지하고 알린다", async () => {
    const user = userEvent.setup();
    let deletes = 0;
    server.use(
      http.delete("/api/me", () => {
        deletes += 1;
        return deletes === 1
          ? HttpResponse.error()
          : errorResponse(409, "LAST_OWNER", "마지막 대표");
      }),
      http.get("/api/me", () => HttpResponse.json({ userId: 1 })),
    );
    renderWithQuery(<WithdrawalScreen />);
    await user.click(await screen.findByLabelText(/^위 내용을 확인했습니다\./));
    await user.click(screen.getByRole("button", { name: "탈퇴하기" }));
    await screen.findByText(/탈퇴가 처리되었는지 확인하지 못했습니다/);
    await user.click(screen.getByRole("button", { name: "탈퇴하기" }));
    await waitFor(() => expect(deletes).toBe(2));
    expect(
      await screen.findByText(/앞서 보낸 탈퇴 요청이 처리되었는지는 확인하지 못했습니다/),
    ).not.toBeNull();
    expect(screen.getByText(/유일한 대표라서 바로 탈퇴할 수 없습니다/)).not.toBeNull();
    expect(getWithdrawalLock()).toBe("unconfirmed");
  });

  it("미확정 잠금은 같은 탭에서 쿼리 캐시가 비워지고 다시 로그인한 뒤 탈퇴 화면에 들어와도 남아 있다", async () => {
    const user = userEvent.setup();
    server.use(http.delete("/api/me", () => HttpResponse.error()));
    const first = renderWithQuery(<WithdrawalScreen />);
    await user.click(await screen.findByLabelText(/^위 내용을 확인했습니다\./));
    await user.click(screen.getByRole("button", { name: "탈퇴하기" }));
    await screen.findByText(/탈퇴가 처리되었는지 확인하지 못했습니다/);
    // 이메일 로그인 성공 처리는 쿼리 캐시를 비운다.
    first.queryClient.clear();
    cleanup();
    renderWithQuery(<WithdrawalScreen />);
    expect(await screen.findByText(/탈퇴가 처리되었는지 확인하지 못했습니다/)).not.toBeNull();
    expect(getWithdrawalLock()).toBe("unconfirmed");
  });

  it("연결이 끊겼고 확인 요청이 추가 인증 요구(401)이면 탈퇴 완료로 보지 않는다", async () => {
    const user = userEvent.setup();
    let deleted = false;
    server.use(
      http.delete("/api/me", () => {
        deleted = true;
        return HttpResponse.error();
      }),
      // 계정 확인은 통과하고, 연결이 끊긴 뒤의 확인 요청만 추가 인증 요구(401)가 된다.
      http.get("/api/me", () =>
        deleted
          ? errorResponse(401, "STEP_UP_REQUIRED", "재인증")
          : HttpResponse.json({ userId: 1 }),
      ),
    );
    renderWithQuery(<WithdrawalScreen />);
    await user.click(await screen.findByLabelText(/^위 내용을 확인했습니다\./));
    await user.click(screen.getByRole("button", { name: "탈퇴하기" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "탈퇴가 처리되었는지 확인하지 못했습니다",
    );
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it("처리 여부를 모르는 채 다시 눌렀을 때 로그인이 끝나 있으면 삭제를 다시 보내지 않고 완료로 단정하지 않는다", async () => {
    const user = userEvent.setup();
    let deletes = 0;
    server.use(
      http.delete("/api/me", () => {
        deletes += 1;
        return HttpResponse.error();
      }),
    );
    renderWithQuery(<WithdrawalScreen />);
    await user.click(await screen.findByLabelText(/^위 내용을 확인했습니다\./));
    await user.click(screen.getByRole("button", { name: "탈퇴하기" }));
    await screen.findByText(/탈퇴가 처리되었는지 확인하지 못했습니다/);
    expect(deletes).toBe(1);
    // 그 사이 서버에서는 탈퇴가 끝나 세션이 사라진 상황.
    server.use(http.get("/api/me", () => errorResponse(401, "UNAUTHENTICATED", "로그인 필요")));
    await user.click(screen.getByRole("button", { name: "탈퇴하기" }));
    // 로그인이 끝나 있어도 탈퇴인지 일반 세션 만료인지 가를 수 없으므로 완료로 단정하지 않고 삭제도 다시 보내지 않는다.
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain("확인하지 못했습니다"),
    );
    expect(navigation.replace).not.toHaveBeenCalled();
    expect(deletes).toBe(1);
  });

  it("처리 여부를 모르는 채 다시 눌렀는데 세션 확인도 실패하면 삭제 요청을 다시 보내지 않는다", async () => {
    const user = userEvent.setup();
    let deletes = 0;
    server.use(
      http.delete("/api/me", () => {
        deletes += 1;
        return HttpResponse.error();
      }),
    );
    renderWithQuery(<WithdrawalScreen />);
    await user.click(await screen.findByLabelText(/^위 내용을 확인했습니다\./));
    await user.click(screen.getByRole("button", { name: "탈퇴하기" }));
    await screen.findByText(/탈퇴가 처리되었는지 확인하지 못했습니다/);
    expect(deletes).toBe(1);
    // 확인 요청마저 서버 오류로 실패: 처리됐는지 알 수 없으므로 삭제 요청을 다시 보내면 안 된다.
    server.use(http.get("/api/me", () => mockErrors.server()));
    await user.click(screen.getByRole("button", { name: "탈퇴하기" }));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain(
        "탈퇴가 처리되었는지 확인하지 못했습니다",
      ),
    );
    expect(deletes).toBe(1);
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it("처리 여부를 모르는 채 다시 눌렀을 때 세션이 살아 있으면 삭제 요청을 다시 보낸다", async () => {
    const user = userEvent.setup();
    let deletes = 0;
    server.use(
      http.delete("/api/me", () => {
        deletes += 1;
        return deletes === 1 ? HttpResponse.error() : new HttpResponse(null, { status: 204 });
      }),
    );
    renderWithQuery(<WithdrawalScreen />);
    await user.click(await screen.findByLabelText(/^위 내용을 확인했습니다\./));
    await user.click(screen.getByRole("button", { name: "탈퇴하기" }));
    await screen.findByText(/탈퇴가 처리되었는지 확인하지 못했습니다/);
    // 세션이 살아 있으면(확인 요청 200) 첫 요청은 반영되지 않은 것이다.
    await user.click(screen.getByRole("button", { name: "탈퇴하기" }));
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/login?notice=withdrawn"));
    expect(deletes).toBe(2);
  });

  it("서버가 요청을 거절한 것이 확인되면(4xx) 변경 없음 문구를 보여주고 로그인 확인은 안내하지 않는다", async () => {
    const user = userEvent.setup();
    server.use(http.delete("/api/me", () => errorResponse(409, "CONFLICT", "충돌")));
    renderWithQuery(<WithdrawalScreen />);
    await user.click(await screen.findByLabelText(/^위 내용을 확인했습니다\./));
    await user.click(screen.getByRole("button", { name: "탈퇴하기" }));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe(
        "탈퇴 처리 중 문제가 생겨 아무것도 변경되지 않았습니다. 잠시 후 다시 시도해 주세요.",
      ),
    );
    expect(screen.queryByRole("link", { name: "로그인 화면에서 확인하기" })).toBeNull();
  });

  it("재인증이 필요하면 본인 확인 문구를, 서버 오류면 처리 여부 미확정 문구를 보여준다", async () => {
    const user = userEvent.setup();
    server.use(http.delete("/api/me", () => errorResponse(401, "STEP_UP_REQUIRED", "재인증")));
    renderWithQuery(<WithdrawalScreen />);
    await user.click(await screen.findByLabelText(/^위 내용을 확인했습니다\./));
    await user.click(screen.getByRole("button", { name: "탈퇴하기" }));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe(
        "본인 확인이 필요합니다. 비밀번호 또는 카카오 계정으로 다시 인증해 주세요.",
      ),
    );
    server.use(http.delete("/api/me", () => mockErrors.server()));
    await user.click(screen.getByRole("button", { name: "탈퇴하기" }));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain(
        "탈퇴가 처리되었는지 확인하지 못했습니다",
      ),
    );
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it("미리보기를 불러오지 못하면 오류 화면에서 다시 시도할 수 있다", async () => {
    server.use(http.get("/api/me/withdrawal-preview", () => mockErrors.server()));
    const user = userEvent.setup();
    renderWithQuery(<WithdrawalScreen />);
    expect(await screen.findByRole("button", { name: /다시 시도/ })).not.toBeNull();
    server.resetHandlers();
    await user.click(screen.getByRole("button", { name: /다시 시도/ }));
    expect(await screen.findByRole("heading", { name: "회원 탈퇴" })).not.toBeNull();
  });
});
