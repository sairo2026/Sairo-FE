import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import { ApiError, ApiNetworkError } from "./client";
import { submitUploadedParts } from "./submit-uploaded-parts";

const session = vi.hoisted(() => ({ epoch: 0 }));
vi.mock("@/shared/session/session-principal", async (load) => ({
  ...(await load<object>()),
  readTabPrincipalEpoch: () => session.epoch,
}));

const paths = ["/api/contracts/1/document-uploads/31", "/api/contracts/1/document-uploads/32"];
const states: Record<string, string> = {};
const server = setupServer(
  http.get("*/api/contracts/1/document-uploads/:id", ({ params }) =>
    HttpResponse.json({ uploadId: Number(params.id), status: states[String(params.id)] }),
  ),
);
const originalFetch = globalThis.fetch;
beforeAll(() => {
  server.listen({ onUnhandledRequest: "error" });
  const interceptedFetch = globalThis.fetch;
  globalThis.fetch = (input, init) =>
    interceptedFetch(
      typeof input === "string" && input.startsWith("/") ? `http://localhost${input}` : input,
      init,
    );
});
beforeEach(() => {
  session.epoch = 0;
  states["31"] = "COMPLETED";
  states["32"] = "COMPLETED";
});
afterEach(() => server.resetHandlers());
afterAll(() => {
  server.close();
  globalThis.fetch = originalFetch;
});

const timeout = () => new ApiNetworkError("timeout");
const conflict = () => new ApiError(409, { code: "INVALID_TRANSITION", message: "" });

describe("나눠 올린 파일의 마지막 제출", () => {
  it("응답을 받으면 한 번만 제출한다", async () => {
    const submit = vi.fn().mockResolvedValue("저장");
    await expect(submitUploadedParts("member", paths, submit)).resolves.toBe("저장");
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it("응답을 받지 못했고 실제로 저장되지 않았으면 같은 번호로 다시 제출해 끝낸다", async () => {
    const submit = vi.fn().mockRejectedValueOnce(timeout()).mockResolvedValue("저장");
    await expect(submitUploadedParts("member", paths, submit)).resolves.toBe("저장");
    expect(submit).toHaveBeenCalledTimes(2);
  });

  it("앞선 제출을 처리 중이면 기다리고, 이미 저장됐으면 성공으로 끝낸다", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    onTestFinished(() => void vi.useRealTimers());
    const submit = vi
      .fn()
      .mockRejectedValueOnce(timeout())
      .mockRejectedValueOnce(
        new ApiError(429, { code: "RATE_LIMITED", message: "", retryAfterSeconds: 2 }),
      )
      .mockRejectedValue(conflict());
    const done = submitUploadedParts("member", paths, submit);
    await vi.advanceTimersByTimeAsync(2_000);
    await expect(done).resolves.toBeUndefined();
    expect(submit).toHaveBeenCalledTimes(3);
  });

  it("하나라도 완료되지 않았으면 거절을 그대로 알린다", async () => {
    states["32"] = "CANCELLED";
    const submit = vi.fn().mockRejectedValueOnce(timeout()).mockRejectedValue(conflict());
    await expect(submitUploadedParts("member", paths, submit)).rejects.toMatchObject({
      status: 409,
    });
  });

  it("번호를 완료로 바꾸는 중이면 잠시 뒤 다시 읽어 성공으로 끝낸다", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    onTestFinished(() => void vi.useRealTimers());
    states["32"] = "UPLOADING";
    const submit = vi.fn().mockRejectedValueOnce(timeout()).mockRejectedValue(conflict());
    const done = submitUploadedParts("member", paths, submit);
    setTimeout(() => {
      states["32"] = "COMPLETED";
    }, 1_000);
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(done).resolves.toBeUndefined();
  });

  it("두 번째 제출로도 결과를 알 수 없으면 거절이 아니라 처음 오류를 돌려준다", async () => {
    for (const status of [401, 403, 429, 503]) {
      const submit = vi
        .fn()
        .mockRejectedValueOnce(timeout())
        .mockRejectedValue(new ApiError(status, { code: "UNUSED", message: "" }));
      await expect(submitUploadedParts("member", paths, submit)).rejects.toMatchObject({
        kind: "timeout",
      });
    }
  });

  it("처음부터 거절됐거나 기다리는 사이 계정이 바뀌면 다시 제출하지 않는다", async () => {
    const rejected = vi.fn().mockRejectedValue(conflict());
    await expect(submitUploadedParts("member", paths, rejected)).rejects.toMatchObject({
      status: 409,
    });
    expect(rejected).toHaveBeenCalledTimes(1);

    const moved = vi.fn().mockImplementation(async () => {
      session.epoch += 1;
      throw timeout();
    });
    await expect(submitUploadedParts("member", paths, moved)).rejects.toMatchObject({
      kind: "aborted",
    });
    expect(moved).toHaveBeenCalledTimes(1);
  });
});
