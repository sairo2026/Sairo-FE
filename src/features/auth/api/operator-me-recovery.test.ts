// @vitest-environment jsdom
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mockErrors } from "@/mocks/error-responses";
import { resetMockOpsSession } from "@/mocks/handlers/ops-session";
import { server, startMockServer } from "@/mocks/server";
import {
  clearTrustedDeviceHint,
  readTrustedDeviceHint,
  writeTrustedDeviceHint,
} from "@/features/ops/trusted-device/trusted-device-api";
import { fetchOperatorMeRecovering } from "./auth-context.api";

let stopServer: () => void;
beforeAll(() => {
  stopServer = startMockServer();
});
const locksRequest = vi.fn((_name: string, callback: () => Promise<boolean>) => callback());
beforeEach(() => {
  window.localStorage.clear();
  vi.stubGlobal("navigator", { ...navigator, locks: { request: locksRequest } });
});
afterEach(() => {
  vi.unstubAllGlobals();
  server.resetHandlers();
  resetMockOpsSession();
});
afterAll(() => stopServer());

const OPERATOR = { operatorId: 1, name: "운영 김사이", roles: [] as string[] };

/** 세션 없이 시작하고 갱신이 성공하면 같은 운영자로 되살아나는 서버 흉내. */
function server401(options: { refresh?: "ok" | "rejected"; trustedDeviceEnabled?: boolean } = {}) {
  const calls = { refresh: 0, me: 0 };
  let signedIn = false;
  server.use(
    http.get("/api/ops/me", () => {
      calls.me += 1;
      if (!signedIn) return mockErrors.unauthenticated();
      return HttpResponse.json(
        options.trustedDeviceEnabled === undefined
          ? OPERATOR
          : { ...OPERATOR, trustedDeviceEnabled: options.trustedDeviceEnabled },
      );
    }),
    http.post("/api/ops/auth/refresh", () => {
      calls.refresh += 1;
      if (options.refresh === "rejected") return mockErrors.unauthenticated();
      signedIn = true;
      return new HttpResponse(null, { status: 204 });
    }),
  );
  return calls;
}

describe("운영자 확인과 신뢰 기기 복구", () => {
  it("세션이 없어도 신뢰 기기로 등록된 같은 운영자면 한 번 되살리고 로그인 화면으로 보내지 않는다", async () => {
    writeTrustedDeviceHint(1);
    const calls = server401({ trustedDeviceEnabled: true });
    await expect(fetchOperatorMeRecovering()).resolves.toMatchObject({
      operatorId: 1,
      trustedDeviceEnabled: true,
    });
    expect(calls.refresh).toBe(1);
    expect(readTrustedDeviceHint()).toBe(1);
  });

  it("신뢰 기기 표시가 없으면 갱신 요청 없이 원래 401을 돌려준다", async () => {
    const calls = server401();
    await expect(fetchOperatorMeRecovering()).rejects.toMatchObject({ status: 401 });
    expect(calls.refresh).toBe(0);
  });

  it("서버가 갱신을 거절하면 401을 돌려주고 표시를 지워 다시 시도하지 않는다", async () => {
    writeTrustedDeviceHint(1);
    const calls = server401({ refresh: "rejected" });
    await expect(fetchOperatorMeRecovering()).rejects.toMatchObject({ status: 401 });
    expect(readTrustedDeviceHint()).toBeNull();
    await expect(fetchOperatorMeRecovering()).rejects.toMatchObject({ status: 401 });
    expect(calls.refresh).toBe(1);
  });

  it("화면에 남은 운영자가 표시와 다르면 갱신하지 않는다", async () => {
    writeTrustedDeviceHint(1);
    const calls = server401();
    await expect(fetchOperatorMeRecovering(2)).rejects.toMatchObject({ status: 401 });
    expect(calls.refresh).toBe(0);
  });

  it("동시에 여러 번 확인해도 갱신은 한 번만 보낸다", async () => {
    writeTrustedDeviceHint(1);
    const calls = server401();
    const results = await Promise.all([
      fetchOperatorMeRecovering(),
      fetchOperatorMeRecovering(),
      fetchOperatorMeRecovering(),
    ]);
    expect(results.map((me) => me.operatorId)).toEqual([1, 1, 1]);
    expect(calls.refresh).toBe(1);
  });

  it("401이 아닌 오류는 복구하지 않는다", async () => {
    writeTrustedDeviceHint(1);
    const calls = { refresh: 0 };
    server.use(
      http.get("/api/ops/me", () => mockErrors.forbidden()),
      http.post("/api/ops/auth/refresh", () => {
        calls.refresh += 1;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    await expect(fetchOperatorMeRecovering()).rejects.toMatchObject({ status: 403 });
    expect(calls.refresh).toBe(0);
  });

  it("복구 뒤에도 계속 401이면 한 번만 확인을 다시 보내고 멈춘다", async () => {
    writeTrustedDeviceHint(1);
    const calls = { refresh: 0, me: 0 };
    server.use(
      http.get("/api/ops/me", () => {
        calls.me += 1;
        // 갱신 직후의 확인(세 번째 요청)만 통과시키고 이어지는 확인은 거절해 세션이 곧 사라지는 경우를 흉내 낸다.
        return calls.me === 3 ? HttpResponse.json(OPERATOR) : mockErrors.unauthenticated();
      }),
      http.post("/api/ops/auth/refresh", () => {
        calls.refresh += 1;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    await expect(fetchOperatorMeRecovering()).rejects.toMatchObject({ status: 401 });
    // 최초 확인, 갱신 전 확인, 갱신 직후 확인, 복구 뒤 다시 확인. 그 이상 되풀이하지 않는다.
    expect(calls).toEqual({ refresh: 1, me: 4 });
  });
});

describe("신뢰 기기 기능 표시", () => {
  it("서버가 기능을 끈 것으로 알리면 남은 표시를 지운다", async () => {
    writeTrustedDeviceHint(1);
    server.use(
      http.get("/api/ops/me", () =>
        HttpResponse.json({ ...OPERATOR, trustedDeviceEnabled: false }),
      ),
    );
    await expect(fetchOperatorMeRecovering()).resolves.toMatchObject({
      trustedDeviceEnabled: false,
    });
    expect(readTrustedDeviceHint()).toBeNull();
  });

  it("필드가 없는 서버도 꺼짐으로 보고 표시를 지운다", async () => {
    writeTrustedDeviceHint(1);
    server.use(http.get("/api/ops/me", () => HttpResponse.json(OPERATOR)));
    const me = await fetchOperatorMeRecovering();
    expect(me.trustedDeviceEnabled).toBeUndefined();
    expect(readTrustedDeviceHint()).toBeNull();
  });

  it("불리언이 아닌 값은 꺼짐으로 읽고 응답 전체를 거부하지 않는다", async () => {
    server.use(
      http.get("/api/ops/me", () =>
        HttpResponse.json({ ...OPERATOR, trustedDeviceEnabled: "yes" }),
      ),
    );
    const me = await fetchOperatorMeRecovering();
    expect(me.trustedDeviceEnabled).toBe(false);
  });

  it("기능이 켜져 있으면 표시를 유지한다", async () => {
    writeTrustedDeviceHint(1);
    server.use(
      http.get("/api/ops/me", () => HttpResponse.json({ ...OPERATOR, trustedDeviceEnabled: true })),
    );
    await fetchOperatorMeRecovering();
    expect(readTrustedDeviceHint()).toBe(1);
  });
});

/** 로그인한 채로 시작해 expire()로 세션을 만료시킬 수 있는 서버 흉내. 갱신은 설정에 따라 성공하거나 거절한다. */
function serverWithSession(options: {
  trustedDeviceEnabled?: boolean;
  refresh?: "ok" | "rejected";
}) {
  const calls = { refresh: 0, me: 0 };
  let signedIn = true;
  server.use(
    http.get("/api/ops/me", () => {
      calls.me += 1;
      if (!signedIn) return mockErrors.unauthenticated();
      return HttpResponse.json(
        options.trustedDeviceEnabled === undefined
          ? OPERATOR
          : { ...OPERATOR, trustedDeviceEnabled: options.trustedDeviceEnabled },
      );
    }),
    http.post("/api/ops/auth/refresh", () => {
      calls.refresh += 1;
      if (options.refresh === "rejected") return mockErrors.unauthenticated();
      signedIn = true;
      return new HttpResponse(null, { status: 204 });
    }),
  );
  return {
    calls,
    expire: () => {
      signedIn = false;
    },
  };
}

describe("서버가 기기를 자동 등록하는 경우의 표시", () => {
  it("기능이 켜져 있고 표시가 없으면 현재 운영자로 표시를 남기고, 이후 만료되면 갱신을 한 번 시도해 되살린다", async () => {
    const { calls, expire } = serverWithSession({ trustedDeviceEnabled: true });
    expect(readTrustedDeviceHint()).toBeNull();
    await expect(fetchOperatorMeRecovering()).resolves.toMatchObject({ operatorId: 1 });
    expect(readTrustedDeviceHint()).toBe(1);
    expect(calls.refresh).toBe(0);

    expire();
    await expect(fetchOperatorMeRecovering(1)).resolves.toMatchObject({ operatorId: 1 });
    expect(calls.refresh).toBe(1);
    expect(readTrustedDeviceHint()).toBe(1);
  });

  it("갱신이 거절되면 원래 401을 돌려주고 표시를 지워 다시 시도하지 않는다", async () => {
    const { calls, expire } = serverWithSession({
      trustedDeviceEnabled: true,
      refresh: "rejected",
    });
    await fetchOperatorMeRecovering();
    expect(readTrustedDeviceHint()).toBe(1);

    expire();
    await expect(fetchOperatorMeRecovering(1)).rejects.toMatchObject({ status: 401 });
    expect(calls.refresh).toBe(1);
    expect(readTrustedDeviceHint()).toBeNull();

    // 로그인 화면이 다시 확인해도 표시가 없어 갱신을 되풀이하지 않는다.
    await expect(fetchOperatorMeRecovering()).rejects.toMatchObject({ status: 401 });
    await expect(fetchOperatorMeRecovering(1)).rejects.toMatchObject({ status: 401 });
    expect(calls.refresh).toBe(1);
  });

  it("다른 운영자의 표시가 남아 있어도 현재 로그인한 운영자로 바꾼다", async () => {
    writeTrustedDeviceHint(2);
    serverWithSession({ trustedDeviceEnabled: true });
    await fetchOperatorMeRecovering();
    expect(readTrustedDeviceHint()).toBe(1);
  });

  it.each([
    ["꺼짐", false],
    ["필드 없음", undefined],
  ])("기능이 %s이면 표시를 남기지 않고 지우며 갱신을 시도하지 않는다", async (_label, enabled) => {
    writeTrustedDeviceHint(1);
    const { calls, expire } = serverWithSession({ trustedDeviceEnabled: enabled });
    await fetchOperatorMeRecovering();
    expect(readTrustedDeviceHint()).toBeNull();

    expire();
    await expect(fetchOperatorMeRecovering(1)).rejects.toMatchObject({ status: 401 });
    expect(calls.refresh).toBe(0);
    expect(readTrustedDeviceHint()).toBeNull();
  });

  it("표시가 없고 기능이 꺼져 있으면 표시를 새로 만들지 않는다", async () => {
    serverWithSession({ trustedDeviceEnabled: false });
    await fetchOperatorMeRecovering();
    expect(readTrustedDeviceHint()).toBeNull();
  });

  it("로그아웃으로 표시가 지워지면 이후 만료에서 갱신하지 않고 401만 돌려준다", async () => {
    const { calls, expire } = serverWithSession({ trustedDeviceEnabled: true });
    await fetchOperatorMeRecovering();
    expect(readTrustedDeviceHint()).toBe(1);

    // 운영 콘솔의 로그아웃은 서버 응답과 무관하게 표시를 지운다(ops-console-shell).
    clearTrustedDeviceHint();
    expire();
    await expect(fetchOperatorMeRecovering(1)).rejects.toMatchObject({ status: 401 });
    expect(calls.refresh).toBe(0);
  });
});
