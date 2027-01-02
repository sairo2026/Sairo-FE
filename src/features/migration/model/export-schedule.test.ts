import { describe, expect, it } from "vitest";
import { exportScheduleStateText } from "./export-schedule";

const base = { saved: true, enabled: false, frequency: "MONTHLY", stoppedReason: null };

describe("정기 내보내기 상태 문구", () => {
  it.each<[Parameters<typeof exportScheduleStateText>[0], string]>([
    [{ ...base, saved: false, frequency: null }, "예약하지 않음"],
    [{ ...base, enabled: true }, "켜짐 · 매달 1일"],
    [{ ...base, stoppedReason: "OWNER_STOPPED" }, "대표가 멈췄습니다."],
    [{ ...base, stoppedReason: "OFFICE_CLOSED" }, "구독이나 사무소가 종료되어 멈췄습니다."],
    [{ ...base, stoppedReason: "NEW_REASON" }, "멈춰 있습니다."],
  ])("%o", (schedule, expected) => {
    expect(exportScheduleStateText(schedule)).toBe(expected);
  });

  it("대표가 바뀌거나 제한되어 멈췄으면 다시 예약하라고 알린다", () => {
    for (const stoppedReason of ["OWNER_CHANGED", "OFFICE_RESTRICTED"]) {
      expect(exportScheduleStateText({ ...base, stoppedReason })).toContain("다시 예약해 주세요");
    }
  });
});
