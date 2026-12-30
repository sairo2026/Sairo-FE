// @vitest-environment jsdom
import { HttpResponse, http } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { server, startMockServer } from "@/mocks/server";
import { fetchAuthContext } from "./auth-context.api";

let stop: () => void;
beforeAll(() => {
  stop = startMockServer();
});
afterEach(() => server.resetHandlers());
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
