import { describe, expect, it } from "vitest";
import {
  downloadLinkLifetime,
  exportEventLabel,
  exportPeriodText,
  exportTablesText,
  isPeriodReversed,
  lastMonthPeriod,
  lastQuarterPeriod,
} from "./export-options";

describe("내보내기 기간", () => {
  it.each([
    ["2026-11-10T00:00:00Z", { from: "2026-10-01", to: "2026-10-31" }],
    ["2027-01-15T00:00:00Z", { from: "2026-12-01", to: "2026-12-31" }],
    ["2027-03-01T00:00:00Z", { from: "2027-02-01", to: "2027-02-28" }],
    // 한국은 이미 3월 1일이다.
    ["2028-02-29T15:30:00Z", { from: "2028-02-01", to: "2028-02-29" }],
  ])("%s의 지난달", (now, expected) => {
    expect(lastMonthPeriod(new Date(now))).toEqual(expected);
  });

  it.each([
    ["2026-11-10T00:00:00Z", { from: "2026-07-01", to: "2026-09-30" }],
    ["2027-01-15T00:00:00Z", { from: "2026-10-01", to: "2026-12-31" }],
    // 한국은 이미 4월 1일이다.
    ["2027-03-31T15:00:00Z", { from: "2027-01-01", to: "2027-03-31" }],
  ])("%s의 지난 분기", (now, expected) => {
    expect(lastQuarterPeriod(new Date(now))).toEqual(expected);
  });

  it("종료일이 앞설 때만 잘못된 기간으로 본다", () => {
    expect(isPeriodReversed({ from: "2026-10-02", to: "2026-10-01" })).toBe(true);
    expect(isPeriodReversed({ from: "2026-10-01", to: "2026-10-01" })).toBe(false);
    expect(isPeriodReversed({ from: "2026-10-01", to: "" })).toBe(false);
  });
});

describe("내보내기 조건 표시", () => {
  it("표와 기간을 읽을 수 있는 말로 바꾼다", () => {
    expect(exportTablesText({ tables: ["CUSTOMER", "PROPERTY"] })).toBe("고객, 매물");
    expect(exportTablesText({ tables: null })).toBeNull();
    expect(exportPeriodText({ from: "2026-10-01", to: "2026-10-31" })).toBe(
      "등록일 2026-10-01 ~ 2026-10-31",
    );
    expect(exportPeriodText({ from: "2026-10-01" })).toBe("등록일 2026-10-01부터");
    expect(exportPeriodText({ to: "2026-10-31" })).toBe("등록일 2026-10-31까지");
    expect(exportPeriodText({})).toBeNull();
  });

  it("모르는 코드는 화면에 그대로 내보내지 않는다", () => {
    expect(exportTablesText({ tables: ["NEW_TABLE"] })).toBe("그 밖의 표");
    expect(exportEventLabel("NEW_ACTION")).toBe("그 밖의 처리");
  });
});

describe("내려받기 주소를 쓸 수 있는 시간", () => {
  const MINUTE = 60_000;
  const now = new Date("2026-12-30T10:00:00+09:00").getTime();
  const at = (minutes: number) => new Date(now + minutes * MINUTE).toISOString();

  it.each([
    ["주소가 먼저 끝나면 주소 만료까지", at(7), at(300), 7],
    ["파일 보관이 먼저 끝나면 보관 만료까지", at(10), at(3), 3],
    ["PC 시계가 한 시간 빨라도 받을 수 있는 파일을 막지 않고 10분", at(-50), at(600), 10],
    ["PC 시계가 빨라도 보관이 먼저 끝나는 만큼은 줄인다", at(-50), at(-57), 3],
    ["PC 시계가 느려도 10분을 넘기지 않는다", at(70), at(600), 10],
    ["주소 만료 시각이 없으면 10분", null, at(600), 10],
    ["주소 만료 시각이 없고 보관이 곧 끝나면 보관 만료까지", null, at(3), 3],
  ])("%s", (_label, expiresAt, fileExpiresAt, minutes) => {
    expect(downloadLinkLifetime({ expiresAt, fileExpiresAt }, now)).toBe(minutes * MINUTE);
  });
});
