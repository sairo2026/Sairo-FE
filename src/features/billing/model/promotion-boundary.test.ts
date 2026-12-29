import { describe, expect, it } from "vitest";
import { crossedBoundary, promotionBoundaryDelay } from "./promotion-boundary";

const start = "2026-12-23T00:00:00+09:00";
const end = "2027-01-01T00:00:00+09:00";
const at = (iso: string) => Date.parse(iso);

describe("프로모션 경계에서 다시 읽는 시각", () => {
  it("마감 전에는 마감 시각에 읽도록 기다린다", () => {
    expect(promotionBoundaryDelay([start, end], at("2026-12-31T23:59:50+09:00"))).toBe(10_000);
  });

  it("마감 직후 10분은 서버 시계가 늦어도 새 상태를 받도록 되풀이하고 그 뒤에는 멈춘다", () => {
    expect(promotionBoundaryDelay([start, end], at(end))).toBe(30_000);
    expect(promotionBoundaryDelay([start, end], at("2027-01-01T00:09:59+09:00"))).toBe(30_000);
    expect(promotionBoundaryDelay([start, end], at("2027-01-01T00:10:00+09:00"))).toBe(false);
  });

  it("시작 전이면 마감이 아니라 시작 시각을 먼저 기다린다", () => {
    expect(promotionBoundaryDelay([start, end], at("2026-12-22T23:59:00+09:00"))).toBe(60_000);
  });

  it("시작 직후라도 마감이 30초보다 가까우면 마감 시각에 읽는다", () => {
    const soon = "2026-12-23T00:00:20+09:00";
    expect(promotionBoundaryDelay([start, soon], at("2026-12-23T00:00:05+09:00"))).toBe(15_000);
  });

  it("타이머 한도를 넘는 먼 경계도 곧바로 되풀이하지 않는다", () => {
    expect(promotionBoundaryDelay([end], at("2026-11-01T00:00:00+09:00"))).toBe(2 ** 31 - 1);
  });

  it("기한이 없거나 읽을 수 없으면 주기적으로 읽지 않는다", () => {
    expect(promotionBoundaryDelay([null, undefined, "날짜 아님"], at(end))).toBe(false);
  });

  it("마지막으로 읽은 뒤 경계가 지난 경우만 가려낸다", () => {
    const before = at("2026-12-31T22:00:00+09:00");
    const after = at("2027-01-01T03:00:00+09:00");
    expect(crossedBoundary([start, end], before, after)).toBe(true);
    expect(crossedBoundary([start, end], before, before + 3_600_000)).toBe(false);
    expect(crossedBoundary([start, end], after, after + 3_600_000)).toBe(false);
    expect(crossedBoundary([null], before, after)).toBe(false);
  });
});
