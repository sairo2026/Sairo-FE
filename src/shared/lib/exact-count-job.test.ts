import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/shared/api/api-error";
import type { CountJob } from "@/shared/api/count-jobs";
import {
  AUTO_RETRY_MAX_SECONDS,
  ExactCountJobController,
  MAX_STATUS_FAILURES,
  RATE_LIMIT_AUTO_RETRIES,
  nextPollDelay,
} from "./exact-count-job";
import type { ExactCountJobApi } from "./exact-count-job";

function job(partial: Partial<CountJob> & Pick<CountJob, "status">): CountJob {
  return { jobId: "job-1", elapsedMs: 0, ...partial };
}

function apiError(status: number, retryAfterSeconds?: number) {
  return new ApiError(status, {
    code: status === 429 ? "RATE_LIMITED" : "ERROR",
    message: "오류",
    traceId: "t",
    ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
  });
}

function limitError(reason: string | undefined, retryAfterSeconds: number) {
  return new ApiError(429, {
    code: "RATE_LIMITED",
    message: "오류",
    traceId: "t",
    retryAfterSeconds,
    ...(reason === undefined ? {} : { reason }),
  });
}

function makeApi(overrides: Partial<ExactCountJobApi> = {}) {
  const api = {
    start: vi.fn(async () => job({ status: "RUNNING" })),
    poll: vi.fn(async () => job({ status: "SUCCEEDED", totalElements: 12_345 })),
    cancel: vi.fn(async () => undefined),
    fallback: vi.fn(async () => ({ totalElements: 7, capped: false })),
    ...overrides,
  } satisfies ExactCountJobApi;
  return api;
}

function makeController(api: ExactCountJobApi, hidden = { value: false }) {
  const controller = new ExactCountJobController(api, {
    now: () => Date.now(),
    isHidden: () => hidden.value,
  });
  controller.configure("k1", { role: "OWNER" });
  return controller;
}

const view = (controller: ExactCountJobController) => controller.getSnapshot().view;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("nextPollDelay", () => {
  it.each([
    [{ pollAfterMs: 1_000 }, 1_000],
    [{ pollAfterMs: 100 }, 500],
    [{ pollAfterMs: 60_000 }, 10_000],
    [{ elapsedMs: 0 }, 1_000],
    [{ elapsedMs: 9_999 }, 1_000],
    [{ elapsedMs: 10_000 }, 2_000],
    [{ elapsedMs: 59_999 }, 2_000],
    [{ elapsedMs: 60_000 }, 5_000],
    [{}, 1_000],
  ])("%j이면 %i밀리초 뒤에 다시 확인한다", (input, expected) => {
    expect(nextPollDelay(input)).toBe(expected);
  });
});

describe("ExactCountJobController", () => {
  it("요청 → 진행 → 완료 순으로 바뀌고 서버가 준 힌트 간격으로 확인한다", async () => {
    const api = makeApi({
      start: vi.fn(async () => job({ status: "QUEUED", pollAfterMs: 1_000 })),
    });
    const controller = makeController(api);
    controller.request();
    expect(view(controller).phase).toBe("requesting");
    await vi.advanceTimersByTimeAsync(0);
    expect(view(controller)).toMatchObject({ phase: "active", status: "QUEUED" });
    expect(api.poll).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(api.poll).toHaveBeenCalledWith("job-1", expect.any(AbortSignal));
    expect(view(controller)).toEqual({
      phase: "succeeded",
      totalElements: 12_345,
      countedAt: undefined,
      reused: false,
    });
  });

  it("요청 응답이 바로 SUCCEEDED면 재사용한 결과로 표시한다", async () => {
    const api = makeApi({
      start: vi.fn(async () =>
        job({ status: "SUCCEEDED", totalElements: 5, countedAt: "2026-12-15T20:31:07+09:00" }),
      ),
    });
    const controller = makeController(api);
    controller.request();
    await vi.advanceTimersByTimeAsync(0);
    expect(view(controller)).toMatchObject({ phase: "succeeded", totalElements: 5, reused: true });
    expect(api.poll).not.toHaveBeenCalled();
  });

  it("SUCCEEDED인데 건수가 없으면 계약 위반으로 보고 실패로 처리한다", async () => {
    const api = makeApi({ start: vi.fn(async () => job({ status: "SUCCEEDED" })) });
    const controller = makeController(api);
    controller.request();
    await vi.advanceTimersByTimeAsync(0);
    expect(view(controller)).toEqual({ phase: "failed", reason: "job" });
  });

  it.each([
    ["FAILED", { phase: "failed", reason: "job" }],
    ["CANCELED", { phase: "canceled" }],
    ["EXPIRED", { phase: "expired" }],
  ] as const)("확인 결과가 %s이면 해당 상태가 된다", async (status, expected) => {
    const api = makeApi({ poll: vi.fn(async () => job({ status })) });
    const controller = makeController(api);
    controller.request();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(view(controller)).toEqual(expected);
  });

  it("진행 중에는 다시 요청해도 새로 시작하지 않는다", async () => {
    const api = makeApi({ poll: vi.fn(async () => job({ status: "RUNNING" })) });
    const controller = makeController(api);
    controller.request();
    await vi.advanceTimersByTimeAsync(0);
    controller.request();
    controller.request();
    await vi.advanceTimersByTimeAsync(0);
    expect(api.start).toHaveBeenCalledTimes(1);
  });

  it("확인이 404이면 만료로 본다", async () => {
    const api = makeApi({
      poll: vi.fn(async () => {
        throw apiError(404);
      }),
    });
    const controller = makeController(api);
    controller.request();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(view(controller)).toEqual({ phase: "expired" });
  });

  it(`확인이 ${MAX_STATUS_FAILURES}번 연달아 실패하면 멈추고, 다시 확인하면 이어간다`, async () => {
    let calls = 0;
    const api = makeApi({
      poll: vi.fn(async () => {
        calls += 1;
        if (calls <= MAX_STATUS_FAILURES) throw apiError(500);
        return job({ status: "SUCCEEDED", totalElements: 9 });
      }),
    });
    const controller = makeController(api);
    controller.request();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(view(controller)).toEqual({ phase: "failed", reason: "status" });
    expect(api.poll).toHaveBeenCalledTimes(MAX_STATUS_FAILURES);
    controller.recheck();
    await vi.advanceTimersByTimeAsync(0);
    expect(view(controller)).toMatchObject({ phase: "succeeded", totalElements: 9 });
  });

  it(`429는 ${AUTO_RETRY_MAX_SECONDS}초 이하면 ${RATE_LIMIT_AUTO_RETRIES}번까지 자동으로 다시 요청하고, 그래도 거절되면 점유 안내를 한다`, async () => {
    const api = makeApi({
      start: vi.fn(async () => {
        throw apiError(429, 3);
      }),
    });
    const controller = makeController(api);
    controller.request();
    await vi.advanceTimersByTimeAsync(0);
    expect(view(controller).phase).toBe("requesting");
    await vi.advanceTimersByTimeAsync(3_000);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(api.start).toHaveBeenCalledTimes(1 + RATE_LIMIT_AUTO_RETRIES);
    expect(view(controller)).toEqual({ phase: "busy", retryAfterSeconds: 3 });
  });

  it("긴 대기(10초 초과)를 알려주면 자동으로 다시 하지 않는다", async () => {
    const api = makeApi({
      start: vi.fn(async () => {
        throw apiError(429, 60);
      }),
    });
    const controller = makeController(api);
    controller.request();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(api.start).toHaveBeenCalledTimes(1);
    expect(view(controller)).toEqual({ phase: "busy", retryAfterSeconds: 60 });
  });

  it("Retry-After가 없으면 5초로 본다", async () => {
    const api = makeApi({
      start: vi.fn(async () => {
        throw apiError(429);
      }),
    });
    const controller = makeController(api);
    controller.request();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(view(controller)).toEqual({ phase: "busy", retryAfterSeconds: 5 });
  });

  it("점유(COUNT_JOB_BUSY)는 5초 대기로 자동 재요청을 하고 그래도 거절되면 busy로 남는다", async () => {
    const api = makeApi({
      start: vi.fn(async () => {
        throw limitError("COUNT_JOB_BUSY", 5);
      }),
    });
    const controller = makeController(api);
    controller.request();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(api.start).toHaveBeenCalledTimes(1 + RATE_LIMIT_AUTO_RETRIES);
    expect(view(controller)).toEqual({ phase: "busy", retryAfterSeconds: 5, reason: "busy" });
  });

  it.each([
    ["COUNT_JOB_INTERVAL", "interval", 3],
    ["COUNT_JOB_BUDGET", "budget", 3],
  ] as const)(
    "%s는 대기 시간이 짧아도 자동으로 다시 요청하지 않는다",
    async (code, reason, seconds) => {
      const api = makeApi({
        start: vi.fn(async () => {
          throw limitError(code, seconds);
        }),
      });
      const controller = makeController(api);
      controller.request();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(api.start).toHaveBeenCalledTimes(1);
      expect(view(controller)).toEqual({ phase: "busy", retryAfterSeconds: seconds, reason });
    },
  );

  it("알 수 없는 사유는 reason 없이 중립 busy가 되고, 짧은 대기는 기존처럼 자동 재요청한다", async () => {
    const api = makeApi({
      start: vi.fn(async () => {
        throw limitError("SOMETHING_NEW", 2);
      }),
    });
    const controller = makeController(api);
    controller.request();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(api.start).toHaveBeenCalledTimes(1 + RATE_LIMIT_AUTO_RETRIES);
    expect(view(controller)).toEqual({ phase: "busy", retryAfterSeconds: 2 });
  });

  it("상태 조회가 429를 받으면 실패로 세지 않고 알려 준 시간만큼 기다렸다가 다시 확인한다", async () => {
    let polls = 0;
    const api = makeApi({
      poll: vi.fn(async () => {
        polls += 1;
        if (polls <= MAX_STATUS_FAILURES + 2) throw limitError(undefined, 7);
        return job({ status: "SUCCEEDED", totalElements: 20_000 });
      }),
    });
    const controller = makeController(api);
    controller.request();
    await vi.advanceTimersByTimeAsync(0);
    expect(view(controller).phase).toBe("active");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(api.poll).toHaveBeenCalledTimes(1);
    // 429를 받아도 확인 실패(연속 3회)로 멈추지 않는다.
    await vi.advanceTimersByTimeAsync(7_000 * (MAX_STATUS_FAILURES + 2));
    expect(view(controller)).toMatchObject({ phase: "succeeded", totalElements: 20_000 });
  });

  it("상태 조회 429가 너무 오래 이어지면 멈추고 사용자가 다시 확인하게 한다", async () => {
    let polls = 0;
    const api = makeApi({
      poll: vi.fn(async () => {
        polls += 1;
        throw limitError(undefined, 1);
      }),
    });
    const controller = makeController(api);
    controller.request();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(view(controller)).toEqual({ phase: "failed", reason: "status" });
    expect(polls).toBe(10);
  });

  it.each([404, 405])("요청이 %i이면 기존 동기 건수 조회로 이어간다", async (status) => {
    const api = makeApi({
      start: vi.fn(async () => {
        throw apiError(status);
      }),
    });
    const controller = makeController(api);
    controller.request();
    await vi.advanceTimersByTimeAsync(0);
    expect(api.fallback).toHaveBeenCalledWith({ role: "OWNER" }, expect.any(AbortSignal));
    expect(view(controller)).toMatchObject({ phase: "succeeded", totalElements: 7, reused: false });
  });

  it("동기 조회도 상한에 걸리면 상한만 알린다", async () => {
    const api = makeApi({
      start: vi.fn(async () => {
        throw apiError(404);
      }),
      fallback: vi.fn(async () => ({ totalElements: 10_000, capped: true, cappedAt: 10_000 })),
    });
    const controller = makeController(api);
    controller.request();
    await vi.advanceTimersByTimeAsync(0);
    expect(view(controller)).toEqual({ phase: "limited", cappedAt: 10_000 });
  });

  it("그 밖의 요청 오류는 요청 실패로 처리한다", async () => {
    const api = makeApi({
      start: vi.fn(async () => {
        throw apiError(500);
      }),
    });
    const controller = makeController(api);
    controller.request();
    await vi.advanceTimersByTimeAsync(0);
    expect(view(controller)).toEqual({ phase: "failed", reason: "request" });
  });

  it("취소하면 서버에 취소를 보내고 취소 상태가 된다", async () => {
    const api = makeApi({ poll: vi.fn(async () => job({ status: "RUNNING" })) });
    const controller = makeController(api);
    controller.request();
    await vi.advanceTimersByTimeAsync(0);
    const pending = controller.cancel();
    expect(view(controller).phase).toBe("canceling");
    await pending;
    expect(api.cancel).toHaveBeenCalledWith("job-1");
    expect(view(controller)).toEqual({ phase: "canceled" });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(api.poll).not.toHaveBeenCalled();
  });

  it("취소 요청이 실패하면 작업이 계속 도는 것으로 보고 확인을 잇는다", async () => {
    let polls = 0;
    const api = makeApi({
      cancel: vi.fn(async () => {
        throw apiError(500);
      }),
      poll: vi.fn(async () => {
        polls += 1;
        return job({ status: "SUCCEEDED", totalElements: 3 });
      }),
    });
    const controller = makeController(api);
    controller.request();
    await vi.advanceTimersByTimeAsync(0);
    await controller.cancel();
    await vi.advanceTimersByTimeAsync(0);
    expect(polls).toBe(1);
    expect(view(controller)).toMatchObject({ phase: "succeeded", totalElements: 3 });
  });

  it("조건이 바뀌면 진행 중인 작업을 취소(keepalive)하고 처음 상태로 돌아가며, 늦게 온 응답은 무시한다", async () => {
    let resolveStart!: (value: CountJob) => void;
    const api = makeApi({
      start: vi.fn(() => new Promise<CountJob>((resolve) => (resolveStart = resolve))),
    });
    const controller = makeController(api);
    controller.request();
    controller.configure("k2", { role: "AGENT" });
    expect(view(controller)).toEqual({ phase: "idle" });
    resolveStart(job({ status: "SUCCEEDED", totalElements: 99 }));
    await vi.advanceTimersByTimeAsync(0);
    expect(view(controller)).toEqual({ phase: "idle" });

    // 진행 중인 작업이 있는 상태에서 조건이 바뀌면 서버 작업을 취소한다.
    const api2 = makeApi({ poll: vi.fn(async () => job({ status: "RUNNING" })) });
    const second = makeController(api2);
    second.request();
    await vi.advanceTimersByTimeAsync(0);
    second.configure("k3", {});
    expect(api2.cancel).toHaveBeenCalledWith("job-1", { keepalive: true });
    expect(view(second)).toEqual({ phase: "idle" });
  });

  it("화면을 떠나면(dispose) 진행 중인 작업을 취소하고 확인을 멈춘다", async () => {
    const api = makeApi({ poll: vi.fn(async () => job({ status: "RUNNING" })) });
    const controller = makeController(api);
    controller.request();
    await vi.advanceTimersByTimeAsync(0);
    controller.dispose();
    expect(api.cancel).toHaveBeenCalledWith("job-1", { keepalive: true });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(api.poll).not.toHaveBeenCalled();
  });

  it("탭이 숨겨진 동안에는 확인을 멈추고 다시 보이면 이어간다", async () => {
    const hidden = { value: true };
    const api = makeApi();
    const controller = makeController(api, hidden);
    controller.request();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(api.poll).not.toHaveBeenCalled();
    hidden.value = false;
    controller.resumeIfVisible();
    await vi.advanceTimersByTimeAsync(0);
    expect(api.poll).toHaveBeenCalledTimes(1);
    expect(view(controller)).toMatchObject({ phase: "succeeded" });
  });
});
