import { describe, expect, it } from "vitest";
import {
  LEAD_DAYS_COUNT_MAX_ERROR,
  LEAD_DAYS_RANGE_ERROR,
  formatLeadDay,
  formatLeadDays,
  normalizeLeadDays,
  parseLeadDayInput,
  validateLeadDays,
} from "./expiry-notice";

describe("만기 알림 시점 규칙", () => {
  it("중복을 없애고 큰 값부터 정렬한다", () => {
    expect(normalizeLeadDays([30, 120, 30, 7, 90])).toEqual([120, 90, 30, 7]);
  });

  it("시점을 만기 기준 문구로 표시한다", () => {
    expect(formatLeadDay(90)).toBe("만기 90일 전");
    expect(formatLeadDays([30, 120, 60, 90])).toBe("만기 120일·90일·60일·30일 전");
    expect(formatLeadDays([7])).toBe("만기 7일 전");
  });

  it("0개와 7개 이상과 범위 밖 값을 저장 전에 막는다", () => {
    expect(validateLeadDays([])).toBe("알림 시점을 1개 이상 골라 주세요.");
    expect(validateLeadDays([1, 2, 3, 4, 5, 6, 7])).toBe(LEAD_DAYS_COUNT_MAX_ERROR);
    expect(validateLeadDays([0])).toBe(LEAD_DAYS_RANGE_ERROR);
    expect(validateLeadDays([366])).toBe(LEAD_DAYS_RANGE_ERROR);
    expect(validateLeadDays([1.5])).toBe(LEAD_DAYS_RANGE_ERROR);
  });

  it("1개부터 6개까지, 1일부터 365일까지는 통과시킨다", () => {
    expect(validateLeadDays([1])).toBeUndefined();
    expect(validateLeadDays([365, 120, 90, 60, 30, 7])).toBeUndefined();
  });

  it("직접 입력은 1~365 사이의 숫자만 받는다", () => {
    expect(parseLeadDayInput(" 45 ")).toEqual({ day: 45 });
    expect(parseLeadDayInput("007")).toEqual({ day: 7 });
    expect(parseLeadDayInput("365")).toEqual({ day: 365 });
    expect(parseLeadDayInput("")).toEqual({ error: "알림 시점을 일수로 입력해 주세요." });
    expect(parseLeadDayInput("0")).toEqual({ error: LEAD_DAYS_RANGE_ERROR });
    expect(parseLeadDayInput("366")).toEqual({ error: LEAD_DAYS_RANGE_ERROR });
    expect(parseLeadDayInput("1.5")).toEqual({ error: LEAD_DAYS_RANGE_ERROR });
  });
});
