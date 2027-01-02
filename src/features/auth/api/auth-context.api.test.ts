// @vitest-environment jsdom
import { HttpResponse, http } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { server, startMockServer } from "@/mocks/server";
import {
  forgetConfirmedSessionPrincipalInTab,
  resetConfirmedSessionPrincipalsForTest,
} from "@/shared/session/session-principal";
import * as trustedDevice from "@/features/ops/trusted-device/trusted-device-api";
import { fetchMe } from "./account.api";
import { fetchAuthContext, fetchOperatorMeRecovering } from "./auth-context.api";

let stop: () => void;
beforeAll(() => {
  stop = startMockServer();
});
afterEach(() => {
  server.resetHandlers();
  resetConfirmedSessionPrincipalsForTest();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  history.replaceState(null, "", "/");
});
afterAll(() => stop());

function serve(id: unknown) {
  server.use(
    http.get("/api/auth/context", () =>
      HttpResponse.json({
        accessCondition: "ACTIVE",
        officeId: 42,
        role: "AGENT",
        reconsentRequired: false,
        userId: id,
      }),
    ),
  );
}

describe("운영자 첫 확인", () => {
  it.each([200, 401])(
    "이전 운영자의 늦은 %i 응답을 복구 정보로 사용하지 않는다",
    async (status) => {
      server.use(
        http.get("/api/ops/me", () => {
          forgetConfirmedSessionPrincipalInTab("operator");
          if (status === 401)
            return HttpResponse.json(
              { code: "UNAUTHENTICATED", message: "로그인 필요" },
              { status },
            );
          return HttpResponse.json({
            operatorId: 11,
            name: "시험 담당",
            roles: [],
            trustedDeviceEnabled: true,
          });
        }),
      );
      await expect(fetchOperatorMeRecovering()).rejects.toMatchObject({ kind: "aborted" });
    },
  );
});
describe("운영자 세션 갱신 뒤 두 번째 확인", () => {
  it("그사이 운영자가 바뀌면 늦은 401을 새 운영자의 만료로 쓰지 않는다", async () => {
    let reads = 0;
    const expired = { code: "UNAUTHENTICATED", message: "로그인 필요" };
    vi.spyOn(trustedDevice, "recoverOperatorSession").mockResolvedValue(true);
    server.use(
      http.get("/api/ops/me", () => {
        reads += 1;
        if (reads === 2) forgetConfirmedSessionPrincipalInTab("operator");
        return HttpResponse.json(expired, { status: 401 });
      }),
    );
    await expect(fetchOperatorMeRecovering(11)).rejects.toMatchObject({ kind: "aborted" });
    expect(reads).toBe(2);
  });
});
describe("앱 회원 재진입", () => {
  it.each([undefined, 11])(
    "만료 후 같은 회원의 접근 상태를 다시 확인한 경우만 앱에서 복귀한다 (%s)",
    async (id) => {
      const sessionConfirmed = vi.fn();
      const sessionChanged = vi.fn();
      vi.stubGlobal("__sairoShell", { sessionConfirmed, sessionChanged });
      serve(id);
      await fetchAuthContext();
      expect(sessionConfirmed.mock.calls).toEqual([[]]);
      expect(sessionChanged).not.toHaveBeenCalled();
    },
  );
  it.each([200, 401])("이전 회원의 늦은 %i 응답을 새 회원의 상태로 쓰지 않는다", async (status) => {
    const sessionConfirmed = vi.fn();
    vi.stubGlobal("__sairoShell", { sessionConfirmed });
    server.use(
      http.get("/api/auth/context", () => {
        forgetConfirmedSessionPrincipalInTab("member");
        if (status === 401) return new HttpResponse(null, { status });
        return HttpResponse.json({
          accessCondition: "ACTIVE",
          officeId: 42,
          role: "AGENT",
          reconsentRequired: false,
          userId: 11,
        });
      }),
    );
    await expect(fetchAuthContext()).rejects.toMatchObject({ kind: "aborted" });
    expect(sessionConfirmed).not.toHaveBeenCalled();
  });
  it("만료·계약 오류·운영자 화면에서 회원 복귀를 알리지 않는다", async () => {
    const sessionConfirmed = vi.fn();
    vi.stubGlobal("__sairoShell", { sessionConfirmed });
    server.use(http.get("/api/auth/context", () => new HttpResponse(null, { status: 401 })));
    await expect(fetchAuthContext()).rejects.toMatchObject({ status: 401 });
    serve(-1);
    await expect(fetchAuthContext()).rejects.toThrow();
    history.replaceState(null, "", "/ops/offices");
    serve(11);
    await fetchAuthContext();
    expect(sessionConfirmed).not.toHaveBeenCalled();
  });
  it("앱 통로 오류로 웹의 접근 상태 판정이 바뀌지 않는다", async () => {
    const sessionConfirmed = vi.fn(() => {
      throw new Error("closed");
    });
    vi.stubGlobal("__sairoShell", { sessionConfirmed });
    serve(11);
    await expect(fetchAuthContext()).resolves.toMatchObject({ userId: 11 });
    expect(sessionConfirmed).toHaveBeenCalledTimes(1);
  });
});
describe("접근 상태의 로그인 사용자", () => {
  it("신버전 서버의 사용자 번호가 파싱 뒤에도 남는다", async () => {
    serve(11);
    expect(await fetchAuthContext()).toMatchObject({ userId: 11, officeId: 42 });
  });
  it("구버전 서버에서는 내 정보까지 읽어 계정을 알고 있는 접근 상태만 돌려준다", async () => {
    serve(undefined);
    const me = await fetchMe();
    expect((await fetchAuthContext()).userId).toBe(me.userId);
  });
  it("신버전 서버에서는 내 정보를 더 읽지 않는다", async () => {
    serve(11);
    const read = vi.fn();
    server.use(
      http.get("/api/me", () => {
        read();
        return new HttpResponse(null, { status: 500 });
      }),
    );
    await fetchAuthContext();
    expect(read).not.toHaveBeenCalled();
  });
  it.each([401, 503])(
    "계정을 확인한 탭에서 구버전 서버가 내 정보를 %i로 끝내면 계정을 모르는 접근 상태를 주지 않는다",
    async (status) => {
      serve(undefined);
      const previous = await fetchAuthContext();
      const code = status === 401 ? "UNAUTHENTICATED" : "SERVICE_UNAVAILABLE";
      server.use(
        http.get("/api/me", () => HttpResponse.json({ code, message: "실패" }, { status })),
      );
      await expect(fetchAuthContext(previous)).rejects.toMatchObject({ status });
    },
  );
  it.each([{ officeId: 43 }, { role: "OWNER" }, { accessCondition: "REMOVED", officeId: null }])(
    "내 정보가 실패해도 바뀐 접근 상태 %j는 버리지 않고 알린다",
    async (change) => {
      serve(undefined);
      const previous = await fetchAuthContext();
      const before = { ...previous, userId: undefined };
      server.use(
        http.get("/api/auth/context", () => HttpResponse.json({ ...before, ...change })),
        http.get("/api/me", () => new HttpResponse(null, { status: 503 })),
      );
      const context = await fetchAuthContext(previous);
      expect(context).toMatchObject(change);
      expect(context.userId).toBeUndefined();
    },
  );
  it("아직 계정을 확인하지 못한 탭에서는 내 정보가 일시적으로 실패해도 첫 화면을 연다", async () => {
    serve(undefined);
    server.use(http.get("/api/me", () => new HttpResponse(null, { status: 503 })));
    const context = await fetchAuthContext();
    expect(context).toMatchObject({ accessCondition: "ACTIVE", officeId: 42 });
    expect(context.userId).toBeUndefined();
  });
  it("약관 재동의 전이라 내 정보가 거절돼도 접근 상태는 읽는다", async () => {
    serve(undefined);
    server.use(
      http.get("/api/me", () =>
        HttpResponse.json({ code: "RECONSENT_REQUIRED", message: "재동의" }, { status: 403 }),
      ),
    );
    const context = await fetchAuthContext();
    expect(context).toMatchObject({ accessCondition: "ACTIVE", officeId: 42 });
    expect(context.userId).toBeUndefined();
  });
  it.each([0, 1.5, "11", null])("서버가 보낸 잘못된 사용자 번호 %j를 거절한다", async (id) => {
    serve(id);
    await expect(fetchAuthContext()).rejects.toThrow();
  });
});
