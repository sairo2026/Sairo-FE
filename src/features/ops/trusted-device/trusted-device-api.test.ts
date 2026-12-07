// @vitest-environment jsdom
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mockErrors } from "@/mocks/error-responses";
import { resetMockOpsSession } from "@/mocks/handlers/ops-session";
import { server, startMockServer } from "@/mocks/server";
import { setSessionRecoveryHandler, subscribeApiAuthEvents } from "@/shared/api/auth-events";
import { apiFetch } from "@/shared/api/client";
import {
  clearTrustedDeviceHint,
  readTrustedDeviceHint,
  recoverOperatorSession,
  writeTrustedDeviceHint,
} from "./trusted-device-api";

let stopServer: () => void;
beforeAll(() => {
  stopServer = startMockServer();
});
const locksRequest = vi.fn((_name: string, callback: () => Promise<boolean>) => callback());
beforeEach(() => {
  window.localStorage.clear();
  locksRequest.mockClear();
  vi.stubGlobal("navigator", { ...navigator, locks: { request: locksRequest } });
});
afterEach(() => {
  setSessionRecoveryHandler(null);
  vi.unstubAllGlobals();
  server.resetHandlers();
  resetMockOpsSession();
});
afterAll(() => stopServer());

/** 세션이 만료된 상태로 시작해 갱신 요청이 성공하면 같은 운영자로 되살아나게 하는 서버 흉내. */
function expiredServer(options: { refresh?: "ok" | "rejected" | "network"; operatorId?: number }) {
  const calls = { refresh: 0, me: 0 };
  let signedIn = false;
  server.use(
    http.get("/api/ops/me", () => {
      calls.me += 1;
      if (!signedIn) return mockErrors.unauthenticated();
      return HttpResponse.json({
        operatorId: options.operatorId ?? 1,
        name: "운영 김사이",
        roles: [],
        trustedDeviceEnabled: true,
      });
    }),
    http.post("/api/ops/auth/refresh", () => {
      calls.refresh += 1;
      if (options.refresh === "rejected") return mockErrors.unauthenticated();
      if (options.refresh === "network") return HttpResponse.error();
      signedIn = true;
      return new HttpResponse(null, { status: 204 });
    }),
  );
  return {
    calls,
    signInElsewhere: () => {
      signedIn = true;
    },
  };
}

describe("신뢰 기기 표시", () => {
  it("저장소 값이 숫자가 아니면 없는 것으로 읽고 지울 수 있다", () => {
    expect(readTrustedDeviceHint()).toBeNull();
    window.localStorage.setItem("sairo:ops-trusted-device", "abc");
    expect(readTrustedDeviceHint()).toBeNull();
    writeTrustedDeviceHint(7);
    expect(readTrustedDeviceHint()).toBe(7);
    clearTrustedDeviceHint();
    expect(readTrustedDeviceHint()).toBeNull();
  });
});

describe("운영자 세션 복구", () => {
  it("신뢰 기기 표시가 없으면 갱신 요청을 보내지 않는다", async () => {
    const { calls } = expiredServer({});
    await expect(recoverOperatorSession(1)).resolves.toBe(false);
    expect(calls).toEqual({ refresh: 0, me: 0 });
  });

  it("다른 운영자의 신뢰 기기 표시로는 갱신하지 않는다", async () => {
    writeTrustedDeviceHint(2);
    const { calls } = expiredServer({});
    await expect(recoverOperatorSession(1)).resolves.toBe(false);
    await expect(recoverOperatorSession(undefined)).resolves.toBe(false);
    expect(calls.refresh).toBe(0);
  });

  it("같은 운영자면 갱신하고 같은 운영자로 되살아났는지 다시 확인한다", async () => {
    writeTrustedDeviceHint(1);
    const { calls } = expiredServer({});
    await expect(recoverOperatorSession(1)).resolves.toBe(true);
    expect(calls.refresh).toBe(1);
  });

  it("다른 탭이 이미 되살렸으면 갱신 토큰을 다시 쓰지 않는다", async () => {
    writeTrustedDeviceHint(1);
    const { calls, signInElsewhere } = expiredServer({});
    signInElsewhere();
    await expect(recoverOperatorSession(1)).resolves.toBe(true);
    expect(calls.refresh).toBe(0);
  });

  it("같은 탭의 동시 요청은 갱신을 한 번만 보낸다", async () => {
    writeTrustedDeviceHint(1);
    const { calls } = expiredServer({});
    const results = await Promise.all([
      recoverOperatorSession(1),
      recoverOperatorSession(1),
      recoverOperatorSession(1),
    ]);
    expect(results).toEqual([true, true, true]);
    expect(calls.refresh).toBe(1);
  });

  it("탭 사이 순서는 Web Locks로 맞춘다", async () => {
    writeTrustedDeviceHint(1);
    expiredServer({});
    await expect(recoverOperatorSession(1)).resolves.toBe(true);
    expect(locksRequest).toHaveBeenCalledTimes(1);
    expect(locksRequest.mock.calls[0]?.[0]).toBe("sairo-ops-trusted-device-refresh");
  });

  it("Web Locks를 쓸 수 없으면 두 탭이 같은 토큰을 쓰지 않도록 복구하지 않는다", async () => {
    writeTrustedDeviceHint(1);
    const { calls } = expiredServer({});
    vi.stubGlobal("navigator", { ...navigator, locks: undefined });
    await expect(recoverOperatorSession(1)).resolves.toBe(false);
    expect(calls).toEqual({ refresh: 0, me: 0 });
    expect(readTrustedDeviceHint()).toBe(1);
  });

  it("서버가 갱신을 거절하면 표시를 지우고 다시 시도하지 않는다", async () => {
    writeTrustedDeviceHint(1);
    const { calls } = expiredServer({ refresh: "rejected" });
    await expect(recoverOperatorSession(1)).resolves.toBe(false);
    expect(readTrustedDeviceHint()).toBeNull();
    await expect(recoverOperatorSession(1)).resolves.toBe(false);
    expect(calls.refresh).toBe(1);
  });

  it("응답이 유실됐을 수 있는 네트워크 오류면 같은 토큰을 다시 보내지 않도록 표시를 지운다", async () => {
    writeTrustedDeviceHint(1);
    const { calls } = expiredServer({ refresh: "network" });
    await expect(recoverOperatorSession(1)).resolves.toBe(false);
    expect(readTrustedDeviceHint()).toBeNull();
    await expect(recoverOperatorSession(1)).resolves.toBe(false);
    expect(calls.refresh).toBe(1);
  });

  it("요청이 나가지 못한 오프라인이면 표시를 남긴다", async () => {
    writeTrustedDeviceHint(1);
    const { calls } = expiredServer({ refresh: "network" });
    vi.stubGlobal("navigator", { ...navigator, onLine: false, locks: { request: locksRequest } });
    await expect(recoverOperatorSession(1)).resolves.toBe(false);
    expect(readTrustedDeviceHint()).toBe(1);
    expect(calls.refresh).toBe(1);
  });

  it("갱신이 성공했는데 세션이 확인되지 않으면 되풀이하지 않도록 표시를 지운다", async () => {
    writeTrustedDeviceHint(1);
    const calls = { refresh: 0 };
    server.use(
      http.get("/api/ops/me", () => mockErrors.unauthenticated()),
      http.post("/api/ops/auth/refresh", () => {
        calls.refresh += 1;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    await expect(recoverOperatorSession(1)).resolves.toBe(false);
    expect(readTrustedDeviceHint()).toBeNull();
    await expect(recoverOperatorSession(1)).resolves.toBe(false);
    expect(calls.refresh).toBe(1);
  });

  it("되살아난 운영자가 다르면 성공으로 보지 않는다", async () => {
    writeTrustedDeviceHint(1);
    expiredServer({ operatorId: 2 });
    await expect(recoverOperatorSession(1)).resolves.toBe(false);
  });
});

describe("API 클라이언트의 세션 복구 연결", () => {
  function protectedEndpoint(path: string, ok: () => boolean) {
    let attempts = 0;
    server.use(
      http.get(path, () => {
        attempts += 1;
        return ok() ? HttpResponse.json({ ok: true }) : mockErrors.unauthenticated();
      }),
    );
    return () => attempts;
  }

  it("운영 요청이 만료되면 복구 뒤 원래 요청을 한 번만 다시 보낸다", async () => {
    let recovered = false;
    const attempts = protectedEndpoint("/api/ops/example", () => recovered);
    setSessionRecoveryHandler(async () => {
      recovered = true;
      return true;
    });
    await expect(apiFetch("/api/ops/example")).resolves.toEqual({ ok: true });
    expect(attempts()).toBe(2);
  });

  it("복구해도 계속 만료이면 무한히 다시 보내지 않고 만료 알림을 낸다", async () => {
    const attempts = protectedEndpoint("/api/ops/example", () => false);
    const handler = vi.fn(async () => true);
    setSessionRecoveryHandler(handler);
    const events: string[] = [];
    const stop = subscribeApiAuthEvents((event) => events.push(event.type));
    await expect(apiFetch("/api/ops/example")).rejects.toMatchObject({ status: 401 });
    stop();
    expect(attempts()).toBe(2);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(events).toEqual(["session-expired"]);
  });

  it("복구하지 못하면 기존 만료 알림을 그대로 낸다", async () => {
    const attempts = protectedEndpoint("/api/ops/example", () => false);
    setSessionRecoveryHandler(async () => false);
    const events: string[] = [];
    const stop = subscribeApiAuthEvents((event) => events.push(event.type));
    await expect(apiFetch("/api/ops/example")).rejects.toMatchObject({ status: 401 });
    stop();
    expect(attempts()).toBe(1);
    expect(events).toEqual(["session-expired"]);
  });

  it("회원 화면 요청과 만료 알림을 끈 요청은 복구하지 않는다", async () => {
    protectedEndpoint("/api/members/example", () => false);
    protectedEndpoint("/api/ops/quiet", () => false);
    const handler = vi.fn(async () => true);
    setSessionRecoveryHandler(handler);
    await expect(apiFetch("/api/members/example")).rejects.toMatchObject({ status: 401 });
    await expect(apiFetch("/api/ops/quiet", { skipAuthEvents: true })).rejects.toMatchObject({
      status: 401,
    });
    expect(handler).not.toHaveBeenCalled();
  });
});
