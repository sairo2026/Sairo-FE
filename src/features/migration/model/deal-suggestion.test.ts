import { describe, expect, it } from "vitest";
import type { MappingSuggestionWire } from "../api/wire";
import { certainAmount, dealSuggestion, needsDealType } from "./deal-suggestion";
import { EXCLUDE, EXTRA_INFO, initialState } from "./mapping-model";

const FIELDS = {
  propertyDealType: "거래유형",
  propertySalePrice: "매매가",
  propertyDepositAmount: "보증금",
  propertyMonthlyRentAmount: "월세",
  propertyManagerName: "담당자",
};

function suggestion(
  columns: Array<[name: string, field: keyof typeof FIELDS, samples: string[]]>,
  available: string[] = Object.keys(FIELDS),
): MappingSuggestionWire {
  return {
    sourceColumns: columns.map(([name, field, sampleValues]) => ({
      name,
      sampleValues,
      mappedTargetField: field,
    })),
    suggestedMappings: columns.map(([sourceColumn, targetField]) => ({
      sourceColumn,
      targetField,
      confidence: 0.6,
      reason: "WEAK_ALIAS",
      needsConfirmation: true,
    })),
    availableTargetFields: Object.entries(FIELDS)
      .filter(([field]) => available.includes(field))
      .map(([field, label]) => ({ field, label, type: "string", required: false })),
    capabilities: { extraInfo: true },
  };
}

const run = (data: MappingSuggestionWire) => dealSuggestion(data, initialState(data));

describe("거래 조건과 담당자 연결", () => {
  it("회수본 V2의 거래 코드와 원 단위 금액을 함께 제안하고 미확정 상태를 보존한다", () => {
    const data = suggestion([
      ["거래유형", "propertyDealType", ["SALE", "Jeonse", "monthly"]],
      ["매매가", "propertySalePrice", ["10000"]],
      ["보증금", "propertyDepositAmount", ["0"]],
      ["월세", "propertyMonthlyRentAmount", ["1000"]],
    ]);
    const result = run(data);
    expect(result.held).toEqual([]);
    expect(result.deal).toHaveLength(4);
    expect(result.deal[0]?.samples).toEqual([
      { before: "SALE", after: "매매" },
      { before: "Jeonse", after: "전세" },
      { before: "monthly", after: "월세" },
    ]);
    expect(initialState(data).selection.거래유형).toBe(EXTRA_INFO);
  });
  it.each(["JEONSE", "MONTHLY", "OTHER", "constructor"])(
    "회수본 V2 %s에 필요한 금액이 없거나 유형이 불확실하면 보류한다",
    (code) => {
      expect(
        run(
          suggestion([
            ["거래유형", "propertyDealType", [code]],
            ["매매가", "propertySalePrice", ["1000"]],
          ]),
        ).deal,
      ).toEqual([]);
    },
  );
  it("추천이 와도 확정한 연결이 아니면 연결하지 않고 메모에 남긴다", () => {
    const data = suggestion([["거래유형", "propertyDealType", ["매매"]]]);
    expect(initialState(data).selection).toEqual({ 거래유형: EXTRA_INFO });
    expect(initialState(data, true).selection).toEqual({ 거래유형: "propertyDealType" });
  });

  it("샘플 값이 확실한 열을 바뀔 값과 함께 제안한다", () => {
    const result = run(
      suggestion([
        ["거래유형", "propertyDealType", ["반전세", "전세"]],
        ["보증금(만원)", "propertyDepositAmount", ["1,000", "30000"]],
        ["월세", "propertyMonthlyRentAmount", ["70만원", ""]],
        ["담당", "propertyManagerName", ["김대표"]],
      ]),
    );
    expect(result.held).toEqual([]);
    expect(result.deal.map(({ field, samples }) => [field, samples])).toEqual([
      [
        "propertyDealType",
        [
          { before: "반전세", after: "월세" },
          { before: "전세", after: "전세" },
        ],
      ],
      [
        "propertyDepositAmount",
        [
          { before: "1,000", after: "10,000,000원" },
          { before: "30000", after: "300,000,000원" },
        ],
      ],
      ["propertyMonthlyRentAmount", [{ before: "70만원", after: "700,000원" }]],
    ]);
    expect(result.manager?.column).toBe("담당");
  });

  it.each([
    ["둘 이상 적힌 거래유형", [["거래유형", "propertyDealType", ["매매/전세"]]]],
    ["필요한 금액 열이 없는 거래유형", [["거래유형", "propertyDealType", ["매매"]]]],
    ["거래유형 없는 금액", [["매매가", "propertySalePrice", ["500000000"]]]],
    ["비어 있는 열", [["거래유형", "propertyDealType", ["", "-"]]]],
    ["이름이 둘인 담당자", [["담당자", "propertyManagerName", ["김대표, 이직원"]]]],
    [
      "단위를 확신할 수 없는 금액",
      [
        ["거래유형", "propertyDealType", ["매매"]],
        ["매매가(억)", "propertySalePrice", ["5"]],
      ],
    ],
  ] as Array<[string, Parameters<typeof suggestion>[0]]>)(
    "%s은 제안하지 않고 이유를 남긴다",
    (_, columns) => {
      const result = run(suggestion(columns));
      expect(result.deal).toEqual([]);
      expect(result.manager).toBeNull();
      expect(result.held).toHaveLength(columns.length);
    },
  );

  it("서버가 항목을 주지 않거나 사용자가 이미 고른 열은 묻지 않는다", () => {
    const columns: Parameters<typeof suggestion>[0] = [
      ["담당자", "propertyManagerName", ["김대표"]],
    ];
    const empty = { deal: [], manager: null, held: [] };
    expect(run(suggestion(columns, []))).toEqual(empty);
    const data = suggestion(columns);
    const chosen = { selection: { 담당자: EXCLUDE }, excludeReasons: {} };
    expect(dealSuggestion(data, chosen)).toEqual(empty);
  });

  it("두 가지로 읽히는 금액은 바꾸지 않는다", () => {
    expect(certainAmount("1.5만원", "관리비")).toBe(15_000);
    expect(certainAmount("50000", "매매가")).toBe(50_000);
    for (const value of ["5천", "1억 500", "1억 2천원", "협의", "1,00"]) {
      expect(certainAmount(value, "매매가")).toBeNull();
    }
    for (const header of ["매매가(백만원)", "매매가(천원)", "매매가(만)"]) {
      expect(certainAmount("500", header)).toBeNull();
      expect(certainAmount("500만원", header)).toBe(5_000_000);
    }
  });

  it("금액만 연결했는지 알려 준다", () => {
    const state = (selection: Record<string, string>) => ({ selection, excludeReasons: {} });
    expect(needsDealType(state({ 가격: "propertySalePrice" }))).toBe(true);
    expect(needsDealType(state({ 가격: "propertySalePrice", 유형: "propertyDealType" }))).toBe(
      false,
    );
    expect(needsDealType(state({}))).toBe(false);
  });
});
