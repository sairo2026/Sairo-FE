import type { MappingSuggestionWire } from "../api/wire";
import { EXTRA_INFO, UNMAPPED, type MappingState } from "./mapping-model";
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

export function mappingWarning(data: MappingSuggestionWire, state: MappingState, type: string) {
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
  const headers = workbook[title];
  const other = title === "매물" ? "고객" : "매물";
  if (
    names.length === workbook[other].length &&
    workbook[other].every((name) => names.includes(name))
  ) {
    return `선택한 자료는 ${other} 양식입니다. ${title} 시트와 자료 종류를 확인하세요.`;
  }
  // 임의 파일의 비슷한 제목을 근거로 연결을 바꾸지 않는다.
  if (names.length === headers.length && headers.every((name) => names.includes(name))) {
    const missing = headers.filter((name, i) => state.selection[name] !== columns[title][i]);
    if (missing.length)
      return `표준 양식과 연결이 다른 열이 있습니다. ${missing.join(", ")} 열을 해당 항목에 연결하세요. 목록에 항목이 없으면 실행하지 말고 지원을 요청하세요.`;
  }
  return null;
}

/** 제목 전체가 일치할 때 사용자가 명시적으로 요청한 빈 연결만 채운다. */
export function completeStandardMapping(
  data: MappingSuggestionWire,
  state: MappingState,
  type: string,
): MappingState | null {
  const title = type === "CUSTOMER" ? "고객" : type === "PROPERTY" ? "매물" : null;
  if (!title) return null;
  const headers = workbook[title];
  if (headers.length !== data.sourceColumns.length) return null;
  const selection = { ...state.selection };
  let changed = false;
  for (const [i, header] of headers.entries()) {
    const target = columns[title][i];
    const source = data.sourceColumns.find((column) => column.name === header);
    if (
      !source ||
      source.disposition === "EXCLUDED" ||
      !target ||
      !data.availableTargetFields.some((field) => field.field === target)
    )
      return null;
    if (selection[header] === target) continue;
    if (selection[header] !== UNMAPPED && selection[header] !== EXTRA_INFO) return null;
    selection[header] = target;
    changed = true;
  }
  return changed ? { ...state, selection } : null;
}
