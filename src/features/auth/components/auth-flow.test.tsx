// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { StrictMode } from "react";
import type { ReactNode } from "react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthContextResponse } from "@/lib/api/contracts/common.schema";
import { MOCK_ME } from "@/mocks/handlers/account";
import { MOCK_ACTIVE_CONTEXT, resetMockAuthState, setMockAuthContext } from "@/mocks/handlers/auth";
import { mockErrors } from "@/mocks/error-responses";
import { resetMockOfficeState } from "@/mocks/handlers/office";
import { resetMockOpsSession, setMockOperator } from "@/mocks/handlers/ops-session";
import { server, startMockServer } from "@/mocks/server";
import { getStepUpHandler } from "@/shared/api/auth-events";
import { ApiError, apiFetch } from "@/shared/api/client";
import { createQueryClient } from "@/shared/api/query-client";
import {
  confirmSessionPrincipalInTab,
  forgetConfirmedSessionPrincipalInTab,
  readConfirmedSessionPrincipal,
  rememberSessionPrincipal,
  resetConfirmedSessionPrincipalsForTest,
} from "@/shared/session/session-principal";
import * as AuthContextApi from "../api/auth-context.api";
import { authContextQueryKey } from "../hooks/use-auth-context";
import { rememberNotification } from "@/features/home/model/pending-notification";
import { saveReturnPath } from "../model/return-path";
import { AccessNoticeScreen } from "./access-notice-screen";
import { AuthEventsProvider } from "./auth-events-provider";
import { OfficeAccessGate, OfficeAccessShell } from "./office-access-gate";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { useOpsSession } from "@/features/ops/model/ops-session";
import {
  readTrustedDeviceHint,
  writeTrustedDeviceHint,
} from "@/features/ops/trusted-device/trusted-device-api";
import { OpsAccessGate } from "./ops-access-gate";
import { ReconsentNotice } from "./reconsent-notice";

const navigation = vi.hoisted(() => ({
  replace: vi.fn(),
  pathname: "/properties",
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: navigation.replace }),
  usePathname: () => navigation.pathname,
}));

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

beforeEach(() => {
  navigation.pathname = "/properties";
  window.sessionStorage.clear();
  window.localStorage.clear();
  resetConfirmedSessionPrincipalsForTest();
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockAuthState();
  resetMockOpsSession();
  resetMockOfficeState();
  navigation.replace.mockClear();
});

afterAll(() => stopServer());

function renderWithQuery(ui: ReactNode) {
  const queryClient = createQueryClient();
  const view = render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
  return { queryClient, ...view };
}

function contextOf(overrides: Partial<AuthContextResponse>): AuthContextResponse {
  return { ...MOCK_ACTIVE_CONTEXT, ...overrides };
}

function AccessProbe() {
  const { role, isReadOnly } = useOfficeAccess();
  return (
    <p>
      업무 화면 {role} {isReadOnly ? "읽기전용" : "쓰기가능"}
    </p>
  );
}

describe("OfficeAccessGate", () => {
  it("판정 전에는 업무 화면을 숨기고 확인 중임을 알린다", () => {
    renderWithQuery(
      <OfficeAccessGate>
        <AccessProbe />
      </OfficeAccessGate>,
    );
    expect(screen.getByText("접근 상태를 확인하는 중입니다.")).not.toBeNull();
    expect(screen.queryByText(/업무 화면/)).toBeNull();
  });

  it("활성 상태면 업무 화면과 역할을 보여준다", async () => {
    renderWithQuery(
      <OfficeAccessGate>
        <AccessProbe />
      </OfficeAccessGate>,
    );
    await waitFor(() => expect(screen.getByText("업무 화면 AGENT 쓰기가능")).not.toBeNull());
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  describe("세션 만료 뒤 복귀", () => {
    const SAME = { userId: 7, officeId: 12 };
    const storedReturn = () => window.sessionStorage.getItem("sairo.login.return");

    function renderGate(strict = false) {
      const gate = (
        <OfficeAccessGate>
          <AccessProbe />
        </OfficeAccessGate>
      );
      return renderWithQuery(strict ? <StrictMode>{gate}</StrictMode> : gate);
    }

    /** 내 정보 조회가 실제로 끝난 뒤에 복귀 여부를 확인하도록 조회 횟수를 센다. */
    function countMeRequests() {
      const counter = { calls: 0 };
      server.use(
        http.get("/api/me", () => {
          counter.calls += 1;
          return HttpResponse.json({ ...MOCK_ME });
        }),
      );
      return counter;
    }

    it("같은 계정이 다시 로그인하면 처음 열린 기본 화면에서 저장해 둔 경로로 한 번만 돌아간다", async () => {
      navigation.pathname = "/home";
      saveReturnPath("/customers/12", SAME);
      const { unmount } = renderGate(true);
      await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/customers/12"));
      // StrictMode에서 효과가 다시 실행되어도 이동은 정확히 한 번이다.
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(navigation.replace).toHaveBeenCalledTimes(1);
      expect(storedReturn()).toBeNull();
      unmount();
      navigation.replace.mockClear();
      renderGate();
      await screen.findByText(/업무 화면/);
      expect(navigation.replace).not.toHaveBeenCalled();
    });

    it("로그인하지 않고 누른 휴대전화 알림이 있으면 보던 화면보다 먼저 한 번만 이어 연다", async () => {
      navigation.pathname = "/home";
      saveReturnPath("/customers/12", SAME);
      rememberNotification(77);
      const { unmount } = renderGate(true);
      await waitFor(() =>
        expect(navigation.replace).toHaveBeenCalledWith("/notifications/open?id=77"),
      );
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(navigation.replace).toHaveBeenCalledTimes(1);
      unmount();
      navigation.replace.mockClear();
      renderGate();
      await screen.findByText(/업무 화면/);
      expect(navigation.replace).not.toHaveBeenCalled();
    });

    it("다른 계정이 같은 탭에서 로그인하면 이전 계정의 화면으로 가지 않고 저장 값을 버린다", async () => {
      navigation.pathname = "/home";
      const me = countMeRequests();
      saveReturnPath("/customers/12", { userId: 99, officeId: 12 });
      renderGate();
      await screen.findByText(/업무 화면/);
      await waitFor(() => expect(me.calls).toBe(1));
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(navigation.replace).not.toHaveBeenCalled();
      expect(storedReturn()).toBeNull();
    });

    it("같은 사용자라도 다른 사무소로 로그인하면 돌아가지 않는다", async () => {
      navigation.pathname = "/home";
      const me = countMeRequests();
      saveReturnPath("/customers/12", { userId: 7, officeId: 13 });
      renderGate();
      await screen.findByText(/업무 화면/);
      await waitFor(() => expect(me.calls).toBe(1));
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(navigation.replace).not.toHaveBeenCalled();
    });

    it("복귀 직전 내 정보를 확인하는 사이 세션이 바뀌었다면 늦게 온 응답으로 이동하지 않는다", async () => {
      navigation.pathname = "/home";
      let release: () => void = () => {};
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      let started = false;
      server.use(
        http.get("/api/me", async () => {
          started = true;
          await held;
          return HttpResponse.json({ ...MOCK_ME });
        }),
      );
      saveReturnPath("/customers/12", SAME);
      renderGate();
      await waitFor(() => expect(started).toBe(true));
      // 다른 탭의 로그인·로그아웃으로 이 탭이 확인한 주체가 무효화된다.
      forgetConfirmedSessionPrincipalInTab("member");
      release();
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(navigation.replace).not.toHaveBeenCalled();
    });

    it("내 정보를 읽지 못하면 같은 계정인지 알 수 없으므로 돌아가지 않는다", async () => {
      navigation.pathname = "/home";
      let calls = 0;
      server.use(
        http.get("/api/me", () => {
          calls += 1;
          return mockErrors.server();
        }),
      );
      saveReturnPath("/customers/12", SAME);
      renderGate();
      await screen.findByText(/업무 화면/);
      await waitFor(() => expect(calls).toBeGreaterThan(0));
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(navigation.replace).not.toHaveBeenCalled();
    });

    it("기본 화면이 아닌 곳에서 열리면 복귀하지 않고 저장된 경로를 버린다", async () => {
      navigation.pathname = "/properties";
      saveReturnPath("/customers/12", SAME);
      renderGate();
      await screen.findByText(/업무 화면/);
      expect(navigation.replace).not.toHaveBeenCalled();
      expect(storedReturn()).toBeNull();
    });

    it("접근 판정이 정상 진입이 아니면 저장된 복귀 경로를 쓰지 않는다", async () => {
      // 미납 대표가 업무 홈을 열면 안내 화면으로 가는(정상 진입이 아닌) 판정이다.
      navigation.pathname = "/home";
      setMockAuthContext(contextOf({ accessCondition: "VERIFIED_UNPAID", role: "OWNER" }));
      saveReturnPath("/customers/12", SAME);
      renderGate();
      await waitFor(() => expect(storedReturn()).toBeNull());
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(navigation.replace).not.toHaveBeenCalledWith("/customers/12");
      expect(storedReturn()).toBeNull();
    });

    it("저장소에 인증·콜백 하위 경로가 들어 있어도 복귀하지 않는다", async () => {
      navigation.pathname = "/home";
      for (const path of [
        "/settings/contact/verify-email",
        "/settings/login-methods/kakao-callback",
        "/billing/card/result",
      ]) {
        window.sessionStorage.setItem(
          "sairo.login.return",
          JSON.stringify({ path, savedAt: new Date().getTime(), ...SAME }),
        );
        const { unmount } = renderGate();
        await screen.findByText(/업무 화면/);
        await new Promise((resolve) => setTimeout(resolve, 30));
        expect(navigation.replace).not.toHaveBeenCalled();
        expect(storedReturn()).toBeNull();
        unmount();
      }
    });
  });

  it("확인한 접근 상태가 있으면 재확인이 일시적으로 실패해도 화면을 그대로 둔다", async () => {
    const { queryClient } = renderWithQuery(
      <OfficeAccessGate>
        <input aria-label="작성 중" />
      </OfficeAccessGate>,
    );
    const input = (await screen.findByLabelText("작성 중")) as HTMLInputElement;
    await userEvent.type(input, "입력 내용");
    server.use(http.get("/api/auth/context", () => mockErrors.server()));
    await queryClient.refetchQueries({ queryKey: authContextQueryKey });
    await waitFor(() =>
      expect(queryClient.getQueryState(authContextQueryKey)?.status).toBe("error"),
    );
    expect((screen.getByLabelText("작성 중") as HTMLInputElement).value).toBe("입력 내용");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("재확인이 403으로 실패하면 기존 화면을 막는다", async () => {
    const { queryClient } = renderWithQuery(
      <OfficeAccessGate>
        <input aria-label="작성 중" />
      </OfficeAccessGate>,
    );
    await screen.findByLabelText("작성 중");
    server.use(http.get("/api/auth/context", () => mockErrors.forbidden()));
    await queryClient.refetchQueries({ queryKey: authContextQueryKey });
    await waitFor(() => expect(screen.queryByLabelText("작성 중")).toBeNull());
  });

  it("미납이 길어진 상태는 읽기 전용으로 알린다", async () => {
    setMockAuthContext(contextOf({ accessCondition: "PAYMENT_OVERDUE" }));
    renderWithQuery(
      <OfficeAccessGate>
        <AccessProbe />
      </OfficeAccessGate>,
    );
    await waitFor(() => expect(screen.getByText("업무 화면 AGENT 읽기전용")).not.toBeNull());
  });

  it("로그인하지 않았으면 로그인 화면으로 보낸다", async () => {
    setMockAuthContext(null);
    renderWithQuery(
      <OfficeAccessGate>
        <AccessProbe />
      </OfficeAccessGate>,
    );
    await waitFor(() =>
      expect(navigation.replace).toHaveBeenCalledWith("/login?next=%2Fproperties"),
    );
    expect(screen.queryByText(/업무 화면/)).toBeNull();
  });

  it.each([
    ["PRE_VERIFICATION", "/access"],
    ["OFFICE_UNDER_REVIEW", "/access"],
    ["VERIFIED_UNPAID", "/access"],
    ["AUTH_REVOKED", "/access"],
    ["REMOVED", "/access"],
    ["RETURN_EXPIRED", "/access"],
  ] as const)("%s 상태는 안내 화면으로 보낸다", async (condition, target) => {
    setMockAuthContext(contextOf({ accessCondition: condition }));
    renderWithQuery(
      <OfficeAccessGate>
        <AccessProbe />
      </OfficeAccessGate>,
    );
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith(target));
    expect(screen.queryByText(/업무 화면/)).toBeNull();
  });

  it("재동의가 필요하면 재동의 화면으로 보낸다", async () => {
    setMockAuthContext(contextOf({ reconsentRequired: true }));
    renderWithQuery(
      <OfficeAccessGate>
        <AccessProbe />
      </OfficeAccessGate>,
    );
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/reconsent"));
  });

  it("역할이 맞지 않으면 권한 없음 화면을 보여준다", async () => {
    setMockAuthContext(contextOf({ role: "DEPUTY" }));
    renderWithQuery(
      <OfficeAccessGate>
        <AccessProbe />
      </OfficeAccessGate>,
    );
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "접근 권한이 없습니다" })).not.toBeNull(),
    );
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it("서버 오류는 오류 화면과 추적 번호를 보여주고 다시 시도하면 복구한다", async () => {
    let shouldFail = true;
    const reference = "00000000-0000-4000-8000-000000000001";
    server.use(
      http.get("/api/auth/context", () =>
        shouldFail
          ? Response.json(
              {
                code: "INTERNAL_ERROR",
                message: "Internal diagnostic information",
                traceId: reference,
              },
              { status: 500 },
            )
          : Response.json(MOCK_ACTIVE_CONTEXT),
      ),
    );
    renderWithQuery(
      <OfficeAccessGate>
        <AccessProbe />
      </OfficeAccessGate>,
    );
    await waitFor(
      () => expect(screen.getByRole("heading", { name: "문제가 발생했습니다" })).not.toBeNull(),
      { timeout: 4000 },
    );
    expect(screen.getByText(`오류 참조번호: ${reference}`)).not.toBeNull();
    expect(screen.queryByText("Internal diagnostic information")).toBeNull();
    shouldFail = false;
    await userEvent.click(screen.getByRole("button", { name: "다시 시도" }));
    await waitFor(() => expect(screen.getByText("업무 화면 AGENT 쓰기가능")).not.toBeNull());
  });

  it("게이트웨이 502가 이어져도 오류 화면 대신 재연결 안내를 보이고 복구되면 업무 화면을 연다", async () => {
    let calls = 0;
    server.use(
      http.get("/api/auth/context", () => {
        calls += 1;
        return calls <= 4
          ? new Response("<html>502 Bad Gateway</html>", { status: 502 })
          : Response.json(MOCK_ACTIVE_CONTEXT);
      }),
    );
    renderWithQuery(
      <OfficeAccessGate>
        <AccessProbe />
      </OfficeAccessGate>,
    );
    await waitFor(
      () =>
        expect(
          screen.getByRole("heading", { name: "서비스에 다시 연결하는 중입니다" }),
        ).not.toBeNull(),
      { timeout: 4000 },
    );
    expect(screen.queryByRole("heading", { name: "문제가 발생했습니다" })).toBeNull();
    expect(screen.getByRole("button", { name: "지금 다시 시도" })).not.toBeNull();
    await waitFor(() => expect(screen.getByText("업무 화면 AGENT 쓰기가능")).not.toBeNull(), {
      timeout: 10_000,
    });
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it("재연결 중 세션이 만료된 것으로 확인되면 로그인 화면으로 보낸다", async () => {
    let calls = 0;
    server.use(
      http.get("/api/auth/context", () => {
        calls += 1;
        return calls <= 3 ? new Response(null, { status: 502 }) : mockErrors.unauthenticated();
      }),
    );
    renderWithQuery(
      <OfficeAccessGate>
        <AccessProbe />
      </OfficeAccessGate>,
    );
    await waitFor(
      () =>
        expect(
          screen.getByRole("heading", { name: "서비스에 다시 연결하는 중입니다" }),
        ).not.toBeNull(),
      { timeout: 4000 },
    );
    await waitFor(
      () => expect(navigation.replace).toHaveBeenCalledWith("/login?next=%2Fproperties"),
      { timeout: 10_000 },
    );
    expect(screen.queryByText(/업무 화면/)).toBeNull();
  });

  it("429는 대기 시간을 보여준다", async () => {
    // 남은 초는 시계에서 계산하므로 부하로 렌더가 늦어도 30초로 보이도록 Date만 멈춘다.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-24T00:00:00Z"));
    try {
      server.use(http.get("/api/auth/context", () => mockErrors.rateLimited(30)));
      renderWithQuery(
        <OfficeAccessGate>
          <AccessProbe />
        </OfficeAccessGate>,
      );
      await waitFor(() =>
        expect(screen.getByText("30초 뒤에 다시 시도할 수 있습니다.")).not.toBeNull(),
      );
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("OfficeAccessShell", () => {
  it("역할별 메뉴를 보여준다", async () => {
    setMockAuthContext(contextOf({ role: "OWNER" }));
    renderWithQuery(
      <OfficeAccessShell activeKey="home">
        <p>본문</p>
      </OfficeAccessShell>,
    );
    await waitFor(() => expect(screen.getByText("본문")).not.toBeNull());
    const menu = screen.getByRole("navigation", { name: "주요 메뉴" });
    expect(
      within(menu)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual([
      "홈 (오늘 할 일)",
      "매물 관리",
      "고객 관리",
      "방문 조율",
      "계약 관리",
      "데이터 관리",
      "사무소 관리",
      "사용법",
    ]);
  });

  it("사무소 관리 하위 주소에서는 부모 메뉴와 해당 탭이 선택된다", async () => {
    navigation.pathname = "/billing/plans";
    setMockAuthContext(contextOf({ role: "OWNER" }));
    renderWithQuery(
      <OfficeAccessShell activeKey="billing">
        <p>본문</p>
      </OfficeAccessShell>,
    );
    await waitFor(() => expect(screen.getByText("본문")).not.toBeNull());
    const menu = screen.getByRole("navigation", { name: "주요 메뉴" });
    expect(
      within(menu).getByRole("link", { name: "사무소 관리" }).getAttribute("aria-current"),
    ).toBe("page");
    const tabs = screen.getByRole("navigation", { name: "사무소 관리 탭" });
    expect(
      within(tabs)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(["월말결산", "구성원", "업무 현황", "사무소 정보", "인증 상태", "구독·결제"]);
    expect(within(tabs).getByRole("link", { name: "구독·결제" }).getAttribute("aria-current")).toBe(
      "page",
    );
    expect(
      within(tabs).getByRole("link", { name: "월말결산" }).getAttribute("aria-current"),
    ).toBeNull();
  });

  it("소속공인중개사의 데이터 관리는 내보내기 탭만 보인다", async () => {
    navigation.pathname = "/exports";
    setMockAuthContext(contextOf({ role: "AGENT" }));
    renderWithQuery(
      <OfficeAccessShell activeKey="exports">
        <p>본문</p>
      </OfficeAccessShell>,
    );
    await waitFor(() => expect(screen.getByText("본문")).not.toBeNull());
    const menu = screen.getByRole("navigation", { name: "주요 메뉴" });
    expect(within(menu).getByRole("link", { name: "데이터 관리" }).getAttribute("href")).toBe(
      "/exports",
    );
    const tabs = screen.getByRole("navigation", { name: "데이터 관리 탭" });
    expect(
      within(tabs)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(["내보내기"]);
  });

  it("가져오기 권한이 확인된 직원만 메뉴와 상세를 열고 회수하면 차단한다", async () => {
    navigation.pathname = "/import/301";
    setMockAuthContext(contextOf({ role: "AGENT", officeId: 12 }));
    let allowed = true;
    server.use(http.get("/api/import-permissions/me", () => HttpResponse.json({ allowed })));
    const { queryClient } = renderWithQuery(
      <OfficeAccessShell activeKey="import">
        <p>가져오기 본문</p>
      </OfficeAccessShell>,
    );
    await screen.findByText("가져오기 본문");
    const tabs = screen.getByRole("navigation", { name: "데이터 관리 탭" });
    expect(
      within(tabs)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(["가져오기", "내보내기"]);
    allowed = false;
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: ["import-permission", "me"] });
    });
    expect(await screen.findByText("접근 권한이 없습니다")).not.toBeNull();
    expect(screen.queryByText("가져오기 본문")).toBeNull();
  });

  it("서버가 가져오기 권한을 지원하지 않으면 직원은 파일 정보를 볼 수 없다", async () => {
    navigation.pathname = "/import";
    setMockAuthContext(contextOf({ role: "AGENT", officeId: 12 }));
    server.use(http.get("/api/import-permissions/me", () => mockErrors.notFound()));
    renderWithQuery(
      <OfficeAccessGate>
        <p>가져오기 본문</p>
      </OfficeAccessGate>,
    );
    expect(await screen.findByText("접근 권한이 없습니다")).not.toBeNull();
    expect(screen.queryByText("가져오기 본문")).toBeNull();
  });

  it("중개보조원은 홈, 방문 조율, 읽기 전용 구성원이 있는 사무소 관리만 본다", async () => {
    navigation.pathname = "/coordinations";
    setMockAuthContext(contextOf({ role: "DEPUTY" }));
    renderWithQuery(
      <OfficeAccessShell activeKey="coordinations">
        <p>본문</p>
      </OfficeAccessShell>,
    );
    await waitFor(() => expect(screen.getByText("본문")).not.toBeNull());
    const menu = screen.getByRole("navigation", { name: "주요 메뉴" });
    expect(
      within(menu)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(["홈 (오늘 할 일)", "방문 조율", "사무소 관리", "사용법"]);
    expect(within(menu).getByRole("link", { name: "사무소 관리" }).getAttribute("href")).toBe(
      "/members",
    );
    expect(screen.queryByRole("link", { name: "데이터 관리" })).toBeNull();
  });

  it("상단에 알림, 내 계정, 지원, 로그아웃을 보여준다", async () => {
    setMockAuthContext(contextOf({ role: "OWNER" }));
    renderWithQuery(
      <OfficeAccessShell activeKey="home">
        <p>본문</p>
      </OfficeAccessShell>,
    );
    await waitFor(() => expect(screen.getByText("본문")).not.toBeNull());
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "알림 열기, 읽지 않은 알림 1건" })).not.toBeNull(),
    );
    await userEvent.click(screen.getByRole("button", { name: "내 계정" }));
    expect(screen.getByRole("link", { name: "내 계정" }).getAttribute("href")).toBe("/account");
    expect(screen.getByRole("link", { name: "지원" }).getAttribute("href")).toBe("/support");
    expect(screen.getByRole("button", { name: "로그아웃" })).not.toBeNull();
  });

  it("상단 로그아웃은 로그인 화면으로 보낸다", async () => {
    setMockAuthContext(contextOf({ role: "OWNER" }));
    renderWithQuery(
      <OfficeAccessShell activeKey="home">
        <p>본문</p>
      </OfficeAccessShell>,
    );
    await userEvent.click(await screen.findByRole("button", { name: "내 계정" }));
    await userEvent.click(await screen.findByRole("button", { name: "로그아웃" }));
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/login"));
  });

  it("접근 상태에 사무소명이 있으면 상단에 보여주고 없으면 기본 표시를 쓴다", async () => {
    setMockAuthContext(contextOf({ role: "OWNER", officeName: "사이로공인중개사사무소" }));
    const first = renderWithQuery(
      <OfficeAccessShell activeKey="home">
        <p>본문</p>
      </OfficeAccessShell>,
    );
    expect(await screen.findByText("사이로공인중개사사무소")).not.toBeNull();
    first.unmount();
    setMockAuthContext(contextOf({ role: "OWNER", officeName: null }));
    renderWithQuery(
      <OfficeAccessShell activeKey="home">
        <p>본문</p>
      </OfficeAccessShell>,
    );
    await waitFor(() => expect(screen.getByText("본문")).not.toBeNull());
    expect(screen.getByText("사무소")).not.toBeNull();
  });

  it("미납 유예 중에는 유예 안내를 위에 띄운다", async () => {
    setMockAuthContext(contextOf({ graceUntil: "2026-12-01T00:00:00+09:00" }));
    renderWithQuery(
      <OfficeAccessShell>
        <p>본문</p>
      </OfficeAccessShell>,
    );
    expect(await screen.findByText(/결제가 확인되지 않았습니다/)).not.toBeNull();
  });
});

describe("OpsAccessGate", () => {
  it("운영자 확인 전에는 콘솔을 숨기고 로그인하지 않았으면 운영자 로그인으로 보낸다", async () => {
    setMockOperator(null);
    renderWithQuery(
      <OpsAccessGate>
        <p>운영 콘솔</p>
      </OpsAccessGate>,
    );
    expect(screen.queryByText("운영 콘솔")).toBeNull();
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/ops/login"));
  });

  it("운영자로 확인되면 콘솔을 보여준다", async () => {
    server.use(
      http.get("/api/ops/me", () => Response.json({ operatorId: 1, name: "운영", roles: ["OPS"] })),
    );
    renderWithQuery(
      <OpsAccessGate>
        <p>운영 콘솔</p>
      </OpsAccessGate>,
    );
    await waitFor(() => expect(screen.getByText("운영 콘솔")).not.toBeNull());
  });

  it("사무소 세션만 있는 사용자는 운영 콘솔을 열 수 없다", async () => {
    server.use(http.get("/api/ops/me", () => mockErrors.forbidden()));
    renderWithQuery(
      <OpsAccessGate>
        <p>운영 콘솔</p>
      </OpsAccessGate>,
    );
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/ops/login"));
    expect(screen.queryByText("운영 콘솔")).toBeNull();
  });

  it.each(["focus", "visibilitychange"])(
    "%s 복귀 후 운영자 인증이 만료되면 보호 화면과 이전 조회 결과를 지운다",
    async (event) => {
      let expired = false;
      server.use(
        http.get("/api/ops/me", () =>
          expired
            ? mockErrors.unauthenticated()
            : Response.json({ operatorId: 1, name: "운영", roles: ["PRIVACY"] }),
        ),
      );
      const { queryClient } = renderWithQuery(
        <OpsAccessGate>
          <p>운영 콘솔</p>
        </OpsAccessGate>,
      );
      await screen.findByText("운영 콘솔");
      const protectedKey = ["ops", "operators", "invitations"];
      const memberKey = ["auth", "context"];
      queryClient.setQueryData(protectedKey, ["기존 조회 결과"]);
      queryClient.setQueryData(memberKey, MOCK_ACTIVE_CONTEXT);

      expired = true;
      window.dispatchEvent(new Event(event));

      await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/ops/login"));
      expect(screen.queryByText("운영 콘솔")).toBeNull();
      expect(queryClient.getQueryData(protectedKey)).toBeUndefined();
      expect(queryClient.getQueryData(memberKey)).toEqual(MOCK_ACTIVE_CONTEXT);
    },
  );

  it("복귀 중 일시적인 인증 조회 오류가 나도 작성 중인 내용은 보존한다", async () => {
    const verify = vi.fn(() => Response.json({ operatorId: 1, name: "운영", roles: ["PRIVACY"] }));
    server.use(http.get("/api/ops/me", verify));
    const { queryClient } = renderWithQuery(
      <OpsAccessGate>
        <label>
          처리 사유 <input />
        </label>
      </OpsAccessGate>,
    );
    const reason = await screen.findByRole<HTMLInputElement>("textbox", { name: "처리 사유" });
    await userEvent.type(reason, "작성 중");
    verify.mockImplementation(() => Response.json({ code: "INTERNAL_ERROR" }, { status: 500 }));

    window.dispatchEvent(new Event("focus"));

    await waitFor(() => expect(queryClient.getQueryState(["ops", "me"])?.status).toBe("error"));
    expect(verify).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("textbox", { name: "처리 사유" })).toBe(reason);
    expect(reason.value).toBe("작성 중");
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  describe("신뢰 기기", () => {
    const locksRequest = vi.fn((_name: string, callback: () => Promise<boolean>) => callback());

    function SessionProbe() {
      const session = useOpsSession();
      return <p>신뢰 기기 {session.trustedDeviceEnabled === true ? "켜짐" : "꺼짐"}</p>;
    }

    /** 세션이 없는 채로 시작하고 갱신에 성공하면 같은 운영자의 세션이 생기는 서버 흉내. */
    function expiredOperatorServer(refresh: "ok" | "rejected") {
      const calls = { refresh: 0 };
      let signedIn = false;
      server.use(
        http.get("/api/ops/me", () =>
          signedIn
            ? Response.json({
                operatorId: 1,
                name: "운영",
                roles: ["OPS"],
                trustedDeviceEnabled: true,
              })
            : mockErrors.unauthenticated(),
        ),
        http.post("/api/ops/auth/refresh", () => {
          calls.refresh += 1;
          if (refresh === "rejected") return mockErrors.unauthenticated();
          signedIn = true;
          return new Response(null, { status: 204 });
        }),
      );
      return calls;
    }

    beforeEach(() => {
      window.localStorage.clear();
      locksRequest.mockClear();
      vi.stubGlobal("navigator", { ...navigator, locks: { request: locksRequest } });
    });
    afterEach(() => vi.unstubAllGlobals());

    it("서버가 켠 기능은 세션에 전달하고 필드가 없으면 꺼짐으로 둔다", async () => {
      server.use(
        http.get("/api/ops/me", () =>
          Response.json({ operatorId: 1, name: "운영", roles: [], trustedDeviceEnabled: true }),
        ),
      );
      const { unmount } = renderWithQuery(
        <OpsAccessGate>
          <SessionProbe />
        </OpsAccessGate>,
      );
      expect(await screen.findByText("신뢰 기기 켜짐")).not.toBeNull();
      unmount();

      server.use(
        http.get("/api/ops/me", () => Response.json({ operatorId: 1, name: "운영", roles: [] })),
      );
      renderWithQuery(
        <OpsAccessGate>
          <SessionProbe />
        </OpsAccessGate>,
      );
      expect(await screen.findByText("신뢰 기기 꺼짐")).not.toBeNull();
    });

    it("새로 열었을 때 세션이 없어도 신뢰 기기로 등록된 같은 운영자면 로그인 화면 없이 콘솔을 연다", async () => {
      writeTrustedDeviceHint(1);
      const calls = expiredOperatorServer("ok");
      renderWithQuery(
        <OpsAccessGate>
          <p>운영 콘솔</p>
        </OpsAccessGate>,
      );
      expect(await screen.findByText("운영 콘솔")).not.toBeNull();
      expect(calls.refresh).toBe(1);
      expect(navigation.replace).not.toHaveBeenCalled();
    });

    it("갱신이 거절되면 로그인 화면으로 보내고 같은 시도를 되풀이하지 않는다", async () => {
      writeTrustedDeviceHint(1);
      const calls = expiredOperatorServer("rejected");
      const { queryClient } = renderWithQuery(
        <OpsAccessGate>
          <p>운영 콘솔</p>
        </OpsAccessGate>,
      );
      await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/ops/login"));
      expect(screen.queryByText("운영 콘솔")).toBeNull();
      expect(calls.refresh).toBe(1);
      expect(readTrustedDeviceHint()).toBeNull();

      await queryClient.refetchQueries({ queryKey: ["ops", "me"] });
      expect(calls.refresh).toBe(1);
    });

    it("신뢰 기기 표시가 없으면 갱신하지 않고 곧바로 로그인 화면으로 보낸다", async () => {
      const calls = expiredOperatorServer("ok");
      renderWithQuery(
        <OpsAccessGate>
          <p>운영 콘솔</p>
        </OpsAccessGate>,
      );
      await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/ops/login"));
      expect(calls.refresh).toBe(0);
    });
  });
});

describe("AccessNoticeScreen", () => {
  it("직원은 대표의 결제 후 접근 상태가 활성으로 바뀌면 자동으로 홈에 진입한다", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      setMockAuthContext(contextOf({ accessCondition: "VERIFIED_UNPAID", role: "AGENT" }));
      renderWithQuery(<AccessNoticeScreen />);
      await screen.findByRole("heading", { name: "대표의 이용 시작을 기다리고 있습니다" });
      expect(screen.queryByRole("link", { name: "구독·결제 시작" })).toBeNull();
      expect(navigation.replace).not.toHaveBeenCalled();
      setMockAuthContext(contextOf({ accessCondition: "ACTIVE", role: "AGENT" }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(15_000);
      });
      await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/home"));
    } finally {
      cleanup();
      vi.useRealTimers();
    }
  });

  it("접근 상태에 맞는 안내와 허용 동작을 보여준다", async () => {
    setMockAuthContext(contextOf({ accessCondition: "VERIFIED_UNPAID", role: "OWNER" }));
    renderWithQuery(<AccessNoticeScreen />);
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "사무소 인증을 완료했습니다" })).not.toBeNull(),
    );
    expect(screen.getByText(/구독·결제에서 요금제와 이용을 시작하는 방법/)).not.toBeNull();
    // 출시 프로모션이 끝난 뒤에도 나오는 안내라 무료 이용을 전제로 말하지 않는다.
    expect(screen.queryByText(/무료/)).toBeNull();
    expect(screen.getByRole("link", { name: "구독·결제 시작" }).getAttribute("href")).toBe(
      "/billing",
    );
    // 승인 직후에는 결제 시작과 로그아웃만 앞에 두고 나머지는 접어 둔다. 경로는 없애지 않는다.
    const more = screen.getByText("직원 초대·계정·지원 문의").closest("details") as HTMLElement;
    expect(more.hasAttribute("open")).toBe(false);
    expect(within(more).getByText("직원 초대·참여 승인").getAttribute("href")).toBe(
      "/members/requests",
    );
    expect(within(more).getByText("내 계정")).not.toBeNull();
    expect(within(more).getByText("지원 문의")).not.toBeNull();
    expect(screen.getByRole("button", { name: "로그아웃" }).closest("details")).toBeNull();
  });

  it("활성 상태면 홈으로 보내고 로그인하지 않았으면 로그인으로 보낸다", async () => {
    const { unmount } = renderWithQuery(<AccessNoticeScreen />);
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/home"));
    unmount();
    navigation.replace.mockClear();
    setMockAuthContext(null);
    renderWithQuery(<AccessNoticeScreen />);
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/login"));
  });

  it("로그아웃하면 로그인 화면으로 보낸다", async () => {
    setMockAuthContext(contextOf({ accessCondition: "REMOVED", removalReason: "REMOVED" }));
    renderWithQuery(<AccessNoticeScreen />);
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "사무소에서 내보내졌습니다" })).not.toBeNull(),
    );
    await userEvent.click(screen.getByRole("button", { name: "로그아웃" }));
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/login"));
  });
});

describe("ReconsentNotice", () => {
  it("바뀐 약관을 보여주고 동의하면 홈으로 보낸다", async () => {
    setMockAuthContext(contextOf({ reconsentRequired: true }));
    renderWithQuery(<ReconsentNotice />);
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "사이로 이용약관이 바뀌었습니다" }),
      ).not.toBeNull(),
    );
    expect(screen.getByText("자동결제 안내 문구가 추가되었습니다")).not.toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "필수 약관에 동의하고 계속" }));
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/home"));
  });

  it("권리 요청과 지원 문의 링크와 로그아웃을 함께 보여준다", async () => {
    setMockAuthContext(contextOf({ reconsentRequired: true }));
    renderWithQuery(<ReconsentNotice />);
    expect(
      (await screen.findByRole("link", { name: "개인정보 권리 요청" })).getAttribute("href"),
    ).toBe("/privacy-requests");
    expect(screen.getByRole("link", { name: "지원 문의" }).getAttribute("href")).toBe("/support");
    await userEvent.click(screen.getByRole("button", { name: "로그아웃" }));
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/login"));
  });

  it("재동의할 항목이 없으면 홈으로 보낸다", async () => {
    renderWithQuery(<ReconsentNotice />);
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/home"));
  });

  it("그 사이 약관이 다시 바뀌면 알리고 목록을 다시 불러온다", async () => {
    setMockAuthContext(contextOf({ reconsentRequired: true }));
    let reads = 0;
    server.use(
      http.post("/api/me/terms-agreements", () =>
        Response.json(
          { code: "TERMS_VERSION_CHANGED", message: "바뀜", changedItems: [] },
          { status: 409 },
        ),
      ),
    );
    server.events.on("request:start", ({ request }) => {
      if (request.url.endsWith("/api/me/terms-reconsent")) reads += 1;
    });
    renderWithQuery(<ReconsentNotice />);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "필수 약관에 동의하고 계속" })).not.toBeNull(),
    );
    await userEvent.click(screen.getByRole("button", { name: "필수 약관에 동의하고 계속" }));
    await waitFor(() =>
      expect(screen.getByText(/그 사이 약관이 다시 바뀌었습니다/)).not.toBeNull(),
    );
    await waitFor(() => expect(reads).toBeGreaterThanOrEqual(2));
  });
});

describe("AuthEventsProvider", () => {
  function renderProvider() {
    const provider = (message: string) => (
      <AuthEventsProvider>
        <p>{message}</p>
      </AuthEventsProvider>
    );
    const view = renderWithQuery(provider("화면"));
    return {
      ...view,
      navigateTo(path: string) {
        navigation.pathname = path;
        view.rerender(
          <QueryClientProvider client={view.queryClient}>
            {provider("새 화면")}
          </QueryClientProvider>,
        );
      },
    };
  }

  it("회원 세션이 만료되면 이전 화면과 캐시를 지우고 로그인에 도착할 때까지 숨긴다", async () => {
    const { queryClient, navigateTo } = renderProvider();
    queryClient.setQueryData(["auth", "context"], MOCK_ACTIVE_CONTEXT);
    queryClient.setQueryData(["work"], ["사무소의 업무"]);
    server.use(http.get("/api/work", () => mockErrors.unauthenticated()));
    await expect(apiFetch("/api/work")).rejects.toMatchObject({ status: 401 });
    await waitFor(() =>
      expect(screen.getByRole("dialog", { name: "로그인 시간이 끝났습니다" })).not.toBeNull(),
    );
    expect(screen.queryByText("화면")).toBeNull();
    expect(queryClient.getQueryData(["work"])).toBeUndefined();
    await expect(apiFetch("/api/work")).rejects.toMatchObject({ status: 401 });
    expect(navigation.replace).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "로그인하기" }));
    expect(navigation.replace).toHaveBeenCalledWith("/login");
    expect(screen.queryByText("화면")).toBeNull();
    expect(screen.getByRole("dialog", { name: "로그인 시간이 끝났습니다" })).not.toBeNull();

    navigateTo("/login");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("새 화면")).not.toBeNull();
  });

  it("운영자 API가 세션 만료를 알리면 대화상자 뒤에도 이전 화면을 표시하지 않는다", async () => {
    navigation.pathname = "/ops/operators/invitations";
    const { queryClient } = renderProvider();
    queryClient.setQueryData(["ops", "me"], { operatorId: 1, name: "운영", roles: [] });
    server.use(http.get("/api/ops/operator-invitations", () => mockErrors.unauthenticated()));

    await expect(apiFetch("/api/ops/operator-invitations")).rejects.toMatchObject({ status: 401 });

    expect(await screen.findByRole("dialog", { name: "로그인 시간이 끝났습니다" })).not.toBeNull();
    expect(screen.queryByText("화면")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "로그인하기" }));
    expect(navigation.replace).toHaveBeenCalledWith("/ops/login");
  });

  it("브라우저 뒤로 가기로 로그인에 도착한 회원의 만료 상태를 정리한다", async () => {
    const { queryClient, navigateTo } = renderProvider();
    queryClient.setQueryData(["auth", "context"], MOCK_ACTIVE_CONTEXT);
    server.use(http.get("/api/work", () => mockErrors.unauthenticated()));
    await expect(apiFetch("/api/work")).rejects.toMatchObject({ status: 401 });

    navigateTo("/login");
    expect(await screen.findByRole("dialog", { name: "로그인 시간이 끝났습니다" })).not.toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "로그인하기" }));
    navigateTo("/home");

    expect(navigation.replace).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("새 화면")).not.toBeNull();
  });

  it("만료된 요청의 늦은 재인증 응답이 다음 요청을 완료하지 않는다", async () => {
    const pendingResponse =
      Promise.withResolvers<Awaited<ReturnType<typeof AuthContextApi.stepUpWithPassword>>>();
    const stepUpApi = vi
      .spyOn(AuthContextApi, "stepUpWithPassword")
      .mockReturnValueOnce(pendingResponse.promise);
    const user = userEvent.setup();
    const { queryClient, navigateTo } = renderProvider();
    const requestStepUp = getStepUpHandler();
    if (!requestStepUp) throw new Error("재인증 처리기가 없습니다.");
    queryClient.setQueryData(["auth", "context"], MOCK_ACTIVE_CONTEXT);

    try {
      let first: Promise<boolean> | undefined;
      act(() => {
        first = requestStepUp();
      });
      const firstDialog = await screen.findByRole("dialog", { name: "본인 확인이 필요합니다" });
      await user.type(within(firstDialog).getByLabelText("비밀번호"), "example-password");
      await user.click(within(firstDialog).getByRole("button", { name: /^확인$/ }));
      await waitFor(() => expect(stepUpApi).toHaveBeenCalledOnce());

      server.use(http.get("/api/work", () => mockErrors.unauthenticated()));
      await expect(apiFetch("/api/work")).rejects.toMatchObject({ status: 401 });
      await expect(first).resolves.toBe(false);
      await user.click(await screen.findByRole("button", { name: "로그인하기" }));
      navigateTo("/login");
      navigateTo("/properties");
      queryClient.setQueryData(["auth", "context"], MOCK_ACTIVE_CONTEXT);

      const onSecondComplete = vi.fn();
      act(() => {
        void requestStepUp().then(onSecondComplete);
      });
      const secondDialog = await screen.findByRole("dialog", { name: "본인 확인이 필요합니다" });
      await act(async () => {
        pendingResponse.resolve({
          stepUpValid: true,
          stepUpExpiresAt: "2026-12-07T09:10:00+09:00",
        });
      });
      expect(onSecondComplete).not.toHaveBeenCalled();
      expect(screen.getByRole("dialog", { name: "본인 확인이 필요합니다" })).toBe(secondDialog);
      await user.click(within(secondDialog).getByRole("button", { name: "취소" }));
      await waitFor(() => expect(onSecondComplete).toHaveBeenCalledWith(false));
    } finally {
      stepUpApi.mockRestore();
    }
  });

  it("로그인한 적이 없으면 대화상자 없이 로그인으로 보낸다", async () => {
    renderProvider();
    server.use(http.get("/api/work", () => mockErrors.unauthenticated()));
    await expect(apiFetch("/api/work")).rejects.toMatchObject({ status: 401 });
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/login"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("세션 만료 때 보던 회원 화면의 경로만 복귀용으로 저장한다(쿼리·링크 토큰 경로 제외)", async () => {
    navigation.pathname = "/customers/12";
    confirmSessionPrincipalInTab("member", { userId: 7, officeId: 12 });
    const { queryClient } = renderProvider();
    queryClient.setQueryData(["auth", "context"], MOCK_ACTIVE_CONTEXT);
    window.history.replaceState(null, "", "/customers/12?token=secret-one-time#frag");
    server.use(http.get("/api/work", () => mockErrors.unauthenticated()));
    await expect(apiFetch("/api/work")).rejects.toMatchObject({ status: 401 });
    await userEvent.click(await screen.findByRole("button", { name: "로그인하기" }));
    expect(navigation.replace).toHaveBeenCalledWith("/login");
    const saved = window.sessionStorage.getItem("sairo.login.return") ?? "";
    expect(saved).toContain("/customers/12");
    expect(saved).not.toContain("secret-one-time");
    // 세션이 끝난 주체의 번호만 함께 저장되고 이메일 같은 개인정보는 없다.
    expect(JSON.parse(saved)).toMatchObject({ userId: 7, officeId: 12 });
    expect(saved).not.toContain("@");
    window.history.replaceState(null, "", "/");
  });

  it("다른 탭이 브라우저 저장소의 주체를 바꿔도 이 탭이 확인한 주체로만 저장한다", async () => {
    navigation.pathname = "/customers/12";
    confirmSessionPrincipalInTab("member", { userId: 7, officeId: 12 });
    // 다른 탭이 새 계정으로 로그인해 공유 저장소에 새 주체를 기록한 상황이다.
    rememberSessionPrincipal("member", { userId: 99, officeId: 40 });
    const { queryClient } = renderProvider();
    queryClient.setQueryData(["auth", "context"], MOCK_ACTIVE_CONTEXT);
    server.use(http.get("/api/work", () => mockErrors.unauthenticated()));
    await expect(apiFetch("/api/work")).rejects.toMatchObject({ status: 401 });
    await screen.findByRole("button", { name: "로그인하기" });
    const saved = JSON.parse(window.sessionStorage.getItem("sairo.login.return") ?? "{}");
    expect(saved).toMatchObject({ path: "/customers/12", userId: 7, officeId: 12 });
  });

  it("이 탭이 확인한 주체가 없으면 다른 탭이 기록한 저장소 값이 있어도 저장하지 않는다", async () => {
    navigation.pathname = "/customers/12";
    rememberSessionPrincipal("member", { userId: 99, officeId: 40 });
    // 이 탭의 내 정보 조회가 끝나지 않는 상황을 만들어 확인값이 생기지 않게 한다.
    server.use(http.get("/api/me", () => new Promise<never>(() => {})));
    const { queryClient } = renderProvider();
    queryClient.setQueryData(["auth", "context"], MOCK_ACTIVE_CONTEXT);
    server.use(http.get("/api/work", () => mockErrors.unauthenticated()));
    await expect(apiFetch("/api/work")).rejects.toMatchObject({ status: 401 });
    await screen.findByRole("button", { name: "로그인하기" });
    expect(window.sessionStorage.getItem("sairo.login.return")).toBeNull();
  });

  it("같은 탭에서 다른 계정으로 바뀐 뒤 새 주체를 확인하기 전에 만료되면 이전 계정으로 저장하지 않는다", async () => {
    navigation.pathname = "/customers/12";
    server.use(http.get("/api/me", () => HttpResponse.json({ userId: 7, id: 7 })));
    const { queryClient } = renderProvider();
    queryClient.setQueryData(["auth", "context"], MOCK_ACTIVE_CONTEXT);
    confirmSessionPrincipalInTab("member", { userId: 7, officeId: 12 });
    // 이 탭에서 로그아웃·재로그인으로 조회가 비워지고 새 계정(B)의 내 정보 확인은 끝나지 않는 상황이다.
    server.use(http.get("/api/me", () => new Promise<never>(() => {})));
    queryClient.clear();
    queryClient.setQueryData(["auth", "context"], MOCK_ACTIVE_CONTEXT);
    server.use(http.get("/api/work", () => mockErrors.unauthenticated()));
    await expect(apiFetch("/api/work")).rejects.toMatchObject({ status: 401 });
    await screen.findByRole("button", { name: "로그인하기" });
    expect(window.sessionStorage.getItem("sairo.login.return")).toBeNull();
  });

  it("접근 상태 조회가 401로 끝나 오류 상태로 남아도 이 탭이 확인한 이전 주체를 쓰지 않는다", async () => {
    navigation.pathname = "/customers/12";
    server.use(http.get("/api/me", () => HttpResponse.json({ userId: 7, id: 7 })));
    const { queryClient } = renderProvider();
    queryClient.setQueryData(["auth", "context"], MOCK_ACTIVE_CONTEXT);
    confirmSessionPrincipalInTab("member", { userId: 7, officeId: 12 });
    expect(readConfirmedSessionPrincipal("member")).toEqual({ userId: 7, officeId: 12 });
    await queryClient
      .fetchQuery({
        queryKey: ["auth", "context"],
        queryFn: () => Promise.reject(new ApiError(401, { code: "UNAUTHENTICATED", message: "x" })),
        staleTime: 0,
      })
      .catch(() => undefined);
    await waitFor(() => expect(readConfirmedSessionPrincipal("member")).toBeNull());
  });

  it("401 뒤 같은 접근 상태로 회복하면 이 탭의 주체를 다시 확인한다", async () => {
    navigation.pathname = "/customers/12";
    // 내 정보 응답은 모의 서버의 기본 응답을 쓴다(계약 스키마를 모두 채운 값).
    const { queryClient } = renderProvider();
    queryClient.setQueryData(["auth", "context"], MOCK_ACTIVE_CONTEXT);
    await waitFor(() => expect(readConfirmedSessionPrincipal("member")).not.toBeNull());
    const confirmed = readConfirmedSessionPrincipal("member");
    await queryClient
      .fetchQuery({
        queryKey: ["auth", "context"],
        queryFn: () => Promise.reject(new ApiError(401, { code: "UNAUTHENTICATED", message: "x" })),
        staleTime: 0,
      })
      .catch(() => undefined);
    await waitFor(() => expect(readConfirmedSessionPrincipal("member")).toBeNull());
    // 같은 값으로 성공해도 확인 기록이 남아 있으면 주체를 다시 읽지 않아 비어 있게 된다.
    await queryClient.fetchQuery({
      queryKey: ["auth", "context"],
      queryFn: () => Promise.resolve(MOCK_ACTIVE_CONTEXT),
      staleTime: 0,
    });
    await waitFor(() => expect(readConfirmedSessionPrincipal("member")).toEqual(confirmed));
  });

  it("세션이 끝난 주체를 알 수 없으면 복귀 경로를 저장하지 않는다", async () => {
    navigation.pathname = "/customers/12";
    server.use(http.get("/api/me", () => new Promise<never>(() => {})));
    const { queryClient } = renderProvider();
    queryClient.setQueryData(["auth", "context"], MOCK_ACTIVE_CONTEXT);
    server.use(http.get("/api/work", () => mockErrors.unauthenticated()));
    await expect(apiFetch("/api/work")).rejects.toMatchObject({ status: 401 });
    await screen.findByRole("button", { name: "로그인하기" });
    expect(window.sessionStorage.getItem("sairo.login.return")).toBeNull();
  });

  it("경로에 링크 토큰이 든 공개 링크는 복귀 경로로 저장하지 않는다", async () => {
    navigation.pathname = "/visit-responses/one-time-token";
    confirmSessionPrincipalInTab("member", { userId: 7, officeId: 12 });
    renderProvider();
    server.use(http.get("/api/work", () => mockErrors.unauthenticated()));
    await expect(apiFetch("/api/work")).rejects.toMatchObject({ status: 401 });
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/login"));
    expect(window.sessionStorage.getItem("sairo.login.return")).toBeNull();
  });

  it("403 RECONSENT_REQUIRED를 받으면 재동의 화면으로 보낸다", async () => {
    renderProvider();
    server.use(http.get("/api/work", () => mockErrors.reconsentRequired()));
    await expect(apiFetch("/api/work")).rejects.toMatchObject({ status: 403 });
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/reconsent"));
  });

  it("쓰기 제한 응답 뒤 접근 상태를 다시 조회해 현재 화면을 읽기 전용으로 바꾼다", async () => {
    let writes = 0;
    server.use(
      http.post("/api/work", () => {
        writes += 1;
        setMockAuthContext(contextOf({ accessCondition: "PAYMENT_OVERDUE" }));
        return Response.json(
          { code: "OFFICE_WRITE_RESTRICTED", message: "읽기 전용" },
          { status: 403 },
        );
      }),
    );
    renderWithQuery(
      <AuthEventsProvider>
        <OfficeAccessGate>
          <AccessProbe />
        </OfficeAccessGate>
      </AuthEventsProvider>,
    );
    await screen.findByText("업무 화면 AGENT 쓰기가능");
    await expect(apiFetch("/api/work", { method: "POST" })).rejects.toMatchObject({ status: 403 });
    await screen.findByText(/업무 화면 AGENT 읽기/);
    expect(writes).toBe(1);
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it("재인증 대화상자에서 비밀번호를 확인하면 막혔던 요청이 이어서 성공한다", async () => {
    renderProvider();
    let calls = 0;
    server.use(
      http.post("/api/payment-method", () => {
        calls += 1;
        return calls === 1 ? mockErrors.stepUpRequired() : Response.json({ changed: true });
      }),
    );
    const request = apiFetch("/api/payment-method", { method: "POST" });
    await waitFor(() =>
      expect(screen.getByRole("dialog", { name: "본인 확인이 필요합니다" })).not.toBeNull(),
    );
    await userEvent.type(screen.getByLabelText("비밀번호"), "mock-password-1");
    await userEvent.click(screen.getByRole("button", { name: "확인" }));
    await expect(request).resolves.toEqual({ changed: true });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(calls).toBe(2);
  });

  it("비밀번호를 비워 두면 서버에 묻지 않고 안내한다", async () => {
    renderProvider();
    let calls = 0;
    server.use(
      http.post("/api/payment-method", () => {
        calls += 1;
        return mockErrors.stepUpRequired();
      }),
      http.post("/api/auth/step-up/password", () => {
        calls += 100;
        return mockErrors.invalidCredentials();
      }),
    );
    const settled = apiFetch("/api/payment-method", { method: "POST" }).catch(
      (error: unknown) => error,
    );
    await waitFor(() => expect(screen.getByRole("dialog")).not.toBeNull());
    await userEvent.click(screen.getByRole("button", { name: "확인" }));
    expect(await screen.findByText("비밀번호를 입력해 주세요.")).not.toBeNull();
    expect(calls).toBe(1);
    await userEvent.click(screen.getByRole("button", { name: "취소" }));
    await settled;
  });

  it("비밀번호가 틀리면 대화상자에 오류를 보이고 취소하면 원래 오류가 난다", async () => {
    renderProvider();
    server.use(http.post("/api/payment-method", () => mockErrors.stepUpRequired()));
    const request = apiFetch("/api/payment-method", { method: "POST" });
    const settled = request.catch((error: unknown) => error);
    await waitFor(() =>
      expect(screen.getByRole("dialog", { name: "본인 확인이 필요합니다" })).not.toBeNull(),
    );
    await userEvent.type(screen.getByLabelText("비밀번호"), "wrong");
    await userEvent.click(screen.getByRole("button", { name: "확인" }));
    await waitFor(() => expect(screen.getByText("비밀번호가 맞지 않습니다.")).not.toBeNull());
    await userEvent.click(screen.getByRole("button", { name: "취소" }));
    await expect(settled).resolves.toMatchObject({ code: "STEP_UP_REQUIRED" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
