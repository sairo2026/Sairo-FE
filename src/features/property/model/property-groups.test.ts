import { describe, expect, it } from "vitest";
import { ALL_DONGS, UNKNOWN_DONG, buildingCountText, toDongParam, unitLabel } from "./building";
import { coverPhotoIdOf } from "./cover-photo";
import { hasAreaFields, summarizeAreas } from "./format";

describe("목록 면적", () => {
  it("입력한 면적만 보여 주고 전용면적이 비면 미입력이라고 알린다", () => {
    expect(summarizeAreas({ exclusiveAreaSqm: 84.95, supplyAreaSqm: 112.4 })).toEqual([
      "전용 84.95㎡",
      "공급 112.40㎡",
    ]);
    expect(summarizeAreas({ exclusiveAreaSqm: null, landAreaSqm: 330 })).toEqual([
      "전용 미입력",
      "대지 330.00㎡",
    ]);
  });

  it("모두 비어 있으면 0이나 빈칸 대신 미입력 하나만 둔다", () => {
    expect(summarizeAreas({ exclusiveAreaSqm: null, grossFloorAreaSqm: null })).toEqual(["미입력"]);
  });
});

describe("면적 항목이 있는 서버인지", () => {
  it("다섯 항목 가운데 하나라도 있으면 전용면적이 없어도 면적을 보여 준다", () => {
    expect(hasAreaFields({})).toBe(false);
    expect(hasAreaFields({ exclusiveAreaSqm: undefined })).toBe(false);
    expect(hasAreaFields({ landAreaSqm: null })).toBe(true);
    expect(hasAreaFields({ supplyAreaSqm: 112.4 })).toBe(true);
    // 전용면적을 보내지 않은 것과 비어 있는 것은 다르다.
    expect(summarizeAreas({ supplyAreaSqm: 112.4 })).toEqual(["공급 112.40㎡"]);
  });
});

describe("호실 이름과 동", () => {
  it("동과 호를 모두 읽었을 때만 조합하고 아니면 적어 둔 상세주소를 그대로 쓴다", () => {
    const name = "합성빌라";
    expect(unitLabel({ name, dong: "101", ho: "1203", addressDetail: "101동 12층 1203호" })).toBe(
      "101동 1203호",
    );
    expect(unitLabel({ name, dong: null, ho: "201", addressDetail: "2층 201호" })).toBe(
      "2층 201호",
    );
    expect(unitLabel({ name, dong: null, ho: null, addressDetail: " " })).toBe(name);
  });

  it("전체와 동을 알 수 없는 매물을 서버가 받는 값으로 바꾼다", () => {
    expect([ALL_DONGS, UNKNOWN_DONG, "101"].map(toDongParam)).toEqual([null, "", "101"]);
  });

  it("다 세지 못한 건수에는 이상을 붙인다", () => {
    expect(buildingCountText({ propertyCount: 1000, countCapped: true })).toBe("1,000건 이상");
    expect(buildingCountText({ propertyCount: 12, countCapped: false })).toBe("12건");
  });
});

describe("대표 사진", () => {
  it("순서가 가장 앞인 사진이고, 순서가 같으면 먼저 올린 사진이다", () => {
    expect(coverPhotoIdOf([])).toBeUndefined();
    expect(
      coverPhotoIdOf([
        { photoId: 3, sortOrder: 1 },
        { photoId: 2, sortOrder: 1 },
        { photoId: 1, sortOrder: 2 },
      ]),
    ).toBe(2);
  });
});
