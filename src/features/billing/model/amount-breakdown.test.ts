import { describe, expect, it } from "vitest";
import { OptionalAmountBreakdownSchema } from "@/lib/api/contracts/billing.schema";
import {
  amountWithSplitText,
  resolveAmountSplit,
  serverSplitOf,
  splitText,
} from "./amount-breakdown";

const breakdown = (supplyAmount: number, vatAmount: number, totalAmount: number) => ({
  supplyAmount,
  vatAmount,
  totalAmount,
});

describe("서버 공급가액·부가세 분해", () => {
  // BE 계약의 가격 3종(세율 1000bp, 정액 규칙 반올림) 분해 값이다.
  it.each([
    [39000, 35455, 3545],
    [59000, 53636, 5364],
    [79000, 71818, 7182],
    [19500, 17727, 1773],
    [29500, 26818, 2682],
    [39500, 35909, 3591],
  ])("%i원은 서버 분해 %i + %i를 그대로 쓰고 기존 응답 필드와도 같다", (total, supply, vat) => {
    expect(serverSplitOf(total, breakdown(supply, vat, total))).toEqual({ supply, vat });
    expect(serverSplitOf(total, breakdown(supply, vat, total), { vat, supply })).toEqual({
      supply,
      vat,
    });
    // 서버 분해가 없는 현 운영 응답은 임시 표로 같은 값이 나온다.
    expect(resolveAmountSplit(total, undefined)).toEqual({ supply, vat });
    expect(resolveAmountSplit(total, null)).toEqual({ supply, vat });
    expect(resolveAmountSplit(total, breakdown(supply, vat, total))).toEqual({ supply, vat });
  });

  it("서버 값이 FE 표와 다르면 서버 값을 우선하고 다시 계산하지 않는다", () => {
    // 구형 규칙(내림) 값이다. 반올림 표(5,364)와 다르지만 서버 값이 맞다.
    expect(resolveAmountSplit(59000, breakdown(53637, 5363, 59000))).toEqual({
      supply: 53637,
      vat: 5363,
    });
    // 표에 없는 금액도 서버가 주면 그대로 쓴다.
    expect(resolveAmountSplit(61000, breakdown(55455, 5545, 61000))).toEqual({
      supply: 55455,
      vat: 5545,
    });
  });

  it("구형 경로는 서버 값이 있을 때만 분해하고 표나 계산으로 채우지 않는다", () => {
    expect(serverSplitOf(59000, undefined)).toBeNull();
    expect(serverSplitOf(59000, null)).toBeNull();
    expect(serverSplitOf(59900, breakdown(54455, 5445, 59900))).toEqual({
      supply: 54455,
      vat: 5445,
    });
  });

  it.each([
    ["공급가액과 부가세의 합이 합계와 다르면", 59000, breakdown(53636, 5365, 59000)],
    ["합계가 같은 응답의 기존 금액과 다르면", 59000, breakdown(53637, 5364, 59001)],
    ["합계가 기존 금액보다 작으면", 79000, breakdown(35455, 3545, 39000)],
    ["음수가 있으면", 59000, breakdown(59001, -1, 59000)],
    ["소수가 있으면", 59000, breakdown(53636.5, 5363.5, 59000)],
    ["숫자가 아니면", 59000, breakdown(Number.NaN, 5364, 59000)],
  ])("%s 서버 분해를 쓰지 않고 안전하게 되돌아간다", (_title, total, value) => {
    expect(serverSplitOf(total, value)).toBeNull();
    // 표에 있는 금액은 임시 표로, 표에 없는 금액은 분해 없이 합계만 보인다.
    expect(resolveAmountSplit(total, value)).toEqual(
      total === 59000
        ? { supply: 53636, vat: 5364 }
        : total === 79000
          ? { supply: 71818, vat: 7182 }
          : null,
    );
    expect(resolveAmountSplit(12345, value)).toBeNull();
  });

  it("같은 응답의 기존 부가세와 어긋나면 서버 분해 대신 기존 부가세로 되돌아간다", () => {
    const value = breakdown(53636, 5364, 59000);
    expect(serverSplitOf(59000, value, { vat: 5363 })).toBeNull();
    expect(serverSplitOf(59000, value, { supply: 53637 })).toBeNull();
    expect(resolveAmountSplit(59000, value, { vat: 5363 })).toEqual({ supply: 53637, vat: 5363 });
    // 기존 값이 비어 있으면 대조하지 않는다.
    expect(serverSplitOf(59000, value, { vat: null, supply: undefined })).toEqual({
      supply: 53636,
      vat: 5364,
    });
  });

  it("분해가 없고 기존 부가세도 없으면 알려진 금액만 표로 나누고 그 밖은 합계만 둔다", () => {
    expect(resolveAmountSplit(12345, undefined)).toBeNull();
    expect(resolveAmountSplit(12345, undefined, { vat: 1122 })).toEqual({
      supply: 11223,
      vat: 1122,
    });
  });

  it("문구는 기존 표현으로 보이고 분해가 없으면 부가세 포함만 붙인다", () => {
    expect(splitText({ supply: 53636, vat: 5364 })).toBe("공급가액 53,636원 + 부가세 5,364원");
    expect(amountWithSplitText(59000, { supply: 53636, vat: 5364 })).toBe(
      "59,000원 (부가세 포함 · 공급가액 53,636원 + 부가세 5,364원)",
    );
    expect(amountWithSplitText(59000, null)).toBe("59,000원 (부가세 포함)");
  });
});

describe("분해 응답 스키마", () => {
  it("값이 없거나 null이거나 모양이 어긋나도 응답 전체를 거절하지 않는다", () => {
    expect(OptionalAmountBreakdownSchema.parse(undefined)).toBeUndefined();
    expect(OptionalAmountBreakdownSchema.parse(null)).toBeNull();
    expect(OptionalAmountBreakdownSchema.parse({ supplyAmount: "x" })).toBeUndefined();
    expect(OptionalAmountBreakdownSchema.parse("깨진 값")).toBeUndefined();
  });

  it("알 수 없는 추가 필드는 버리고 알려진 세 값만 남긴다", () => {
    expect(
      OptionalAmountBreakdownSchema.parse({
        supplyAmount: 53636,
        vatAmount: 5364,
        totalAmount: 59000,
        roundingMode: "HALF_UP",
      }),
    ).toEqual({ supplyAmount: 53636, vatAmount: 5364, totalAmount: 59000 });
  });
});
