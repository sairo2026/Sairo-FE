import { describe, expect, it } from "vitest";
import type { MappingSuggestionWire } from "../api/wire";
import { initialState } from "./mapping-model";
import { mappingWarning } from "./standard-mapping";
import workbook from "./workbook.json";

function suggestion(names: string[], values: string[] = []): MappingSuggestionWire {
  return {
    sourceColumns: names.map((name, i) => ({
      name,
      sampleValues: [],
      mappedTargetField: values[i] ?? null,
    })),
    availableTargetFields: [],
    suggestedMappings: [],
    capabilities: { extraInfo: true },
  };
}

describe("표준 양식 열 연결", () => {
  it("추천이 있어도 실제 연결되지 않으면 실행 준비로 보지 않는다", () => {
    const data = suggestion(["제목"]);
    data.suggestedMappings.push({
      sourceColumn: "제목",
      targetField: "customerName",
      confidence: 0.9,
    });
    expect(mappingWarning(data, initialState(data), "CUSTOMER")).toContain("반영되지");
  });
  it("전체 보존, 빈 헤더, 중복 제목과 잘못 선택한 시트를 막는다", () => {
    for (const names of [[], [""], ["동", "동"], ["안내문"]]) {
      const data = suggestion(names);
      expect(mappingWarning(data, initialState(data), "PROPERTY")).toBeTruthy();
    }
    const other = suggestion(workbook.고객, ["propertyName"]);
    expect(mappingWarning(other, initialState(other), "PROPERTY")).toContain("고객 양식");
  });
  it("표준 번호나 연락처가 빠지면 해당 열을 알리고 사용자가 고치면 해제한다", () => {
    const data = suggestion(workbook.고객, [
      "customerSourceId",
      "customerName",
      "customerIsCorporation",
      "customerPhone",
      "customerSecondaryPhone",
      "customerEmail",
      "customerMemo",
    ]);
    const state = initialState(data);
    expect(mappingWarning(data, state, "CUSTOMER")).toBeNull();
    state.selection.보조연락처 = "EXTRA_INFO";
    expect(mappingWarning(data, state, "CUSTOMER")).toContain("보조연락처");
    state.selection.보조연락처 = "customerSecondaryPhone";
    expect(mappingWarning(data, state, "CUSTOMER")).toBeNull();
  });
  it("임의 양식은 이름만 있어도 연결할 수 있다", () => {
    const data = suggestion(["매물명"], ["propertyName"]);
    expect(mappingWarning(data, initialState(data), "PROPERTY")).toBeNull();
  });
});
