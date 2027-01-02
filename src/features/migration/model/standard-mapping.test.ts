import { describe, expect, it } from "vitest";
import type { MappingSuggestionWire } from "../api/wire";
import { initialState } from "./mapping-model";
import { mappingWarning, completeStandardMapping } from "./standard-mapping";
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
  it("휴대폰 열이 연락처를 먼저 차지하면 그 열을 옮기라고 알리고, 옮기면 해제한다", () => {
    const data = suggestion(
      ["고객명", "휴대폰", "연락처"],
      ["customerName", "customerPhone", "EXTRA_INFO"],
    );
    const state = initialState(data);
    expect(mappingWarning(data, state, "CUSTOMER")).toContain(
      "휴대폰 열이 이미 연락처 항목에 연결되어 있습니다.",
    );
    state.selection.휴대폰 = "customerSecondaryPhone";
    state.selection.연락처 = "customerPhone";
    expect(mappingWarning(data, state, "CUSTOMER")).toBeNull();
  });
  it("매물명과 주소가 있는 혼합 양식을 고객 시트로 단정하지 않는다", () => {
    for (const customer of [workbook.고객, workbook.고객.filter((name) => name !== "법인여부")]) {
      const data = suggestion(
        ["매물명", "매물번호", "기본주소", ...customer],
        ["propertyName", "propertySourceId", "propertyAddress"],
      );
      expect(mappingWarning(data, initialState(data), "PROPERTY")).toBeNull();
    }
  });
  it("임의 양식은 이름만 있어도 연결할 수 있다", () => {
    const data = suggestion(["매물명"], ["propertyName"]);
    expect(mappingWarning(data, initialState(data), "PROPERTY")).toBeNull();
  });
});

describe("표준 연결 보완", () => {
  it("간편 양식도 순서에 관계없이 표준 열만 연결하고 다른 종류를 막는다", () => {
    const names = ["고객번호", "고객명", "연락처", "보조연락처", "이메일", "고객메모"];
    const fields = [
      "customerSourceId",
      "customerName",
      "customerPhone",
      "customerSecondaryPhone",
      "customerEmail",
      "customerMemo",
    ];
    const data = suggestion([...names].reverse());
    data.availableTargetFields = fields.map((field) => ({
      field,
      label: field,
      type: "string",
      required: field === "customerName",
    }));
    const completed = completeStandardMapping(data, initialState(data), "CUSTOMER");
    expect(completed?.selection).toEqual(Object.fromEntries(names.map((n, i) => [n, fields[i]])));
    const wrong = suggestion(names, ["propertyName"]);
    expect(mappingWarning(wrong, initialState(wrong), "PROPERTY")).toContain("고객 양식");
    const mixed = suggestion(names, [...fields.slice(0, 4), "EXTRA_INFO", "customerMemo"]);
    expect(mappingWarning(mixed, initialState(mixed), "CUSTOMER")).toContain("이메일");
    const extra = suggestion([...names, "추가"]);
    extra.availableTargetFields = data.availableTargetFields;
    expect(completeStandardMapping(extra, initialState(extra), "CUSTOMER")).toBeNull();
  });
  function property() {
    const data = suggestion([...workbook.매물].reverse());
    data.availableTargetFields = [
      "propertySourceId",
      "propertyName",
      "propertyAddress",
      "propertyAddressDetail",
      "exclusiveAreaSqm",
      "commonAreaSqm",
      "supplyAreaSqm",
      "landAreaSqm",
      "grossFloorAreaSqm",
      "moveInDate",
      "moveInNegotiable",
      "maintenanceFeeAmount",
      "maintenanceFeeItems",
      "occupancyStatus",
      "propertyDescription",
      "propertyMemo",
    ].map((field) => ({ field, label: field, type: "string", required: field === "propertyName" }));
    return data;
  }
  it("추천이 없고 열 순서가 바뀐 표준 양식에서 16개를 이름으로 연결한다", () => {
    const data = property();
    const original = initialState(data);
    const result = completeStandardMapping(data, original, "PROPERTY");
    expect(original.selection.매물번호).toBe("EXTRA_INFO");
    expect(result?.selection.매물번호).toBe("propertySourceId");
    expect(result?.selection.점유상태).toBe("occupancyStatus");
    expect(result && mappingWarning(data, result, "PROPERTY")).toBeNull();
    expect(result && completeStandardMapping(data, result, "PROPERTY")).toBeNull();
  });
  it("표준 양식의 민감한 선택 열은 제외한 채 진행하지만 필수 이름을 빼지는 못한다", () => {
    const data = property();
    const mapped = completeStandardMapping(data, initialState(data), "PROPERTY");
    if (!mapped) throw new Error("표준 연결 누락");
    for (const column of data.sourceColumns)
      column.mappedTargetField = mapped.selection[column.name] ?? null;
    for (const name of ["매물번호", "매물메모", "매물명"]) {
      const source = data.sourceColumns.find((column) => column.name === name);
      if (!source) throw new Error("표준 열 누락");
      source.disposition = "EXCLUDED";
      source.excludedReason = "SENSITIVE";
      source.mappedTargetField = null;
      const state = initialState(data, true);
      const warning = mappingWarning(data, state, "PROPERTY");
      if (name === "매물명") expect(warning).toContain(name);
      else expect(warning).toBeNull();
      expect(state.excludeReasons[name]).toBe("SENSITIVE");
    }
  });
  it("수정한 열, 제외 열, 다른 종류, 제목 누락, 구형 서버의 항목 누락을 덮어쓰지 않는다", () => {
    const data = property();
    const state = initialState(data);
    state.selection.매물명 = "propertyMemo";
    expect(completeStandardMapping(data, state, "PROPERTY")).toBeNull();
    expect(completeStandardMapping(data, initialState(data), "CUSTOMER")).toBeNull();
    if (!data.sourceColumns[0]) throw new Error("표준 매물 열이 없습니다.");
    data.sourceColumns[0].disposition = "EXCLUDED";
    data.sourceColumns[0].excludedReason = "SENSITIVE";
    expect(completeStandardMapping(data, initialState(data), "PROPERTY")).toBeNull();
    const other = property();
    if (!other.sourceColumns[0]) throw new Error("제목을 변경할 열이 없습니다.");
    other.sourceColumns[0].name = "다른 열";
    expect(completeStandardMapping(other, initialState(other), "PROPERTY")).toBeNull();
    const legacy = property();
    legacy.availableTargetFields.pop();
    expect(completeStandardMapping(legacy, initialState(legacy), "PROPERTY")).toBeNull();
  });
});

it("표준 고객 양식에 다른 열을 더해도 연결이 빠진 번호와 연락처를 알린다", () => {
  const data = suggestion([...workbook.고객, "분류"], ["EXTRA_INFO", "customerName"]);
  const state = initialState(data);
  const warning = mappingWarning(data, state, "CUSTOMER");
  expect(warning).toContain("고객번호");
  expect(warning).toContain("보조연락처");
  expect(completeStandardMapping(data, state, "CUSTOMER")).toBeNull();
});

it.each([
  ["회수V2매물번호", "PROPERTY", "propertySourceId"],
  ["회수V2계약번호", "CONTRACT", "contractSourceId"],
])("회수본의 %s를 다른 종류나 보존 항목으로 돌리지 않는다", (name, target, field) => {
  const data = suggestion([name, "제목"]);
  const state = initialState(data, true);
  expect(mappingWarning(data, state, target)).toContain("원본 번호");
  state.selection[name] = field;
  expect(mappingWarning(data, state, "CUSTOMER")).toContain("원본 번호");
  expect(mappingWarning(data, state, target)).toContain("전체 열 구성");
});

it.each(["", "회수V2"])(
  "%s 매물 22열은 빈 가격 열도 모두 있어야 하며 직접 고른 매핑은 유지한다",
  (prefix) => {
    const names = [
      prefix + "매물번호",
      ...workbook.매물.slice(1),
      "매물건물명",
      "거래유형",
      "매매가(원)",
      "보증금(원)",
      "월세(원)",
      "담당자",
    ];
    const fields = [
      "propertySourceId",
      "propertyName",
      "propertyAddress",
      "propertyAddressDetail",
      "exclusiveAreaSqm",
      "commonAreaSqm",
      "supplyAreaSqm",
      "landAreaSqm",
      "grossFloorAreaSqm",
      "moveInDate",
      "moveInNegotiable",
      "maintenanceFeeAmount",
      "maintenanceFeeItems",
      "occupancyStatus",
      "propertyDescription",
      "propertyMemo",
      "propertyBuildingName",
      "propertyDealType",
      "propertySalePrice",
      "propertyDepositAmount",
      "propertyMonthlyRentAmount",
      "propertyManagerName",
    ];
    const data = suggestion(names, fields);
    data.availableTargetFields = fields.map((field) => ({
      field,
      label: field,
      type: "string",
      required: false,
    }));
    const state = initialState(data, true);
    state.selection["보증금(원)"] = "EXTRA_INFO";
    expect(mappingWarning(data, state, "PROPERTY")).toContain("보증금(원)");
    const filled = completeStandardMapping(data, state, "PROPERTY");
    expect(filled?.selection["보증금(원)"]).toBe("propertyDepositAmount");
    const retained = completeStandardMapping(
      data,
      { ...state, selection: { ...state.selection, "월세(원)": "EXTRA_INFO" } },
      "PROPERTY",
      new Set(["보증금(원)"]),
    );
    expect(retained?.selection["보증금(원)"]).toBe("EXTRA_INFO");
    expect(retained?.selection["월세(원)"]).toBe("propertyMonthlyRentAmount");
    expect(retained && mappingWarning(data, retained, "PROPERTY")).toContain("보증금(원)");
    expect(filled && mappingWarning(data, filled, "PROPERTY")).toBeNull();
    state.selection["보증금(원)"] = "propertySalePrice";
    expect(completeStandardMapping(data, state, "PROPERTY")).toBeNull();
    state.selection["보증금(원)"] = "EXTRA_INFO";
    const col = data.sourceColumns.find((c) => c.name === "보증금(원)");
    if (!col) throw new Error("합성 열 누락");
    col.sampleValues = ["123"];
    expect(completeStandardMapping(data, state, "PROPERTY")).toBeNull();
  },
);
it.each(["", "회수V2"])("%s 계약 19열은 매도인과 매수인 연결을 서로 바꾸지 않는다", (prefix) => {
  const names = (
    prefix +
    "계약번호,매물번호,거래유형,체결일,매매가(원),보증금(원),월세(원),잔금일,임대시작일,임대만기일,종료여부,실제종료일,매도인임대인,임대인연락처,임대인고객번호,매수인임차인,임차인연락처,임차인고객번호,계약메모"
  ).split(",");
  const data = suggestion(names);
  const state = initialState(data, true);
  state.selection[prefix + "계약번호"] = "contractSourceId";
  expect(mappingWarning(data, state, "CONTRACT")).toContain("임대인고객번호");
  state.selection["임대인고객번호"] = "contractBuyerSourceId";
  expect(completeStandardMapping(data, state, "CONTRACT")).toBeNull();
});
