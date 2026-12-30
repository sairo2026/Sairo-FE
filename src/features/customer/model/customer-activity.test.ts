import { describe, expect, it } from "vitest";
import type { Inquiry } from "../api/inquiry.api";
import {
  MAX_WINDOWS,
  TIME_OPTIONS,
  WEEKDAYS,
  addWindows,
  hasInquiryValues,
  hasSameHours,
  inquiryFormValues,
  summarizeWindows,
  toHoursRequest,
  toInquiryCreate,
  toInquiryUpdate,
  validateInquiry,
} from "./inquiry";
import { splitReasons } from "./match-reasons";
import { describeTimelineItem } from "./timeline";

const NOW = Date.parse("2026-11-10T12:00:00+09:00");

const inquiry: Inquiry = {
  inquiryId: 4,
  role: "DEMAND",
  title: "역삼 전세",
  demandConditionId: 9,
  dealType: "JEONSE",
  propertyId: null,
  propertyName: null,
  status: "INQUIRY",
  statusNote: null,
  statusChangedAt: "2026-11-10T09:00:00+09:00",
  version: 2,
};

describe("문의 입력", () => {
  it("고친 항목만 보내고 고친 것이 없으면 보내지 않는다", () => {
    const values = inquiryFormValues(inquiry);
    expect(toInquiryUpdate(values, inquiry, true)).toBeNull();
    expect(toInquiryUpdate({ ...values, status: "VISITED", title: " " }, inquiry, true)).toEqual({
      status: "VISITED",
      title: null,
    });
  });

  it("집주인·세입자 문의에는 희망조건을 보내지 않는다", () => {
    const values = { ...inquiryFormValues(inquiry), role: "OWNER" };
    expect(toInquiryCreate(values, true)).toMatchObject({ role: "OWNER", demandConditionId: null });
  });

  it("방문 방법은 받는 서버에만 넣고, 지우면 null을 보낸다", () => {
    const base = { ...inquiry, visitMethod: "ANYTIME" };
    const values = { ...inquiryFormValues(base), visitMethod: "" };
    expect(toInquiryUpdate(values, base, true)).toEqual({ visitMethod: null });
    expect(toInquiryUpdate(values, base, false)).toBeNull();
    expect(toInquiryCreate(values, true)).toHaveProperty("visitMethod", null);
    expect(toInquiryCreate(values, false)).not.toHaveProperty("visitMethod");
  });

  it("길이를 넘으면 저장 전에 알려 준다", () => {
    const values = { ...inquiryFormValues(null), title: "가".repeat(101) };
    expect(validateInquiry(values)).toEqual({ title: "제목은 100자까지 입력할 수 있습니다." });
  });

  it("보낸 값이 모두 들어 있을 때만 저장된 것으로 본다", () => {
    expect(hasInquiryValues({ ...inquiry, status: "VISITED" }, { status: "VISITED" })).toBe(true);
    expect(hasInquiryValues(inquiry, { status: "VISITED" })).toBe(false);
  });
});

describe("연락 가능 시간", () => {
  it("하루의 끝을 24:00으로 고를 수 있다", () => {
    expect(TIME_OPTIONS[0]).toBe("00:00");
    expect(TIME_OPTIONS.at(-1)).toBe("24:00");
  });

  it("고른 요일에 시간을 넣고 요일 순서로 묶어 보여 준다", () => {
    const result = addWindows([], ["TUE", "MON"], "10:00", "18:00");
    if ("error" in result) throw new Error(result.error);
    expect(summarizeWindows(result.windows)).toEqual(["월·화 10:00~18:00"]);
    expect(addWindows(result.windows, ["MON"], "10:00", "18:00")).toEqual({
      error: "이미 넣은 시간입니다.",
    });
  });

  it("요일이 없거나 끝이 빠르거나 개수를 넘으면 넣지 않는다", () => {
    expect(addWindows([], [], "10:00", "18:00")).toHaveProperty("error");
    expect(addWindows([], ["MON"], "18:00", "18:00")).toHaveProperty("error");
    const first = addWindows([], WEEKDAYS, "09:00", "12:00");
    if ("error" in first) throw new Error(first.error);
    const second = addWindows(first.windows, WEEKDAYS, "13:00", "18:00");
    if ("error" in second) throw new Error(second.error);
    expect(second.windows).toHaveLength(MAX_WINDOWS);
    expect(addWindows(second.windows, ["MON"], "19:00", "20:00")).toHaveProperty("error");
  });

  it("순서가 달라도 같은 시간과 메모면 저장된 것으로 본다", () => {
    const mon = { day: "MON", from: "10:00", to: "18:00" };
    const tue = { day: "TUE", from: "10:00", to: "18:00" };
    const sent = toHoursRequest([tue, mon], " ");
    expect(hasSameHours({ windows: [tue, mon], note: null, version: 1 }, sent)).toBe(true);
    expect(hasSameHours({ windows: [mon], note: null, version: 1 }, sent)).toBe(false);
  });
});

describe("이력과 이유 문구", () => {
  it("처음 만든 상태에는 화살표를 붙이지 않고 모르는 상태는 확인 필요로 보인다", () => {
    const at = "2026-11-10T09:00:00+09:00";
    expect(
      describeTimelineItem({ kind: "CONTRACT_STATUS", at, sourceId: 7, toStatus: "SIGNED" }, NOW),
    ).toMatchObject({ text: "체결", href: "/contracts/7" });
    expect(
      describeTimelineItem(
        {
          kind: "VISIT_STATUS",
          at,
          fromStatus: "CONFIRMED",
          toStatus: "SOMETHING",
        },
        NOW,
      ).text,
    ).toBe("확정 완료 → 확인 필요");
  });

  it("재연락은 서버가 업무 종류를 알려 줄 때만 구분하고 제목으로 짐작하지 않는다", () => {
    const task = { kind: "TASK_CREATED", at: "2026-11-10T09:00:00+09:00", title: "다음 연락: 김" };
    expect(describeTimelineItem(task, NOW).label).toBe("업무 추가");
    expect(describeTimelineItem({ ...task, taskKind: "RECONTACT" }, NOW).label).toBe("재연락 추가");
  });

  it("이미 일어난 종류는 시계가 조금 어긋나도 예정으로 보이지 않는다", () => {
    const at = "2026-11-10T12:01:00+09:00";
    expect(describeTimelineItem({ kind: "TASK_CREATED", at }, NOW).isUpcoming).toBeFalsy();
    expect(describeTimelineItem({ kind: "SOMETHING_NEW", at }, NOW).isUpcoming).toBe(true);
    expect(describeTimelineItem({ kind: "SOMETHING_NEW", at }, NOW + 60_000).isUpcoming).toBe(
      false,
    );
  });

  it("방문 약속은 앞날에 잡혀 있을 때만 예정이고, 지났거나 취소되면 결과를 보인다", () => {
    const visit = {
      kind: "VISIT_APPOINTMENT",
      at: "2026-11-12T14:00:00+09:00",
      sourceId: 9,
      title: "국민대 앞 아파트",
      toStatus: "SCHEDULED",
    };
    expect(describeTimelineItem(visit, NOW)).toMatchObject({
      isUpcoming: true,
      text: "국민대 앞 아파트",
      href: "/coordinations/9",
    });
    const cancelled = describeTimelineItem({ ...visit, toStatus: "CANCELLED" }, NOW);
    expect(cancelled).toMatchObject({ isUpcoming: false, detail: "약속을 취소했습니다" });
    const past = describeTimelineItem(visit, Date.parse("2026-11-13T09:00:00+09:00"));
    expect(past).toMatchObject({ isUpcoming: false, detail: "방문 결과를 아직 적지 않았습니다" });
  });

  it("모르는 조건이나 결과는 맞는 조건에 넣지 않는다", () => {
    expect(
      splitReasons([
        { criterion: "REGION", result: "MATCH" },
        { criterion: "AREA", result: "CHECK" },
        { criterion: "DEPOSIT", result: "NEW" },
        { criterion: "PET", result: "MATCH" },
      ]),
    ).toEqual({ matched: ["지역"], toCheck: ["전용면적", "보증금", "그 밖의 조건"] });
  });
});
