// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { resetMockAuthState } from "@/mocks/handlers/auth";
import { server, startMockServer } from "@/mocks/server";
import { createQueryClient } from "@/shared/api/query-client";
import { rememberSessionPrincipal } from "@/shared/session/session-principal";
import {
  resetGuardedPrefetch,
  startGuardedPrefetch,
  takeGuardedPrefetch,
} from "./guarded-prefetch";

let stop: () => void;
beforeAll(() => {
  stop = startMockServer();
});
afterEach(() => {
  resetGuardedPrefetch();
  window.localStorage.clear();
  server.resetHandlers();
  resetMockAuthState();
});
afterAll(() => stop());

const queryKey = ["customers", "guarded-test"];

function start(signals: AbortSignal[] = []) {
  const queryClient = createQueryClient();
  startGuardedPrefetch(queryClient, {
    queryKey,
    pathname: "/customers",
    fetcher: (signal) => {
      signals.push(signal);
      return Promise.resolve("목록");
    },
  });
  return queryClient;
}

/** 모의 내 정보(userId 7)·접근 상태(officeId 12)와 같은 주체. */
const SAME = { userId: 7, officeId: 12 };

describe("보호된 사전 조회", () => {
  it("주체가 같으면 한 번만 결과를 넘겨주고 두 번째 호출은 없다", async () => {
    rememberSessionPrincipal("member", SAME);
    start();
    const first = takeGuardedPrefetch<string>(queryKey);
    expect(first).toBeDefined();
    await expect(first).resolves.toBe("목록");
    expect(takeGuardedPrefetch<string>(queryKey)).toBeUndefined();
  });

  it("넘겨받기 전에 세션 주체가 바뀌면 이전 결과를 쓰지 않는다", async () => {
    rememberSessionPrincipal("member", SAME);
    start();
    rememberSessionPrincipal("member", { userId: 99, officeId: 40 });
    await expect(takeGuardedPrefetch<string>(queryKey)).resolves.toBeNull();
  });

  it("쿼리 캐시가 비워지면 보관 중인 사전 조회 결과를 버려 화면이 넘겨받지 못한다", () => {
    rememberSessionPrincipal("member", SAME);
    const queryClient = start();
    queryClient.clear();
    expect(takeGuardedPrefetch<string>(queryKey)).toBeUndefined();
  });

  it("보관 시간이 지나 버려진 사전 조회는 요청을 취소한다", () => {
    rememberSessionPrincipal("member", SAME);
    const signals: AbortSignal[] = [];
    start(signals);
    resetGuardedPrefetch();
    expect(signals[0]?.aborted).toBe(true);
  });

  it("같은 키로 다시 시작하면 이전 사전 조회를 취소한다", () => {
    rememberSessionPrincipal("member", SAME);
    const signals: AbortSignal[] = [];
    start(signals);
    start(signals);
    expect(signals[0]?.aborted).toBe(true);
    expect(signals[1]?.aborted).toBe(false);
  });
});
