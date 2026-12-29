import { describe, expect, it } from "vitest";
import { ApiError } from "@/shared/api/client";
import { describeOverlapKinds, readOverlaps, readVisitTime } from "./direct-record";

const NOW = Date.parse("2026-11-12T15:00:00+09:00");
const read = (date: string, start: string, end = "") => readVisitTime({ date, start, end }, NOW);

describe("직접 기록하는 방문 시각", () => {
  it("끝난 시각을 비우면 시작 시각만 보낸다", () => {
    expect(read("2026-11-12", "14:00")).toEqual({ visitedAt: "2026-11-12T14:00:00+09:00" });
  });

  it("진행 중인 방문은 끝난 시각이 지금보다 뒤여도 받는다", () => {
    expect(read("2026-11-12", "14:30", "15:30")).toEqual({
      visitedAt: "2026-11-12T14:30:00+09:00",
      endedAt: "2026-11-12T15:30:00+09:00",
    });
  });

  it("자정을 넘긴 방문은 다음 날 끝난 것으로 본다", () => {
    expect(read("2026-11-11", "23:30", "00:30")).toEqual({
      visitedAt: "2026-11-11T23:30:00+09:00",
      endedAt: "2026-11-12T00:30:00+09:00",
    });
  });

  it("미래, 24시간보다 오래된 시각, 4시간을 넘는 방문은 받지 않는다", () => {
    expect(read("2026-11-12", "15:01")).toHaveProperty("errors.start");
    expect(read("2026-11-11", "14:59")).toHaveProperty("errors.start");
    expect(read("2026-11-12", "")).toHaveProperty("errors.start");
    expect(read("2026-11-12", "10:00", "14:01")).toHaveProperty("errors.end");
    expect(read("2026-11-12", "10:00", "10:00")).toHaveProperty("errors.end");
  });
});

describe("겹치는 방문", () => {
  const overlap = {
    kinds: ["MANAGER"],
    propertyId: null,
    startAt: "2026-11-12T14:00:00+09:00",
    endAt: "2026-11-12T14:30:00+09:00",
    coordinationId: null,
  };
  const conflict = (overlaps?: Array<Record<string, unknown>>) =>
    new ApiError(409, { code: "SCHEDULE_CONFLICT", message: "", overlaps });

  it("겹친 방문을 읽고, 내용이 없거나 다른 오류면 null이다", () => {
    expect(readOverlaps(conflict([overlap]))).toEqual([overlap]);
    expect(readOverlaps(conflict())).toBeNull();
    expect(readOverlaps(conflict([{ kinds: "MANAGER" }]))).toBeNull();
    expect(readOverlaps(new Error("network"))).toBeNull();
  });

  it("모르는 종류가 와도 내부 이름을 보이지 않는다", () => {
    expect(describeOverlapKinds(["MANAGER", "PROPERTY"])).toBe("담당자·매물의 다른 방문");
    expect(describeOverlapKinds(["SOMETHING_NEW"])).toBe("다른 방문");
  });
});
