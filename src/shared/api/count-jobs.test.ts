import { describe, expect, it } from "vitest";
import { CountJobSchema } from "./count-jobs";

describe("CountJobSchema 서버 계약", () => {
  it("접수 즉시 RUNNING이고 선택 필드가 null이어도 값 없음으로 읽는다", () => {
    const job = CountJobSchema.parse({
      jobId: "job-1",
      status: "RUNNING",
      totalElements: null,
      countedAt: null,
      elapsedMs: 120,
      pollAfterMs: null,
    });
    expect(job.status).toBe("RUNNING");
    expect(job.totalElements).toBeUndefined();
    expect(job.countedAt).toBeUndefined();
    expect(job.pollAfterMs).toBeUndefined();
    expect(job.elapsedMs).toBe(120);
  });

  it("QUEUED 상태가 와도 읽을 수 있다", () => {
    const job = CountJobSchema.parse({ jobId: 7, status: "QUEUED" });
    expect(job.status).toBe("QUEUED");
    expect(job.jobId).toBe("7");
  });

  it("만료된 작업의 경과 시간 0과 값 없는 건수를 오류 없이 읽는다", () => {
    const job = CountJobSchema.parse({
      jobId: "job-1",
      status: "EXPIRED",
      elapsedMs: 0,
      totalElements: null,
      pollAfterMs: null,
    });
    expect(job.status).toBe("EXPIRED");
    expect(job.elapsedMs).toBe(0);
    expect(job.totalElements).toBeUndefined();
  });

  it("완료된 작업은 건수와 센 시각을 읽는다", () => {
    const job = CountJobSchema.parse({
      jobId: "job-1",
      status: "SUCCEEDED",
      totalElements: 12_345,
      countedAt: "2026-12-15T20:31:07+09:00",
      elapsedMs: 900,
      pollAfterMs: null,
    });
    expect(job.totalElements).toBe(12_345);
    expect(job.countedAt).toBe("2026-12-15T20:31:07+09:00");
  });
});
