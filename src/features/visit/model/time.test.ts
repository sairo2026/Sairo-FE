import { describe, expect, it } from "vitest";
import { formatMonthDay, formatVisitRange, todayKst } from "./time";

// 날짜를 고정하지 않고 앱 시계(Date.now)의 서울 기준 해를 기준으로 연말·연초 값을 만든다.
const thisYear = Number(todayKst().slice(0, 4));
const nextYear = thisYear + 1;
const kst = (year: number, monthDay: string, time: string) =>
  `${year}-${monthDay}T${time}:00+09:00`;

describe("방문 날짜 표시의 연도", () => {
  it("앱 시계와 같은 해면 연도를 생략한다", () => {
    expect(formatVisitRange(kst(thisYear, "12-31", "10:00"), kst(thisYear, "12-31", "10:30"))).toBe(
      "12월 31일 10:00~10:30",
    );
    expect(formatMonthDay(kst(thisYear, "01-03", "09:00"))).toBe("1월 3일");
  });

  it("앱 시계와 다른 해면 연도를 붙인다", () => {
    expect(formatVisitRange(kst(nextYear, "01-03", "10:00"), kst(nextYear, "01-03", "10:30"))).toBe(
      `${nextYear}년 1월 3일 10:00~10:30`,
    );
    expect(formatVisitRange(kst(thisYear - 1, "12-30", "15:00"), null)).toBe(
      `${thisYear - 1}년 12월 30일 15:00`,
    );
  });

  it("연말 기준 시각에서 해를 넘는 구간은 다음 해 쪽에만 연도를 붙인다", () => {
    const yearEnd = Date.parse(kst(thisYear, "12-31", "23:59"));
    expect(
      formatVisitRange(
        kst(thisYear, "12-31", "23:30"),
        kst(nextYear, "01-01", "00:30"),
        false,
        yearEnd,
      ),
    ).toBe(`12월 31일 23:30~${nextYear}년 1월 1일 00:30`);
  });

  it("연초 기준 시각은 서울 날짜로 해를 정한다(UTC로는 아직 전년도)", () => {
    // 서울 1월 1일 00:10은 UTC로 전년도 12월 31일 15:10이다.
    const newYearKst = Date.parse(kst(nextYear, "01-01", "00:10"));
    expect(formatVisitRange(kst(nextYear, "01-01", "10:00"), null, false, newYearKst)).toBe(
      "1월 1일 10:00",
    );
    expect(formatMonthDay(kst(thisYear, "12-31", "10:00"), true, newYearKst)).toMatch(
      new RegExp(`^${thisYear}년 12월 31일 \\([일월화수목금토]\\)$`),
    );
  });
});
