// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "@/shared/api/query-client";
import { SESSION_CHANNEL_NAME } from "@/shared/session/session-broadcast";
import { authContextQueryKey, operatorQueryKey } from "../hooks/use-auth-context";
import { AuthEventsProvider } from "./auth-events-provider";

const navigation = vi.hoisted(() => ({
  replace: vi.fn(),
  pathname: "/properties",
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: navigation.replace }),
  usePathname: () => navigation.pathname,
}));

const channels: BroadcastChannel[] = [];

beforeEach(() => {
  navigation.replace.mockClear();
  navigation.pathname = "/properties";
});

afterEach(() => {
  cleanup();
  for (const channel of channels.splice(0)) channel.close();
});

function renderProvider(seed: (client: ReturnType<typeof createQueryClient>) => void) {
  const queryClient = createQueryClient();
  seed(queryClient);
  render(
    <QueryClientProvider client={queryClient}>
      <AuthEventsProvider>
        <p>화면</p>
      </AuthEventsProvider>
    </QueryClientProvider>,
  );
  return queryClient;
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

describe("다른 탭의 로그인·로그아웃 반영", () => {
  it("다른 탭에서 로그아웃하면 이전 계정의 조회 결과를 지우고 로그인 화면으로 보낸다", async () => {
    const queryClient = renderProvider(seedMember);
    sendFromOtherTab("signed-out", "member");
    await vi.waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/login"));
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
    expect(queryClient.getQueryData(operatorQueryKey)).toBeUndefined();
  });
});
