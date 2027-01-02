import { describe, expect, it } from "vitest";
import {
  addMonths,
  datesIn,
  isCalendarDate,
  monthGridRange,
  moveDate,
  periodLabel,
  weekRange,
} from "./range";

describe("달력 날짜 계산", () => {
  it("한 달 칸은 일요일에 시작하고 42일을 넘지 않는다", () => {
    expect(monthGridRange("2026-11-10")).toEqual({ from: "2026-11-01", to: "2026-12-05" });
    for (let month = 1; month <= 24; month += 1) {
      const range = monthGridRange(addMonths("2026-01-15", month));
      const days = datesIn(range).length;
      expect(days % 7).toBe(0);
      expect(days).toBeLessThanOrEqual(42);
    }
  });

  it("해와 달이 바뀌는 이동에서 없는 날짜를 만들지 않는다", () => {
    expect(addMonths("2027-01-31", 1)).toBe("2027-02-28");
    expect(addMonths("2026-12-31", 1)).toBe("2027-01-31");
    expect(addMonths("2027-01-31", -2)).toBe("2026-11-30");
    expect(moveDate("2026-12-31", "day", 1)).toBe("2027-01-01");
    expect(weekRange("2027-01-01")).toEqual({ from: "2026-12-27", to: "2027-01-02" });
  });

  it("주소에 적힌 잘못된 날짜를 받지 않는다", () => {
    expect(isCalendarDate("2026-11-10")).toBe(true);
    for (const value of [null, "", "2026-02-30", "2026-13-01", "abc"]) {
      expect(isCalendarDate(value)).toBe(false);
    }
  });

  it("보기 단위에 맞는 기간 이름을 만든다", () => {
    expect(periodLabel("2026-11-10", "month")).toBe("2026년 11월");
    expect(periodLabel("2026-11-10", "week")).toBe("2026년 11월 8일 ~ 11월 14일");
    expect(periodLabel("2026-11-10", "day")).toBe("2026년 11월 10일 화요일");
  });
});
