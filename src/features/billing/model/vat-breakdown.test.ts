import { describe, expect, it } from "vitest";
import { amountWithVatText, vatBreakdownText, vatSplitOf } from "./vat-breakdown";

describe("공급가액·부가세 분해", () => {
  it.each([
    [39000, 35455, 3545],
    [59000, 53636, 5364],
    [79000, 71818, 7182],
    [19500, 17727, 1773],
    [29500, 26818, 2682],
    [39500, 35909, 3591],
  ])("승인된 금액 %i원은 공급가액 %i원, 부가세 %i원으로 나눈다", (total, supply, vat) => {
    expect(vatSplitOf(total)).toEqual({ supply, vat });
    expect(supply + vat).toBe(total);
  });

  it("서버가 부가세를 주면 서버 값을 우선하고 합계에서 뺀 값을 공급가액으로 본다", () => {
    expect(vatSplitOf(59000, 5400)).toEqual({ supply: 53600, vat: 5400 });
    expect(vatSplitOf(12345, 1122)).toEqual({ supply: 11223, vat: 1122 });
  });

  it("표에 없는 금액이고 서버 부가세도 없으면 나누지 않는다", () => {
    expect(vatSplitOf(12345)).toBeNull();
    expect(vatBreakdownText(12345)).toBeNull();
    expect(vatSplitOf(12345, null)).toBeNull();
  });

  it("말이 되지 않는 서버 부가세는 쓰지 않는다", () => {
    expect(vatSplitOf(39000, -1)).toEqual({ supply: 35455, vat: 3545 });
    expect(vatSplitOf(39000, 40000)).toEqual({ supply: 35455, vat: 3545 });
  });

  it("한 줄 문구로 보여 준다", () => {
    expect(vatBreakdownText(39000)).toBe("공급가액 35,455원 + 부가세 3,545원");
  });

  it("합계 문구는 분해할 수 있으면 분해를 붙이고 없으면 부가세 포함만 붙인다", () => {
    expect(amountWithVatText(19500, 1773)).toBe(
      "19,500원 (부가세 포함 · 공급가액 17,727원 + 부가세 1,773원)",
    );
    expect(amountWithVatText(12345)).toBe("12,345원 (부가세 포함)");
  });
});
