import { describe, expect, it } from "vitest";
import type { MappingSuggestionWire } from "../api/wire";
import { IMPORT_COPY } from "./messages";
import {
  EXCLUDE,
  EXTRA_INFO,
  UNMAPPED,
  allowsMultiple,
  buildMappingBody,
  initialState,
  isSensitiveColumn,
  rowHint,
  rowStatus,
  supportsExtraInfo,
  validateMapping,
} from "./mapping-model";

const FIELDS = [
  { field: "propertySourceId", label: "원본 매물 ID", type: "string", required: false },
  { field: "propertyName", label: "매물명", type: "string", required: true },
  { field: "propertyMemo", label: "매물 메모", type: "string", required: false },
];

function suggestion(withExtra: boolean): MappingSuggestionWire {
  return {
    sourceColumns: [
      { name: "번호", sampleValues: ["P-1"], mappedTargetField: "propertySourceId" },
      { name: "건물명", sampleValues: ["해든빌"], mappedTargetField: "propertyName" },
      { name: "비고", sampleValues: ["집주인과 협의 필요"], mappedTargetField: null },
      { name: "급매", sampleValues: ["예"], mappedTargetField: null },
    ],
    suggestedMappings: [
      { sourceColumn: "번호", targetField: "propertySourceId", confidence: 0.6 },
      { sourceColumn: "건물명", targetField: "propertyName", confidence: 0.95 },
    ],
    availableTargetFields: FIELDS,
    ...(withExtra
      ? { capabilities: { extraInfo: true, multiColumnTargets: ["propertyMemo"] } }
      : {}),
  };
}

describe("매핑 모델", () => {
  it("보존을 지원하는 서버에서만 연결 안 된 열을 기본으로 추가 정보에 둔다", () => {
    const supported = initialState(suggestion(true));
    expect(supportsExtraInfo(suggestion(true))).toBe(true);
    expect(supported.selection["비고"]).toBe(EXTRA_INFO);
    expect(supported.selection["급매"]).toBe(EXTRA_INFO);
    expect(supported.selection["건물명"]).toBe("propertyName");
    const legacy = initialState(suggestion(false));
    expect(supportsExtraInfo(suggestion(false))).toBe(false);
    expect(legacy.selection["비고"]).toBe(UNMAPPED);
    expect(legacy.selection["급매"]).toBe(UNMAPPED);
  });

  it("추천 점수는 현재 선택이 추천과 같을 때만 쓰고 바꾸면 사라진다", () => {
    const data = suggestion(true);
    // 번호는 점수 0.6(낮음) → 직접 확인, 건물명 0.95여도 서버가 확인 필요를 알리지 않으면 자동 추천.
    expect(rowStatus(data, "번호", "propertySourceId")).toBe("CONFIRM");
    expect(rowStatus(data, "건물명", "propertyName")).toBe("AUTO");
    // 사용자가 다른 항목으로 바꾸면 이전 추천 점수와 무관하게 연결 완료다.
    expect(rowStatus(data, "건물명", "propertyMemo")).toBe("MEMO");
    expect(rowStatus(data, "번호", "propertyName")).toBe("LINKED");
    expect(rowStatus(data, "급매", EXTRA_INFO)).toBe("EXTRA");
    expect(rowStatus(data, "급매", EXCLUDE)).toBe("EXCLUDED");
    expect(rowStatus(data, "급매", UNMAPPED)).toBe("REVIEW");
  });

  it("서버가 확인 필요라고 알리면 점수가 높아도 직접 확인을 요청한다", () => {
    const data = suggestion(true);
    data.suggestedMappings = data.suggestedMappings.map((item) =>
      item.sourceColumn === "건물명" ? { ...item, needsConfirmation: true } : item,
    );
    expect(rowStatus(data, "건물명", "propertyName")).toBe("CONFIRM");
  });

  it("단순 행 번호일 수 있는 열과 건물명 연결에는 확인 안내를 준다", () => {
    expect(rowHint("번호", "propertySourceId")).toMatch(/단순 행 번호/);
    expect(rowHint("건물명", "propertyName")).toMatch(/주소·동·호수/);
    expect(rowHint("급매", EXTRA_INFO)).toBeNull();
  });

  it("여러 열은 메모·추가 정보에만 허용하고 구버전 서버에서는 기존 중복 방지를 유지한다", () => {
    const data = suggestion(true);
    expect(allowsMultiple(data, "propertyMemo")).toBe(true);
    expect(allowsMultiple(data, "propertyName")).toBe(false);
    expect(allowsMultiple(suggestion(false), "propertyMemo")).toBe(false);
    const state = initialState(data);
    state.selection["비고"] = "propertyMemo";
    state.selection["급매"] = "propertyMemo";
    expect(validateMapping(data, state, "양셀", IMPORT_COPY)).toEqual({});
    const legacy = suggestion(false);
    const legacyState = initialState(legacy);
    legacyState.selection["비고"] = "propertyMemo";
    legacyState.selection["급매"] = "propertyMemo";
    expect(validateMapping(legacy, legacyState, "양셀", IMPORT_COPY).mapping).toMatch(
      /여러 열에 연결/,
    );
  });

  it("제외하는 열은 mappings에 EXCLUDED:사유코드로 담긴다", () => {
    const data = suggestion(true);
    const state = initialState(data);
    state.selection["급매"] = EXCLUDE;
    state.excludeReasons["급매"] = "DUPLICATE";
    expect(validateMapping(data, state, "양셀", IMPORT_COPY)).toEqual({});
    expect(buildMappingBody(state, " 양셀 ")).toEqual({
      sourceSystem: "양셀",
      mappings: [
        { sourceColumn: "번호", targetField: "propertySourceId" },
        { sourceColumn: "건물명", targetField: "propertyName" },
        { sourceColumn: "비고", targetField: EXTRA_INFO },
        { sourceColumn: "급매", targetField: "EXCLUDED:DUPLICATE" },
      ],
    });
  });

  it("서버가 SENSITIVE로 준 열은 기본으로 제외하고 보존으로 보내려 하면 막는다", () => {
    const data = suggestion(true);
    data.sourceColumns.push({
      name: "여권번호",
      sampleValues: ["-"],
      mappedTargetField: null,
      disposition: "EXCLUDED" as const,
      excludedReason: "SENSITIVE",
    });
    const state = initialState(data);
    expect(state.selection["여권번호"]).toBe(EXCLUDE);
    expect(state.excludeReasons["여권번호"]).toBe("SENSITIVE");
    state.selection["여권번호"] = EXTRA_INFO;
    expect(validateMapping(data, state, "양셀", IMPORT_COPY).excluded).toMatch(/여권번호/);
    expect(rowHint("여권번호", EXTRA_INFO, isSensitiveColumn(data, "여권번호"))).toMatch(
      /어떤 항목에도/,
    );
  });

  it("보존 기능은 capabilities.extraInfo === true일 때만 켜고 대상 목록의 EXTRA_INFO로는 켜지 않는다", () => {
    const listed = suggestion(false);
    listed.availableTargetFields = [
      ...FIELDS,
      { field: EXTRA_INFO, label: "추가 정보", type: "string", required: false },
    ];
    expect(supportsExtraInfo(listed)).toBe(false);
    expect(supportsExtraInfo({ ...suggestion(true), capabilities: { extraInfo: false } })).toBe(
      false,
    );
    expect(supportsExtraInfo(suggestion(true))).toBe(true);
  });

  it("서버가 SENSITIVE로 준 열은 메모·설명을 포함한 어떤 항목에도 연결할 수 없다", () => {
    const data = suggestion(true);
    data.sourceColumns.push({
      name: "카드번호",
      sampleValues: ["-"],
      mappedTargetField: null,
      disposition: "EXCLUDED" as const,
      excludedReason: "SENSITIVE",
    });
    const state = initialState(data);
    for (const target of [EXTRA_INFO, "propertyMemo", "customerMemo", "propertyDescription"]) {
      state.selection["카드번호"] = target;
      expect(validateMapping(data, state, "양셀", IMPORT_COPY).excluded).toMatch(/카드번호/);
    }
    state.selection["카드번호"] = EXCLUDE;
    expect(validateMapping(data, state, "양셀", IMPORT_COPY)).toEqual({});
  });

  it("서버 정보가 없으면 제목이 민감해 보여도 잠그거나 제외로 바꾸지 않는다(매물등록번호 포함)", () => {
    for (const name of ["매물등록번호", "여권번호", "주민등록번호", "카드번호"]) {
      for (const withExtra of [true, false]) {
        const data = suggestion(withExtra);
        data.sourceColumns.push({ name, sampleValues: ["-"], mappedTargetField: null });
        expect(isSensitiveColumn(data, name), name).toBe(false);
        const state = initialState(data);
        expect(state.selection[name]).toBe(withExtra ? EXTRA_INFO : "");
        state.selection[name] = "propertyDescription";
        expect(validateMapping(data, state, "양셀", IMPORT_COPY).excluded).toBeUndefined();
      }
    }
  });

  it("서버가 추천한 연결이 있어도 SENSITIVE 열은 기본 제외이고, 보존을 모르는 서버에서는 연결 안 함이다", () => {
    const on = suggestion(true);
    on.sourceColumns.push({
      name: "계좌번호",
      sampleValues: ["-"],
      mappedTargetField: "propertyMemo",
      disposition: "EXCLUDED" as const,
      excludedReason: "SENSITIVE",
    });
    expect(initialState(on).selection["계좌번호"]).toBe(EXCLUDE);
    const off = suggestion(false);
    off.sourceColumns.push({
      name: "계좌번호",
      sampleValues: ["-"],
      mappedTargetField: "propertyMemo",
      disposition: "EXCLUDED" as const,
      excludedReason: "SENSITIVE",
    });
    expect(initialState(off).selection["계좌번호"]).toBe("");
  });

  it("서버가 EXCLUDED/SENSITIVE로 준 열은 제목이 평범해도 제외만 가능하다", () => {
    const data = suggestion(true);
    data.sourceColumns.push({
      name: "증빙 서류",
      sampleValues: ["-"],
      mappedTargetField: null,
      disposition: "EXCLUDED" as const,
      excludedReason: "SENSITIVE",
    });
    expect(isSensitiveColumn(data, "증빙 서류")).toBe(true);
    const state = initialState(data);
    expect(state.selection["증빙 서류"]).toBe(EXCLUDE);
    expect(state.excludeReasons["증빙 서류"]).toBe("SENSITIVE");
    for (const target of [EXTRA_INFO, "propertyMemo", "customerMemo", "propertyDescription"]) {
      state.selection["증빙 서류"] = target;
      expect(validateMapping(data, state, "양셀", IMPORT_COPY).excluded).toMatch(/증빙 서류/);
    }
    expect(rowHint("증빙 서류", "propertyMemo", true)).toMatch(/어떤 항목에도/);
  });

  it("구버전 서버에는 보존·제외 항목을 보내지 않는다", () => {
    const state = initialState(suggestion(false));
    const body = buildMappingBody(state, "양셀");
    expect(JSON.stringify(body)).not.toMatch(/EXTRA_INFO|EXCLUDED/);
    expect(body.mappings.map((item) => item.sourceColumn)).toEqual(["번호", "건물명"]);
  });
});
