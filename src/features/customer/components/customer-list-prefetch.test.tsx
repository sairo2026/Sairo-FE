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
  for (const fn of cleanups.splice(0)) fn();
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

  it("접근 상태가 로그인 필요(401)면 목록 결과를 쓰지 않고 로그인으로 보내며 세션 만료 처리를 띄우지 않는다", async () => {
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
