import { describe, expect, it } from "vitest";
import { promotionEnd, promotionPeriod } from "./paid-promotion-summary";

describe("출시 프로모션 기간 표시", () => {
  it("서울 자정에 끝나는 기간은 이용할 수 있는 마지막 날짜로 보인다", () => {
    expect(promotionPeriod("2027-01-01T00:00:00+09:00", "2027-02-01T00:00:00+09:00")).toBe(
      "2027년 1월 1일 ~ 2027년 1월 31일",
    );
    expect(promotionEnd("2027-01-31T15:00:00Z")).toBe("2027년 1월 31일");
  });

  it("낮에 끝나는 기간은 이어지는 기간과 날짜가 겹쳐 보이지 않게 시각까지 보인다", () => {
    const paid = promotionPeriod("2026-12-29T14:30:00+09:00", "2027-01-29T14:30:00+09:00");
    const free = promotionPeriod("2027-01-29T14:30:00+09:00", "2027-03-29T14:30:00+09:00");
    expect(paid).toBe("2026년 12월 29일 오후 2:30부터 2027년 1월 29일 오후 2:30 전까지");
    expect(free).toBe("2027년 1월 29일 오후 2:30부터 2027년 3월 29일 오후 2:30 전까지");
    expect(promotionEnd("2027-03-29T14:30:00+09:00")).toBe("2027년 3월 29일 오후 2:30");
  });

  it("읽을 수 없는 시각은 비운다", () => {
    expect(promotionEnd(null)).toBe("");
    expect(promotionPeriod("2027-01-01T00:00:00+09:00", undefined)).toBe("");
    expect(promotionPeriod("날짜 아님", "2027-02-01T00:00:00+09:00")).toBe("");
  });
});
