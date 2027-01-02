import { describe, expect, it } from "vitest";
import {
  applyLayoutChange,
  DEFAULT_ITEM_LAYOUT,
  diffLayout,
  parseItemLayout,
  visibleItems,
} from "./item-layout";

const ITEMS = ["name", "type", "phone", "roles"].map((key) => ({ key }));

function keys(layout: Parameters<typeof visibleItems>[1], items = ITEMS) {
  return visibleItems(items, layout, ["name"]).map((item) => item.key);
}

describe("보이기와 순서", () => {
  it("저장한 값이 없으면 원래 배치 그대로다", () => {
    expect(keys(DEFAULT_ITEM_LAYOUT)).toEqual(["name", "type", "phone", "roles"]);
  });

  it("고정 항목은 숨기거나 옮기려 해도 제자리에 보인다", () => {
    expect(keys({ hidden: ["name", "type"], order: ["roles", "phone", "name", "type"] })).toEqual([
      "name",
      "roles",
      "phone",
    ]);
  });

  it("고정 항목이 맨 앞이 아니면 저장한 값이 없을 때도 원래 자리를 지킨다", () => {
    const items = ["photo", "name", "type", "phone"].map((key) => ({ key }));
    expect(keys(DEFAULT_ITEM_LAYOUT, items)).toEqual(["photo", "name", "type", "phone"]);
    expect(keys({ hidden: [], order: ["phone", "photo", "type"] }, items)).toEqual([
      "phone",
      "name",
      "photo",
      "type",
    ]);
  });

  it("저장한 뒤 생긴 항목은 원래 앞 항목 뒤에 넣고 없어진 항목은 건너뛴다", () => {
    expect(keys({ hidden: [], order: ["roles", "gone", "type"] })).toEqual([
      "name",
      "roles",
      "type",
      "phone",
    ]);
  });

  it("모양이 틀린 값은 그 부분만 기본값으로 읽는다", () => {
    expect(parseItemLayout(null)).toEqual(DEFAULT_ITEM_LAYOUT);
    expect(parseItemLayout({ hidden: "type", order: ["phone", 3, "phone"] })).toEqual({
      hidden: [],
      order: ["phone"],
    });
  });

  it("다른 기기의 최신 값 위에 이번에 바꾼 것만 얹는다", () => {
    const before = [
      { key: "type", isVisible: true },
      { key: "phone", isVisible: true },
    ];
    const { change, isChanged } = diffLayout(before, [
      { key: "type", isVisible: false },
      { key: "phone", isVisible: true },
    ]);
    expect(isChanged).toBe(true);
    expect(applyLayoutChange({ hidden: ["roles"], order: ["roles", "phone"] }, change)).toEqual({
      hidden: ["roles", "type"],
      order: ["roles", "phone"],
    });
    expect(diffLayout(before, before).isChanged).toBe(false);
  });
});
