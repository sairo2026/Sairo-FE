import { recoveryLayout } from "./recovery-layout";
import { initialState, isDealTarget, isSensitiveColumn } from "./mapping-model";
import type { MappingSuggestionWire } from "../api/wire";
import { EXCLUDE, EXTRA_INFO, UNMAPPED, type MappingState } from "./mapping-model";
import workbook from "./workbook.json";

const columns = {
  고객: [
    "customerSourceId",
    "customerName",
    "customerIsCorporation",
    "customerPhone",
    "customerSecondaryPhone",
    "customerEmail",
    "customerMemo",
  ],
  매물: [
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
  ],
} as const;

export const simpleCustomerHeaders = workbook.고객.filter((name) => name !== "법인여부");

function expectedHeaders(title: "고객" | "매물", names: string[]) {
  return title === "고객" && !names.includes("법인여부") ? simpleCustomerHeaders : workbook[title];
}

function targetFor(title: "고객" | "매물", header: string) {
  return columns[title][workbook[title].indexOf(header)];
}

export function mappedRecoveryColumns(data: MappingSuggestionWire, type: string) {
  return recoveryLayout(
    data.sourceColumns.map((c) => c.name),
    type,
    columns.매물,
  );
}

export function mappingWarning(data: MappingSuggestionWire, state: MappingState, type: string) {
  for (const [name, target, field] of [
    ["회수V2매물번호", "PROPERTY", "propertySourceId"],
    ["회수V2계약번호", "CONTRACT", "contractSourceId"],
  ] as const) {
    if (
      data.sourceColumns.some((column) => column.name === name) &&
      (type !== target || state.selection[name] !== field)
    ) {
      return (
        name +
        " 열은 해당 자료의 원본 번호에 연결하세요. 회수본의 원본 번호를 제외하거나 다른 항목에 연결할 수 없습니다."
      );
    }
  }
  const recovery = mappedRecoveryColumns(data, type);
  if (recovery) {
    const missing = recovery
      .filter(([name, field]) => state.selection[name] !== field)
      .map(([name]) => name);
    return missing.length
      ? "회수본은 빈 열도 원래 항목에 연결해야 합니다. 연결을 확인할 열은 " +
          missing.join(", ") +
          "입니다."
      : null;
  }
  if (data.sourceColumns.some(({ name }) => name.startsWith("회수V2")))
    return "회수본의 자료 종류와 전체 열 구성을 확인하세요. 매물 22열, 계약 19열을 그대로 사용하세요.";
  const title = type === "CUSTOMER" ? "고객" : type === "PROPERTY" ? "매물" : null;
  if (!title) return null;
  const source = data.sourceColumns;
  const names = source.map(({ name }) => name);
  if (
    names.length === 0 ||
    names.some((name) => !name.trim()) ||
    new Set(names).size !== names.length
  ) {
    return "열 이름이 비어 있거나 중복됩니다. 첫 행의 열 이름을 확인해 주세요.";
  }
  const selected = names.map((name) => state.selection[name]);
  if (selected.every((value) => value === EXTRA_INFO || value === UNMAPPED)) {
    const reason = data.suggestedMappings.length
      ? "추천 항목이 실제 연결에 반영되지 않았습니다."
      : "열 이름에 맞는 추천 항목이 없습니다.";
    return `연결된 항목이 없습니다. ${title} 시트와 첫 행의 열 이름을 확인하세요. ${reason} ${title}명 열을 직접 연결한 뒤 번호 등 주요 항목도 확인하세요. 잘못 올렸다면 가져오기 이력에서 이 파일의 상태를 확인하세요.`;
  }
  const headers = expectedHeaders(title, names);
  const other = title === "매물" ? "고객" : "매물";
  // 한 시트에 두 유형의 열을 모두 담은 파일은 사용자가 선택한 유형의 이름 열을 우선한다.
  if (
    !names.includes(title + "명") &&
    expectedHeaders(other, names).every((name) => names.includes(name))
  ) {
    return `선택한 자료는 ${other} 양식입니다. ${title} 시트와 자료 종류를 확인하세요.`;
  }
  // 표준 번호와 연락처를 메모로만 옮기면 재반입과 검색이 달라진다.
  // 제목이 일치하는 열만 확인하고, 수동으로 사유를 정해 제외한 열은 그대로 둔다.
  const critical = title === "고객" ? ["고객번호", "연락처", "보조연락처"] : ["매물번호"];
  const lost = critical.filter((name) => {
    if (!names.includes(name) || state.selection[name] === EXCLUDE) return false;
    const field = targetFor(title, name);
    return field !== undefined && state.selection[name] !== field;
  });
  if (lost.length) {
    // 서버가 비슷한 제목(휴대폰 등)을 먼저 연결했으면 그 열부터 옮겨야 같은 항목이 겹치지 않는다.
    const taken = lost.flatMap((name) =>
      names
        .filter((other) => other !== name && state.selection[other] === targetFor(title, name))
        .map((other) => `${other} 열이 이미 ${name} 항목에 연결되어 있습니다.`),
    );
    const other = lost.includes("연락처") ? "보조 연락처 같은 다른" : "다른";
    const guide = taken.length
      ? ` ${taken.join(" ")} 그 열을 ${other} 항목으로 바꾸거나 제외한 뒤 연결하세요.`
      : "";
    return `${lost.join(", ")} 열을 해당 항목에 연결하세요.${guide} 원본 번호와 연락처를 추가 정보로만 보존하면 중복 확인이나 검색에 사용할 수 없습니다.`;
  }
  // 임의 파일의 비슷한 제목을 근거로 연결을 바꾸지 않는다.
  if (headers.every((name) => names.includes(name))) {
    const missing = headers.filter((name) => {
      // 제외한 선택 열은 민감한 원본을 다시 연결하도록 요구하지 않는다.
      if (state.selection[name] === EXCLUDE && name !== title + "명") return false;
      return state.selection[name] !== targetFor(title, name);
    });
    if (missing.length)
      return `표준 양식과 연결이 다른 열이 있습니다. ${missing.join(", ")} 열을 해당 항목에 연결하세요. 목록에 항목이 없으면 실행하지 말고 지원을 요청하세요.`;
  }
  return null;
}

/** 열 이름이 사이로 양식과 빠짐없이 같고 모든 열을 정해진 항목에 연결할 수 있을 때만 그 연결을 돌려준다. */
export function standardSelection(data: MappingSuggestionWire, type: string): MappingState | null {
  const title = type === "CUSTOMER" ? "고객" : type === "PROPERTY" ? "매물" : null;
  if (!title) return null;
  const names = data.sourceColumns.map(({ name }) => name);
  const headers = expectedHeaders(title, names);
  if (names.length !== headers.length || !headers.every((name) => names.includes(name)))
    return null;
  const initial = initialState(data);
  const state = completeStandardMapping(data, initial, type) ?? initial;
  return headers.every((name) => state.selection[name] === targetFor(title, name)) ? state : null;
}

/** 제목 전체가 일치할 때 사용자가 명시적으로 요청한 빈 연결만 채운다. */
export function completeStandardMapping(
  data: MappingSuggestionWire,
  state: MappingState,
  type: string,
  edited?: ReadonlySet<string>,
): MappingState | null {
  const recovery = mappedRecoveryColumns(data, type);
  if (recovery) {
    const selection = { ...state.selection };
    let changed = false;
    for (const [name, field] of recovery) {
      if (selection[name] === field || edited?.has(name)) continue;
      const source = data.sourceColumns.find((c) => c.name === name);
      if (
        !source ||
        source.disposition === "EXCLUDED" ||
        isSensitiveColumn(data, name) ||
        !data.availableTargetFields.some((f) => f.field === field) ||
        (selection[name] !== UNMAPPED && selection[name] !== EXTRA_INFO)
      )
        return null;
      // 값이 있는 거래 조건과 담당자는 별도 비교·확인 절차를 유지한다.
      if (isDealTarget(field) && source.sampleValues.some((value) => value?.trim())) return null;
      selection[name] = field;
      changed = true;
    }
    return changed ? { ...state, selection } : null;
  }
  const title = type === "CUSTOMER" ? "고객" : type === "PROPERTY" ? "매물" : null;
  if (!title) return null;
  const headers = expectedHeaders(
    title,
    data.sourceColumns.map(({ name }) => name),
  );
  if (headers.length !== data.sourceColumns.length) return null;
  const selection = { ...state.selection };
  let changed = false;
  for (const header of headers) {
    const target = targetFor(title, header);
    const source = data.sourceColumns.find((column) => column.name === header);
    if (
      !source ||
      source.disposition === "EXCLUDED" ||
      !target ||
      !data.availableTargetFields.some((field) => field.field === target)
    )
      return null;
    if (selection[header] === target || edited?.has(header)) continue;
    if (selection[header] !== UNMAPPED && selection[header] !== EXTRA_INFO) return null;
    selection[header] = target;
    changed = true;
  }
  return changed ? { ...state, selection } : null;
}
