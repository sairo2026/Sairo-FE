// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { MOCK_ACTIVE_CONTEXT, resetMockAuthState } from "@/mocks/handlers/auth";
import { server, startMockServer } from "@/mocks/server";
import { OfficeAccessGate } from "@/features/auth/components/office-access-gate";
import { AuthEventsProvider } from "@/features/auth/components/auth-events-provider";
import { subscribeApiAuthEvents } from "@/shared/api/auth-events";
import { resetGuardedPrefetch } from "@/features/auth/model/guarded-prefetch";
import { rememberSessionPrincipal } from "@/shared/session/session-principal";
import { createQueryClient } from "@/shared/api/query-client";
import { customerKeys, prefetchInitialCustomerList } from "../hooks/customer-queries";
import { CustomerListScreen } from "./customer-list-screen";

const navigation = vi.hoisted(() => ({ replace: vi.fn(), pathname: "/customers" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: navigation.replace }),
  usePathname: () => navigation.pathname,
  useSearchParams: () => new URLSearchParams(),
}));

let stop: () => void;
beforeAll(() => {
  stop = startMockServer();
});
afterEach(() => {
  cleanup();
  resetGuardedPrefetch();
  for (const fn of cleanups.splice(0)) fn();
  window.localStorage.clear();
  server.resetHandlers();
  resetMockAuthState();
  navigation.replace.mockClear();
});
afterAll(() => stop());

/** 기본 모의 응답을 그대로 쓰고 목록 요청 횟수만 센다. */
function setup(authResponse: () => Response | Promise<Response>) {
  const listBodies: unknown[] = [];
  const onStart = ({ request }: { request: Request }) => {
    if (request.method === "POST" && new URL(request.url).pathname === "/api/customers/slice") {
      listBodies.push(request.url);
    }
  };
  server.events.on("request:start", onStart);
  cleanups.push(() => server.events.removeListener("request:start", onStart));
  server.use(http.get("/api/auth/context", () => authResponse()));
  return { listBodies };
}

const cleanups: Array<() => void> = [];

/** 이 브라우저가 기억한 주체. 모의 내 정보(userId 7)·접근 상태(officeId 12)와 같다. */
function remember(principal = { userId: 7, officeId: 12 }) {
  rememberSessionPrincipal("member", principal);
}

function renderGate(prefetch?: typeof prefetchInitialCustomerList) {
  const queryClient = createQueryClient();
  const view = render(
    <QueryClientProvider client={queryClient}>
      <AuthEventsProvider>
        <OfficeAccessGate prefetch={prefetch}>
          <CustomerListScreen />
        </OfficeAccessGate>
      </AuthEventsProvider>
    </QueryClientProvider>,
  );
  return { queryClient, ...view };
}

describe("고객 목록 미리 읽기", () => {
  it("접근 상태 응답을 기다리는 동안 첫 목록 요청이 먼저 나가고 화면이 열려도 다시 요청하지 않는다", async () => {
    let releaseAuth: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      releaseAuth = resolve;
    });
    remember();
    const { listBodies } = setup(async () => {
      await gate;
      return HttpResponse.json(MOCK_ACTIVE_CONTEXT);
    });
    renderGate(prefetchInitialCustomerList);
    // 접근 상태가 아직 오지 않았는데도 목록 요청은 이미 나갔다.
    await waitFor(() => expect(listBodies).toHaveLength(1));
    expect(screen.queryByRole("heading", { name: "고객 관리" })).toBeNull();
    releaseAuth();
    expect(await screen.findByRole("heading", { name: "고객 관리" })).toBeTruthy();
    // 화면이 같은 키의 결과를 쓰므로 첫 목록 요청은 한 번뿐이다.
    await waitFor(() => expect(listBodies).toHaveLength(1));
  });

  it("미리 읽기를 쓰지 않으면 접근 상태 확인이 끝난 뒤에야 목록 요청이 나간다", async () => {
    let releaseAuth: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      releaseAuth = resolve;
    });
    const { listBodies } = setup(async () => {
      await gate;
      return HttpResponse.json(MOCK_ACTIVE_CONTEXT);
    });
    renderGate();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(listBodies).toHaveLength(0);
    releaseAuth();
    await waitFor(() => expect(listBodies).toHaveLength(1));
  });

  it("미리 읽기와 화면이 쓰는 첫 목록 키·본문이 같다", async () => {
    remember();
    const { listBodies } = setup(() => HttpResponse.json(MOCK_ACTIVE_CONTEXT));
    const { queryClient } = renderGate(prefetchInitialCustomerList);
    await waitFor(() => expect(listBodies).toHaveLength(1));
    expect(await screen.findByRole("heading", { name: "고객 관리" })).toBeTruthy();
    const keys = queryClient
      .getQueryCache()
      .findAll({ queryKey: customerKeys.all })
      .filter((query) => query.queryKey[1] === "slice");
    // 화면이 다른 키로 목록을 다시 요청했다면 키가 둘이 된다.
    expect(keys).toHaveLength(1);
    expect(listBodies).toHaveLength(1);
  });

  it("기억한 로그인 주체가 없으면 미리 읽지 않고 접근 상태 확인 뒤에 일반 조회를 보낸다", async () => {
    let releaseAuth: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      releaseAuth = resolve;
    });
    const { listBodies } = setup(async () => {
      await gate;
      return HttpResponse.json(MOCK_ACTIVE_CONTEXT);
    });
    renderGate(prefetchInitialCustomerList);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(listBodies).toHaveLength(0);
    releaseAuth();
    expect(await screen.findByRole("heading", { name: "고객 관리" })).toBeTruthy();
    await waitFor(() => expect(listBodies).toHaveLength(1));
  });

  it.each([
    ["사무소가 다른", { userId: 7, officeId: 99 }],
    ["사용자가 다른", { userId: 8, officeId: 12 }],
  ])(
    "기억한 주체와 %s 접근 결과면 미리 읽은 목록을 버리고 일반 조회를 다시 보낸다",
    async (_name, principal) => {
      remember(principal);
      const { listBodies } = setup(() => HttpResponse.json(MOCK_ACTIVE_CONTEXT));
      const { queryClient } = renderGate(prefetchInitialCustomerList);
      expect(await screen.findByRole("heading", { name: "고객 관리" })).toBeTruthy();
      // 사전 조회 1회 + 화면 조회가 새로 보낸 일반 조회 1회. 사전 조회 결과는 쓰이지 않았다.
      await waitFor(() => expect(listBodies).toHaveLength(2));
      const slice = queryClient
        .getQueryCache()
        .findAll({ queryKey: customerKeys.all })
        .filter((query) => query.queryKey[1] === "slice");
      expect(slice).toHaveLength(1);
      expect(slice[0]?.state.status).toBe("success");
    },
  );

  it("접근이 허용된 뒤 미리 읽은 목록이 401이면 결과를 버리고 인증 처리를 포함한 일반 조회로 다시 읽는다", async () => {
    remember();
    const events: unknown[] = [];
    const unsubscribe = subscribeApiAuthEvents((event) => events.push(event));
    const { listBodies } = setup(() => HttpResponse.json(MOCK_ACTIVE_CONTEXT));
    server.use(
      http.post("/api/customers/slice", () =>
        HttpResponse.json({ code: "UNAUTHENTICATED", message: "x" }, { status: 401 }),
      ),
    );
    renderGate(prefetchInitialCustomerList);
    await waitFor(() => expect(listBodies).toHaveLength(2));
    // 화면이 연 일반 조회는 전역 세션 처리를 건드린다(사전 조회는 건드리지 않았다).
    await waitFor(() => expect(events.length).toBeGreaterThan(0));
    unsubscribe();
  });

  it("접근 허용이 먼저 도착해 화면이 열린 뒤 미리 읽은 목록이 401로 끝나도 화면 조회가 일반 조회로 다시 읽는다", async () => {
    remember();
    const events: unknown[] = [];
    const unsubscribe = subscribeApiAuthEvents((event) => events.push(event));
    let releaseList: () => void = () => undefined;
    const listGate = new Promise<void>((resolve) => {
      releaseList = resolve;
    });
    const { listBodies } = setup(() => HttpResponse.json(MOCK_ACTIVE_CONTEXT));
    // 첫 목록 요청(사전 조회)만 늦게 401로 끝나고, 이후 요청은 기본 모의 응답을 쓴다.
    server.use(
      http.post(
        "/api/customers/slice",
        async () => {
          await listGate;
          return HttpResponse.json({ code: "UNAUTHENTICATED", message: "x" }, { status: 401 });
        },
        { once: true },
      ),
    );
    renderGate(prefetchInitialCustomerList);
    // 접근 상태는 허용으로 먼저 끝났고 화면 조회는 사전 조회를 기다리는 중이다.
    await waitFor(() => expect(listBodies).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 150));
    releaseList();
    // 사전 조회가 401로 끝나도 화면 조회가 오류로 멈추지 않고 일반 조회를 새로 보낸다.
    await waitFor(() => expect(listBodies).toHaveLength(2));
    expect(await screen.findByRole("heading", { name: "고객 관리" })).toBeTruthy();
    expect(screen.queryByText(/다시 시도/)).toBeNull();
    unsubscribe();
  });

  it("접근 상태가 이미 캐시에 있으면 미리 읽지 않고 화면이 일반 조회만 한 번 보낸다", async () => {
    remember();
    const { listBodies } = setup(() => HttpResponse.json(MOCK_ACTIVE_CONTEXT));
    const queryClient = createQueryClient();
    const { authContextQueryKey } = await import("@/shared/session/auth-context-key");
    queryClient.setQueryData(authContextQueryKey, () => MOCK_ACTIVE_CONTEXT);
    render(
      <QueryClientProvider client={queryClient}>
        <AuthEventsProvider>
          <OfficeAccessGate prefetch={prefetchInitialCustomerList}>
            <CustomerListScreen />
          </OfficeAccessGate>
        </AuthEventsProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByRole("heading", { name: "고객 관리" })).toBeTruthy();
    await waitFor(() => expect(listBodies).toHaveLength(1));
  });

  it("접근 상태가 로그인 필요(401)면 목록 결과를 쓰지 않고 로그인으로 보내며 세션 만료 처리를 띄우지 않는다", async () => {
    remember();
    const { listBodies } = setup(() =>
      HttpResponse.json({ code: "UNAUTHENTICATED", message: "x" }, { status: 401 }),
    );
    server.use(
      http.post("/api/customers/slice", () =>
        HttpResponse.json({ code: "UNAUTHENTICATED", message: "x" }, { status: 401 }),
      ),
    );
    const events: unknown[] = [];
    const unsubscribe = subscribeApiAuthEvents((event) => events.push(event));
    renderGate(prefetchInitialCustomerList);
    await waitFor(() => expect(navigation.replace).toHaveBeenCalled());
    // 미리 읽기가 거절돼도 세션 만료·재동의 같은 전역 이벤트는 발생하지 않는다.
    await waitFor(() => expect(listBodies).toHaveLength(1));
    expect(events).toEqual([]);
    unsubscribe();
    expect(screen.queryByRole("heading", { name: "고객 관리" })).toBeNull();
  });

  it("접근 판정이 허용이 아니면 미리 읽은 목록을 화면에 그리지 않는다", async () => {
    navigation.pathname = "/customers";
    remember();
    setup(() =>
      HttpResponse.json({
        ...MOCK_ACTIVE_CONTEXT,
        accessCondition: "PRE_VERIFICATION",
        role: null,
      }),
    );
    const { container } = renderGate(prefetchInitialCustomerList);
    await waitFor(() => expect(navigation.replace).toHaveBeenCalled());
    expect(container.textContent).not.toContain("고객 등록");
  });
});
