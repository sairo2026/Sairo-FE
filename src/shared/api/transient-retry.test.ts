import { describe, expect, it } from "vitest";
import { ApiError, ApiNetworkError } from "./api-error";
import { isTransientGatewayError, isWithinServerWait } from "./error-kind";
import { shouldRetryTransient, transientRetryDelay } from "./query-client";

const apiError = (status: number) => new ApiError(status, { code: "X", message: "m" });

describe("isTransientGatewayError", () => {
  it.each([502, 503, 504])("%s는 일시적인 오류로 본다", (status) => {
    expect(isTransientGatewayError(apiError(status))).toBe(true);
  });

  it.each([400, 401, 403, 404, 409, 429, 500])("%s는 일시적인 오류로 보지 않는다", (status) => {
    expect(isTransientGatewayError(apiError(status))).toBe(false);
  });

  it("네트워크 실패와 시간 초과는 일시적이고 사용자의 취소는 아니다", () => {
    expect(isTransientGatewayError(new ApiNetworkError("network"))).toBe(true);
    expect(isTransientGatewayError(new ApiNetworkError("timeout"))).toBe(true);
    expect(isTransientGatewayError(new ApiNetworkError("offline"))).toBe(true);
    expect(isTransientGatewayError(new ApiNetworkError("aborted"))).toBe(false);
    expect(isTransientGatewayError(new Error("boom"))).toBe(false);
  });
});

describe("502·504 Retry-After 헤더", () => {
  it.each([502, 503, 504])("%s의 Retry-After 헤더 대기 시간을 읽는다", async (status) => {
    const { apiFetch } = await import("./client");
    const original = globalThis.fetch;
    globalThis.fetch = (() =>
      Promise.resolve(
        new Response(JSON.stringify({ code: "X", message: "m" }), {
          status,
          headers: { "Content-Type": "application/json", "Retry-After": "7" },
        }),
      )) as typeof fetch;
    try {
      const error = await apiFetch("/api/x", { retry: false }).catch((e: unknown) => e);
      expect((error as ApiError).retryAfterSeconds).toBe(7);
    } finally {
      globalThis.fetch = original;
    }
  });
});

describe("isWithinServerWait", () => {
  const wait = new ApiError(503, { code: "X", message: "m", retryAfterSeconds: 120 });
  it("서버가 지정한 대기 시간 안에서만 참이다", () => {
    expect(isWithinServerWait({ error: wait, errorUpdatedAt: 1_000 }, 1_000 + 119_000)).toBe(true);
    expect(isWithinServerWait({ error: wait, errorUpdatedAt: 1_000 }, 1_000 + 120_000)).toBe(false);
  });
  it("대기 지시가 없는 오류나 다른 오류는 거짓이다", () => {
    expect(isWithinServerWait({ error: apiError(503), errorUpdatedAt: 1_000 }, 1_001)).toBe(false);
    expect(isWithinServerWait({ error: new Error("x"), errorUpdatedAt: 1_000 }, 1_001)).toBe(false);
    expect(isWithinServerWait({ error: null, errorUpdatedAt: 0 }, 1)).toBe(false);
  });
});

describe("transient retry policy", () => {
  it("일시적인 오류만 제한된 횟수 안에서 다시 시도한다", () => {
    expect(shouldRetryTransient(0, apiError(502))).toBe(true);
    expect(shouldRetryTransient(8, apiError(502))).toBe(true);
    expect(shouldRetryTransient(9, apiError(502))).toBe(false);
    expect(shouldRetryTransient(0, apiError(401))).toBe(false);
    expect(shouldRetryTransient(0, apiError(500))).toBe(false);
  });

  it("서버가 긴 대기를 지정한 일시 오류는 자동으로 다시 시도하지 않고 짧으면 다시 시도한다", () => {
    const wait = (seconds: number) =>
      new ApiError(503, { code: "X", message: "m", retryAfterSeconds: seconds });
    expect(shouldRetryTransient(0, wait(5))).toBe(true);
    expect(shouldRetryTransient(0, wait(15))).toBe(true);
    expect(shouldRetryTransient(0, wait(300))).toBe(false);
  });

  it("대기 시간 합계는 약 90초를 넘지 않고 무작위로 흩어진다", () => {
    let maxTotal = 0;
    let minTotal = 0;
    for (let count = 0; count < 9; count += 1) {
      maxTotal += transientRetryDelay(count, () => 1);
      minTotal += transientRetryDelay(count, () => 0);
    }
    expect(maxTotal).toBe(90_000);
    expect(minTotal).toBeGreaterThan(60_000);
    expect(transientRetryDelay(0, () => 0)).toBeLessThan(transientRetryDelay(0, () => 1));
  });
});
