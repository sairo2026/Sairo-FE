// @vitest-environment jsdom
import { QueryClientProvider, QueryObserver } from "@tanstack/react-query";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/shared/api/api-error";
import { emitApiAuthEvent } from "@/shared/api/auth-events";
import { createQueryClient } from "@/shared/api/query-client";
import { SESSION_CHANNEL_NAME, announceSessionChange } from "@/shared/session/session-broadcast";
import {
  readTabPrincipalEpoch,
  SESSION_PRINCIPAL_STORAGE_PREFIX,
  consumeSessionChangeAnnounced,
} from "@/shared/session/session-principal";
import {
  clearUnconfirmedHandovers,
  readUnconfirmedHandoverRaw,
  rememberUnconfirmedHandover,
} from "@/shared/session/unconfirmed-handover";
import { authContextQueryKey, operatorQueryKey } from "../hooks/use-auth-context";
import type * as AccountApi from "../api/account.api";
import { loadSignupDraft, saveSignupDraft } from "../model/signup-draft";
import { AuthEventsProvider } from "./auth-events-provider";

const navigation = vi.hoisted(() => ({
  replace: vi.fn(),
  pathname: "/properties",
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: navigation.replace }),
  usePathname: () => navigation.pathname,
}));

const account = vi.hoisted(() => ({ userId: 1 }));

vi.mock("../api/account.api", async (importOriginal) => ({
  ...(await importOriginal<typeof AccountApi>()),
  fetchMe: vi.fn(async () => ({ userId: account.userId })),
}));

const channels: BroadcastChannel[] = [];

beforeEach(() => {
  navigation.replace.mockClear();
  navigation.pathname = "/properties";
  account.userId = 1;
  window.localStorage.clear();
  consumeSessionChangeAnnounced("member");
  consumeSessionChangeAnnounced("operator");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  for (const channel of channels.splice(0)) channel.close();
});

function renderTab(seed: (client: ReturnType<typeof createQueryClient>) => void) {
  const queryClient = createQueryClient();
  seed(queryClient);
  const view = render(
    <QueryClientProvider client={queryClient}>
      <AuthEventsProvider>
        <p>화면</p>
      </AuthEventsProvider>
    </QueryClientProvider>,
  );
  return { queryClient, unmount: view.unmount };
}

function renderProvider(seed: (client: ReturnType<typeof createQueryClient>) => void) {
  return renderTab(seed).queryClient;
}

type BroadcastRecord = { type: string; scope: string; source: string; at: number };

/** 다른 탭에서 듣는 것처럼 이 브라우저에 오가는 로그인·로그아웃 알림을 모은다. */
function listenBroadcasts(): BroadcastRecord[] {
  const received: BroadcastRecord[] = [];
  const channel = new BroadcastChannel(SESSION_CHANNEL_NAME);
  channels.push(channel);
  channel.onmessage = (event: MessageEvent) => received.push(event.data as BroadcastRecord);
  return received;
}

function storedPrincipal(scope: "member" | "operator") {
  const value = window.localStorage.getItem(`${SESSION_PRINCIPAL_STORAGE_PREFIX}${scope}`);
  return value ? (JSON.parse(value) as { userId: number; officeId: number | null }) : null;
}

function rememberPrincipal(scope: "member" | "operator", userId: number, officeId: number | null) {
  window.localStorage.setItem(
    `${SESSION_PRINCIPAL_STORAGE_PREFIX}${scope}`,
    JSON.stringify({ userId, officeId }),
  );
}

function memberContext(officeId: number) {
  return { accessCondition: "ACTIVE", officeId, role: "OWNER", reconsentRequired: false };
}

async function settle() {
  await new Promise((resolve) => setTimeout(resolve, 50));
}

function sendFromOtherTab(type: "signed-out" | "signed-in", scope: "member" | "operator") {
  const channel = new BroadcastChannel(SESSION_CHANNEL_NAME);
  channels.push(channel);
  channel.postMessage({ type, scope, source: "other-tab", at: Date.now() });
}

function seedMember(client: ReturnType<typeof createQueryClient>) {
  client.setQueryData(authContextQueryKey, { userId: 1 });
  client.setQueryData(["properties", "list"], { items: [{ propertyId: 7 }] });
}

describe("가입 입력의 세션 경계", () => {
  const draft = { name: "가입 시험", email: "signup@example.com", phone: "010-1234-5678" };

  it.each(["signed-in", "signed-out"] as const)(
    "이 탭의 회원 %s 후 입력을 다시 쓰지 않는다",
    (type) => {
      renderProvider(() => {});
      saveSignupDraft(draft);
      expect(loadSignupDraft()).toEqual(draft);
      act(() => announceSessionChange({ type, scope: "member" }));
      expect(loadSignupDraft()).toEqual({ name: "", email: "", phone: "" });
    },
  );

  it("다른 탭에서 회원 계정이 바뀌면 아직 비회원인 이 탭의 가입 입력도 지운다", async () => {
    renderProvider(() => {});
    saveSignupDraft(draft);
    sendFromOtherTab("signed-in", "member");
    await vi.waitFor(() => expect(loadSignupDraft().name).toBe(""));
  });

  it("회원 세션이 만료되면 입력을 지운다", () => {
    renderProvider(seedMember);
    saveSignupDraft(draft);
    act(() =>
      emitApiAuthEvent({
        type: "session-expired",
        error: new ApiError(401, { code: "UNAUTHENTICATED", message: "로그인 필요" }),
      }),
    );
    expect(loadSignupDraft().name).toBe("");
  });
});

describe("결과를 모르는 인계의 세션 경계", () => {
  const first = { userId: 1, officeId: 12 };
  const second = { userId: 2, officeId: 12 };

  function remember(principal: typeof first) {
    rememberUnconfirmedHandover(principal, 2, {
      request: { toMembershipId: 1, kinds: ["TASK"] },
      key: "handover-key",
      sentAt: new Date().getTime(),
    });
  }

  afterEach(() => clearUnconfirmedHandovers());

  it("이 탭에서 로그아웃하면 지운다", () => {
    remember(first);
    act(() => announceSessionChange({ type: "signed-out", scope: "member" }));
    expect(readUnconfirmedHandoverRaw(first, 2)).toBeNull();
  });

  it("다른 탭에서 로그아웃하면 지운다", async () => {
    renderProvider(() => {});
    remember(first);
    sendFromOtherTab("signed-out", "member");
    await vi.waitFor(() => expect(readUnconfirmedHandoverRaw(first, 2)).toBeNull());
  });

  it("로그인한 계정을 확인하면 다른 계정 것만 지운다", async () => {
    remember(first);
    remember(second);
    account.userId = 2;
    renderProvider((client) => client.setQueryData(authContextQueryKey, memberContext(12)));
    await vi.waitFor(() => expect(readUnconfirmedHandoverRaw(first, 2)).toBeNull());
    expect(readUnconfirmedHandoverRaw(second, 2)).not.toBeNull();
  });
});

describe("앱 회원 세션 만료", () => {
  it("회원 화면에서 운영자 요청의 만료가 도착해도 새 세션을 유지한다", () => {
    const sessionExpired = vi.fn();
    vi.stubGlobal("__sairoShell", { sessionExpired });
    const client = renderProvider(seedMember);
    act(() =>
      emitApiAuthEvent({
        type: "session-expired",
        scope: "operator",
        error: new ApiError(401, { code: "UNAUTHENTICATED", message: "로그인 필요" }),
      }),
    );
    expect(sessionExpired).not.toHaveBeenCalled();
    expect(client.getQueryData(authContextQueryKey)).toBeDefined();
    expect(screen.queryByText("화면")).not.toBeNull();
  });
  function expire() {
    emitApiAuthEvent({
      type: "session-expired",
      error: new ApiError(401, { code: "UNAUTHENTICATED", message: "로그인 필요" }),
    });
  }
  it("기존 회원에게 만료를 한 번만 알리고 복귀 안내와 캐시 정리를 유지한다", () => {
    const sessionExpired = vi.fn();
    const sessionChanged = vi.fn();
    vi.stubGlobal("__sairoShell", { sessionExpired, sessionChanged });
    const client = renderProvider(seedMember);
    act(expire);
    act(expire);
    expect(sessionExpired.mock.calls).toEqual([[]]);
    expect(sessionChanged).not.toHaveBeenCalled();
    expect(client.getQueryData(authContextQueryKey)).toBeUndefined();
    expect(screen.getByRole("dialog", { name: "로그인 시간이 끝났습니다" })).not.toBeNull();
    expect(screen.queryByText("화면")).toBeNull();
  });
  it("앱 통로가 닫혀도 만료 화면으로 전환한다", () => {
    vi.stubGlobal("__sairoShell", {
      sessionExpired() {
        throw new Error("closed");
      },
    });
    const client = renderProvider(seedMember);
    act(expire);
    expect(client.getQueryData(authContextQueryKey)).toBeUndefined();
    expect(screen.queryByText("화면")).toBeNull();
  });
  it.each(["/login", "/ops/offices", "/signup"])("%s에서는 회원 만료를 보내지 않는다", (path) => {
    const sessionExpired = vi.fn();
    vi.stubGlobal("__sairoShell", { sessionExpired });
    navigation.pathname = path;
    renderProvider((client) => {
      if (path === "/login") seedMember(client);
      if (path.startsWith("/ops/")) client.setQueryData(operatorQueryKey, { operatorId: 12 });
    });
    act(expire);
    expect(sessionExpired).not.toHaveBeenCalled();
  });
});

describe("최초 조회 중 다른 탭의 세션 전환", () => {
  it.each(["signed-in", "signed-out"] as const)(
    "%s 때 첫 응답을 폐기하고 새 세션을 한 번 조회한다",
    async (type) => {
      const client = renderProvider(() => {});
      let finish!: (context: ReturnType<typeof memberContext>) => void;
      const first = new Promise<ReturnType<typeof memberContext>>((resolve) => {
        finish = resolve;
      });
      const queryFn = vi.fn().mockReturnValueOnce(first).mockResolvedValue(memberContext(20));
      const observer = new QueryObserver(client, {
        queryKey: authContextQueryKey,
        queryFn,
        retry: false,
      });
      const stop = observer.subscribe(() => {});
      try {
        expect(queryFn).toHaveBeenCalledTimes(1);
        const epoch = readTabPrincipalEpoch("member");
        sendFromOtherTab(type, "member");
        await vi.waitFor(() => expect(readTabPrincipalEpoch("member")).toBeGreaterThan(epoch));
        await vi.waitFor(() =>
          expect(client.getQueryData(authContextQueryKey)).toMatchObject({ officeId: 20 }),
        );
        finish(memberContext(10));
        await settle();
        expect(queryFn).toHaveBeenCalledTimes(2);
        expect(client.getQueryData(authContextQueryKey)).toMatchObject({ officeId: 20 });
        expect(navigation.replace).not.toHaveBeenCalled();
      } finally {
        finish(memberContext(10));
        stop();
      }
    },
  );
  it("첫 조회 중 로그아웃되면 새 401로 확인을 끝내고 계속 불러오지 않는다", async () => {
    const client = renderProvider(() => {});
    const late = Promise.withResolvers<ReturnType<typeof memberContext>>();
    const signedOut = new ApiError(401, { code: "UNAUTHENTICATED", message: "로그인 필요" });
    const queryFn = vi.fn().mockReturnValueOnce(late.promise).mockRejectedValue(signedOut);
    const observer = new QueryObserver(client, {
      queryKey: authContextQueryKey,
      queryFn,
      retry: false,
    });
    const stop = observer.subscribe(() => {});
    try {
      sendFromOtherTab("signed-out", "member");
      await vi.waitFor(() =>
        expect(observer.getCurrentResult()).toMatchObject({
          status: "error",
          fetchStatus: "idle",
          error: signedOut,
        }),
      );
      late.resolve(memberContext(10));
      await settle();
      expect(queryFn).toHaveBeenCalledTimes(2);
      expect(client.getQueryData(authContextQueryKey)).toBeUndefined();
      expect(observer.getCurrentResult().status).toBe("error");
    } finally {
      late.resolve(memberContext(10));
      stop();
    }
  });
  it("로그인 화면의 직접 확인도 캐시가 비어 있으면 무효화한다", async () => {
    navigation.pathname = "/login";
    renderProvider(() => {});
    const epoch = readTabPrincipalEpoch("member");
    const operator = readTabPrincipalEpoch("operator");
    sendFromOtherTab("signed-out", "member");
    await vi.waitFor(() => expect(readTabPrincipalEpoch("member")).toBeGreaterThan(epoch));
    expect(readTabPrincipalEpoch("operator")).toBe(operator);
    expect(navigation.replace).not.toHaveBeenCalled();
  });
});

describe("다른 탭의 로그인·로그아웃 반영", () => {
  it("만료된 홈에서 다른 탭의 로그인을 받아도 이후 만료를 다시 처리한다", async () => {
    navigation.pathname = "/home";
    const queryClient = renderProvider(seedMember);
    const expire = () =>
      emitApiAuthEvent({
        type: "session-expired",
        error: new ApiError(401, { code: "UNAUTHENTICATED", message: "로그인 필요" }),
      });
    act(expire);
    expect(screen.queryByText("화면")).toBeNull();

    sendFromOtherTab("signed-in", "member");
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(navigation.replace).toHaveBeenCalledWith("/home");
    expect(queryClient.getQueryData(["properties", "list"])).toBeUndefined();

    seedMember(queryClient);
    act(expire);
    expect(screen.queryByText("화면")).toBeNull();
    expect(screen.getByRole("dialog", { name: "로그인 시간이 끝났습니다" })).not.toBeNull();
  });

  it("다른 탭에서 로그아웃하면 이전 계정의 조회 결과를 지우고 로그인 화면으로 보낸다", async () => {
    const queryClient = renderProvider(seedMember);
    sendFromOtherTab("signed-out", "member");
    await vi.waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/login"));
    // router.replace가 끝나지 않아도 이전 화면은 즉시 제거한다.
    expect(screen.queryByText("화면")).toBeNull();
    expect(screen.getByRole("dialog", { name: "로그인 시간이 끝났습니다" })).not.toBeNull();
    expect(queryClient.getQueryData(authContextQueryKey)).toBeUndefined();
    expect(queryClient.getQueryData(["properties", "list"])).toBeUndefined();
  });

  it("다른 탭에서 다른 계정으로 로그인하면 조회 결과를 지우고 업무 첫 화면으로 보낸다", async () => {
    const queryClient = renderProvider(seedMember);
    sendFromOtherTab("signed-in", "member");
    await vi.waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/home"));
    expect(queryClient.getQueryData(["properties", "list"])).toBeUndefined();
  });

  it("로그인하지 않은 화면은 그대로 둔다", async () => {
    navigation.pathname = "/pricing";
    const queryClient = renderProvider((client) => client.setQueryData(["pricing"], { plans: [] }));
    sendFromOtherTab("signed-out", "member");
    sendFromOtherTab("signed-out", "operator");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(navigation.replace).not.toHaveBeenCalled();
    expect(queryClient.getQueryData(["pricing"])).toEqual({ plans: [] });
  });

  it("회원 화면은 운영자 로그아웃 알림을 따르지 않는다", async () => {
    const queryClient = renderProvider(seedMember);
    sendFromOtherTab("signed-out", "operator");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(navigation.replace).not.toHaveBeenCalled();
    expect(queryClient.getQueryData(authContextQueryKey)).toEqual({ userId: 1 });
  });

  it("운영 콘솔은 운영자 로그아웃 알림을 받으면 운영자 로그인 화면으로 보낸다", async () => {
    navigation.pathname = "/ops/registrations";
    const queryClient = renderProvider((client) =>
      client.setQueryData(operatorQueryKey, { operatorId: 3, name: "운영자", roles: [] }),
    );
    sendFromOtherTab("signed-out", "member");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(navigation.replace).not.toHaveBeenCalled();

    sendFromOtherTab("signed-out", "operator");
    await vi.waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/ops/login"));
    // router.replace가 끝나지 않아도 이전 화면은 즉시 제거한다.
    expect(screen.queryByText("화면")).toBeNull();
    expect(screen.getByRole("dialog", { name: "로그인 시간이 끝났습니다" })).not.toBeNull();
    expect(queryClient.getQueryData(operatorQueryKey)).toBeUndefined();
  });
});

describe("로그인한 화면에 도착했을 때 주체 변화 알림", () => {
  it("세션이 만료된 뒤 다른 계정으로 카카오 로그인해 도착하면 다른 탭이 이전 계정의 조회 결과를 지운다", async () => {
    // A 계정 고객 목록을 띄운 탭. 이 탭이 열릴 때 이 브라우저가 A 계정을 기억한다.
    const tabA = renderTab((client) => {
      client.setQueryData(authContextQueryKey, memberContext(10));
      client.setQueryData(["customers", "list"], { items: [{ customerId: 7, name: "A 고객" }] });
    });
    await vi.waitFor(() => expect(storedPrincipal("member")).toEqual({ userId: 1, officeId: 10 }));

    // 공유 세션이 만료된 뒤 다른 탭에서 B 계정이 카카오로 로그인하면 서버가 업무 화면으로 바로 보낸다.
    const received = listenBroadcasts();
    account.userId = 2;
    const landing = renderTab((client) =>
      client.setQueryData(authContextQueryKey, memberContext(20)),
    );
    await vi.waitFor(() => expect(received).toHaveLength(1));
    expect(received[0]).toMatchObject({ type: "signed-in", scope: "member" });
    expect(storedPrincipal("member")).toEqual({ userId: 2, officeId: 20 });
    expect(navigation.replace).not.toHaveBeenCalled();

    // 시험에서는 두 화면이 같은 탭 값을 쓰므로 도착한 탭을 닫고 같은 알림을 다른 탭 값으로 A 탭에 전달한다.
    landing.unmount();
    const relay = new BroadcastChannel(SESSION_CHANNEL_NAME);
    channels.push(relay);
    relay.postMessage({ ...received[0], source: "other-tab" });

    await vi.waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/home"));
    expect(tabA.queryClient.getQueryData(["customers", "list"])).toBeUndefined();
    expect(tabA.queryClient.getQueryData(authContextQueryKey)).toBeUndefined();
  });

  it("같은 계정으로 다시 로그인해 도착하면 다른 탭에 알리지 않는다", async () => {
    rememberPrincipal("member", 1, 10);
    const received = listenBroadcasts();
    renderProvider((client) => client.setQueryData(authContextQueryKey, memberContext(10)));
    await vi.waitFor(() => expect(storedPrincipal("member")).toEqual({ userId: 1, officeId: 10 }));
    await settle();
    expect(received).toHaveLength(0);
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it("이메일 로그인 화면이 이미 알린 로그인은 도착한 화면이 다시 알리지 않는다", async () => {
    rememberPrincipal("member", 1, 10);
    const received = listenBroadcasts();
    account.userId = 2;
    announceSessionChange({ type: "signed-in", scope: "member" });
    renderProvider((client) => client.setQueryData(authContextQueryKey, memberContext(20)));
    await vi.waitFor(() => expect(storedPrincipal("member")).toEqual({ userId: 2, officeId: 20 }));
    await settle();
    expect(received).toHaveLength(1);
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it("다른 탭의 로그인 알림을 받아 이동한 탭은 도착한 화면에서 다시 알리지 않는다", async () => {
    const tab = renderTab((client) => {
      client.setQueryData(authContextQueryKey, memberContext(10));
      client.setQueryData(["customers", "list"], { items: [{ customerId: 7 }] });
    });
    await vi.waitFor(() => expect(storedPrincipal("member")).toEqual({ userId: 1, officeId: 10 }));
    const received = listenBroadcasts();
    sendFromOtherTab("signed-in", "member");
    await vi.waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/home"));

    account.userId = 2;
    tab.queryClient.setQueryData(authContextQueryKey, memberContext(20));
    await vi.waitFor(() => expect(storedPrincipal("member")).toEqual({ userId: 2, officeId: 20 }));
    await settle();
    expect(received.filter((message) => message.source !== "other-tab")).toHaveLength(0);
    expect(navigation.replace).toHaveBeenCalledTimes(1);
  });

  it("이전 계정 화면을 띄운 탭이 새 계정의 세션 조회를 받으면 다른 탭에 알리고 이 탭도 정리한다", async () => {
    const tab = renderTab((client) => {
      client.setQueryData(authContextQueryKey, memberContext(10));
      client.setQueryData(["customers", "list"], { items: [{ customerId: 7 }] });
    });
    await vi.waitFor(() => expect(storedPrincipal("member")).toEqual({ userId: 1, officeId: 10 }));
    const received = listenBroadcasts();

    account.userId = 2;
    tab.queryClient.setQueryData(authContextQueryKey, memberContext(20));
    await vi.waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/home"));
    expect(tab.queryClient.getQueryData(["customers", "list"])).toBeUndefined();
    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({ type: "signed-in", scope: "member" });
  });

  it("사무소가 없다가 생긴 같은 사용자는 같은 주체로 보고 알리지 않는다", async () => {
    rememberPrincipal("member", 1, null);
    const received = listenBroadcasts();
    renderProvider((client) => client.setQueryData(authContextQueryKey, memberContext(10)));
    await vi.waitFor(() => expect(storedPrincipal("member")).toEqual({ userId: 1, officeId: 10 }));
    await settle();
    expect(received).toHaveLength(0);
  });

  it("로그아웃을 알리면 기억한 주체를 지워 다음 로그인과 비교하지 않는다", () => {
    rememberPrincipal("member", 1, 10);
    announceSessionChange({ type: "signed-out", scope: "member" });
    expect(storedPrincipal("member")).toBeNull();
  });

  it("운영 콘솔도 다른 운영자가 도착하면 알리고 인증 화면이 이미 알린 로그인은 다시 알리지 않는다", async () => {
    navigation.pathname = "/ops/registrations";
    rememberPrincipal("operator", 3, null);
    const received = listenBroadcasts();
    const first = renderTab((client) =>
      client.setQueryData(operatorQueryKey, { operatorId: 4, name: "운영자", roles: [] }),
    );
    await vi.waitFor(() => expect(received).toHaveLength(1));
    expect(received[0]).toMatchObject({ type: "signed-in", scope: "operator" });
    expect(storedPrincipal("operator")).toEqual({ userId: 4, officeId: null });
    first.unmount();

    // 인증 앱 확인을 마친 화면이 먼저 알리고 운영자 정보를 넣는 경로.
    announceSessionChange({ type: "signed-in", scope: "operator" });
    renderProvider((client) =>
      client.setQueryData(operatorQueryKey, { operatorId: 5, name: "운영자", roles: [] }),
    );
    await vi.waitFor(() =>
      expect(storedPrincipal("operator")).toEqual({ userId: 5, officeId: null }),
    );
    await settle();
    expect(received).toHaveLength(2);
    expect(navigation.replace).not.toHaveBeenCalled();
  });
});
