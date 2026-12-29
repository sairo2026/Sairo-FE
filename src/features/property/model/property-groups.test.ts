import { describe, expect, it } from "vitest";
import { ALL_DONGS, UNKNOWN_DONG, buildingCountText, toDongParam, unitLabel } from "./building";
import { coverPhotoIdOf, planCoverPhoto } from "./cover-photo";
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

describe("대표 사진 순서", () => {
  const photo = (photoId: number, sortOrder: number) => ({ photoId, sortOrder });
  const apply = (photos: ReturnType<typeof photo>[], photoId: number) => {
    const changes = new Map(
      planCoverPhoto(photos, photoId).map((change) => [change.photoId, change.sortOrder]),
    );
    return photos.map((item) => photo(item.photoId, changes.get(item.photoId) ?? item.sortOrder));
  };

  it("지금 대표와 자리를 바꾸고 고른 사진을 먼저 옮긴다", () => {
    expect(planCoverPhoto([photo(1, 1), photo(2, 2), photo(3, 3)], 3)).toEqual([
      photo(3, 1),
      photo(1, 3),
    ]);
  });

  it("앞에 빈 번호가 있으면 한 번만 바꾼다", () => {
    expect(planCoverPhoto([photo(1, 4), photo(2, 5)], 2)).toEqual([photo(2, 3)]);
  });

  it("같은 순서가 여럿이어도 고른 사진이 대표가 되고 1보다 앞 번호를 만들지 않는다", () => {
    const cases = [
      [photo(1, 1), photo(2, 1), photo(3, 1)],
      [photo(1, 1), photo(2, 1), photo(3, 5)],
      [photo(1, 2), photo(2, 1), photo(3, 1)],
    ];
    for (const photos of cases) {
      for (const { photoId } of photos) {
        const next = apply(photos, photoId);
        expect(coverPhotoIdOf(next)).toBe(photoId);
        expect(next.every((item) => item.sortOrder >= 1)).toBe(true);
      }
    }
  });

  it("몇 번째에서 멈춰도 대표는 지금 대표이거나 고른 사진이다", () => {
    const cases = [
      [photo(1, 1), photo(2, 1), photo(3, 5)],
      [photo(1, 1), photo(2, 1), photo(3, 1), photo(4, 1)],
      [photo(4, 1), photo(2, 1), photo(3, 1), photo(1, 2)],
      [photo(1, 0), photo(2, 0), photo(3, 0)],
    ];
    for (const photos of cases) {
      const before = coverPhotoIdOf(photos);
      for (const { photoId } of photos) {
        let current = photos;
        for (const change of planCoverPhoto(photos, photoId)) {
          current = current.map((item) => (item.photoId === change.photoId ? change : item));
          expect([before, photoId]).toContain(coverPhotoIdOf(current));
        }
        expect(coverPhotoIdOf(current)).toBe(photoId);
      }
    }
    expect(planCoverPhoto([photo(1, 1), photo(2, 1), photo(3, 5)], 3)).toEqual([
      photo(3, 1),
      photo(2, 5),
      photo(1, 5),
    ]);
  });

  it("이미 대표이거나 없는 사진이면 바꾸지 않는다", () => {
    expect(planCoverPhoto([photo(1, 1), photo(2, 2)], 1)).toEqual([]);
    expect(planCoverPhoto([photo(1, 1)], 9)).toEqual([]);
  });
});
