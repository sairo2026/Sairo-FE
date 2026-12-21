import { describe, expect, it } from "vitest";
import { DEFAULT_COUNT_CAP, resolveCap, resolveHasNext } from "./capped-count";

describe("resolveCap", () => {
  it("capped가 아니거나 없으면 상한 표시를 하지 않는다", () => {
    expect(resolveCap({ kind: "count", totalElements: 9_999 })).toBeUndefined();
    expect(resolveCap({ kind: "count", capped: false, cappedAt: 10_000 })).toBeUndefined();
    expect(
      resolveCap({ kind: "list", capped: false, cappedAt: 5, totalElements: 3 }),
    ).toBeUndefined();
  });

  it("구 서버처럼 cappedAt이 없으면 요청한 상한, 그것도 없으면 10,000을 쓴다", () => {
    expect(resolveCap({ kind: "count", capped: true, totalElements: 10_000 })).toBe(10_000);
    expect(
      resolveCap({ kind: "count", capped: true, totalElements: 5_000, requestedLimit: 5_000 }),
    ).toBe(5_000);
    expect(resolveCap({ kind: "list", capped: true, totalElements: 10_001 })).toBe(
      DEFAULT_COUNT_CAP,
    );
  });

  it.each([0, -1, 1.5, "10000", null, Number.NaN, Number.POSITIVE_INFINITY])(
    "비정상 cappedAt(%s)은 무시한다",
    (cappedAt) => {
      expect(resolveCap({ kind: "count", capped: true, cappedAt, totalElements: 10_000 })).toBe(
        10_000,
      );
    },
  );

  it("count 응답에서 cappedAt과 총 건수가 다르면 모순으로 보고 요청한 상한을 쓴다", () => {
    expect(
      resolveCap({
        kind: "count",
        capped: true,
        cappedAt: 20_000,
        totalElements: 10_000,
        requestedLimit: 10_000,
      }),
    ).toBe(10_000);
    expect(
      resolveCap({ kind: "count", capped: true, cappedAt: 20_000, totalElements: 20_000 }),
    ).toBe(20_000);
  });

  it("목록 응답은 총 건수가 상한보다 커도 정상이고, 상한이 총 건수보다 크면 모순이다", () => {
    expect(
      resolveCap({ kind: "list", capped: true, cappedAt: 10_000, totalElements: 10_026 }),
    ).toBe(10_000);
    expect(
      resolveCap({ kind: "list", capped: true, cappedAt: 20_000, totalElements: 10_026 }),
    ).toBe(10_000);
  });
});

describe("resolveHasNext", () => {
  it("hasNext가 있으면 그대로 쓴다", () => {
    expect(resolveHasNext({ hasNext: false, page: 0, size: 25, totalElements: 99 })).toBe(false);
    expect(resolveHasNext({ hasNext: true, page: 0, size: 25, totalElements: 1 })).toBe(true);
  });

  it("없으면 총 건수로 정한다", () => {
    expect(resolveHasNext({ page: 0, size: 25, totalElements: 26 })).toBe(true);
    expect(resolveHasNext({ page: 1, size: 25, totalElements: 50 })).toBe(false);
    // 하한 총 건수(offset+size+1)이면 다음 쪽이 있다.
    expect(resolveHasNext({ page: 400, size: 25, totalElements: 10_026 })).toBe(true);
  });
});
