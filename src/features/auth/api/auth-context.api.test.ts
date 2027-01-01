// @vitest-environment jsdom
import { HttpResponse, http } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { server, startMockServer } from "@/mocks/server";
import { forgetConfirmedSessionPrincipalInTab } from "@/shared/session/session-principal";
import * as trustedDevice from "@/features/ops/trusted-device/trusted-device-api";
import { fetchAuthContext, fetchOperatorMeRecovering } from "./auth-context.api";

let stop: () => void;
beforeAll(() => {
  stop = startMockServer();
});
afterEach(() => {
  server.resetHandlers();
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
  it("구버전 서버는 사용자 번호 없이 읽는다", async () => {
    serve(undefined);
    expect((await fetchAuthContext()).userId).toBeUndefined();
  });
  it.each([0, 1.5, "11", null])("서버가 보낸 잘못된 사용자 번호 %j를 거절한다", async (id) => {
    serve(id);
    await expect(fetchAuthContext()).rejects.toThrow();
  });
});
