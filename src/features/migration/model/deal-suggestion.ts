import type { MappingSuggestionWire } from "../api/wire";
import { dealTypeLabel } from "./contract-import";
import { formatKrw } from "@/shared/lib/format";
import { EXTRA_INFO, UNMAPPED, isDealTarget, isSensitiveColumn } from "./mapping-model";
import type { MappingState } from "./mapping-model";

/**
 * 매물의 거래 조건과 담당자. 연결하면 메모에 남던 줄이 오류가 될 수 있어 열 이름만 보고 연결하지 않는다.
 * 샘플 값까지 확실한 열만 제안하고, 바뀌는 내용을 본 사용자가 골라야 연결한다.
 */
const DEAL_TYPE = "propertyDealType";
const SALE = "propertySalePrice";
const DEPOSIT = "propertyDepositAmount";
const RENT = "propertyMonthlyRentAmount";
const MANAGER = "propertyManagerName";
const AMOUNTS = [SALE, DEPOSIT, RENT];

const REQUIRED_AMOUNTS: Record<string, string[]> = {
  매매: [SALE],
  전세: [DEPOSIT],
  월세: [DEPOSIT, RENT],
  반전세: [DEPOSIT, RENT],
};

export type DealProposal = {
  column: string;
  field: string;
  label: string;
  /** 원본 값과 연결했을 때 저장되는 값. */
  samples: Array<{ before: string; after: string }>;
};

export type DealSuggestion = {
  deal: DealProposal[];
  manager: DealProposal | null;
  /** 이름은 비슷하지만 확실하지 않아 제안하지 않은 열과 이유. */
  held: Array<{ column: string; label: string; reason: string }>;
};

/** 머리글의 금액 단위. 서버가 지원하지 않는 단위면 null이다. */
function headerUnit(header: string): number | null {
  const name = header.replace(/\s/g, "");
  if (/[십백천]만|천원|억|만(?!원)/.test(name)) return null;
  return name.includes("만원") ? 10_000 : 1;
}

/** 두 가지로 읽히지 않는 금액만 원 단위로 바꾼다. 확실하지 않으면 null이다. */
export function certainAmount(value: string, header: string): number | null {
  const matched = /^(\d+|\d{1,3}(?:,\d{3})+)(\.\d+)?\s*(원|만원|만)?$/.exec(value.trim());
  if (!matched) return null;
  const [, whole = "", fraction = "", unit] = matched;
  const scale = unit === undefined ? headerUnit(header) : unit === "원" ? 1 : 10_000;
  if (scale === null) return null;
  const won = Math.round(Number(whole.replaceAll(",", "") + fraction) * scale * 100) / 100;
  return Number.isSafeInteger(won) ? won : null;
}

export function dealSuggestion(data: MappingSuggestionWire, state: MappingState): DealSuggestion {
  const result: DealSuggestion = { deal: [], manager: null, held: [] };
  const labels = new Map(data.availableTargetFields.map((item) => [item.field, item.label]));
  const chosen = new Set(Object.values(state.selection));
  const candidates = data.suggestedMappings.flatMap(({ sourceColumn, targetField }) => {
    const label = labels.get(targetField);
    const column = data.sourceColumns.find((item) => item.name === sourceColumn);
    const current = state.selection[sourceColumn] ?? UNMAPPED;
    // 이미 연결했거나 사용자가 다른 항목이나 제외를 고른 열은 다시 묻지 않는다.
    return isDealTarget(targetField) &&
      label !== undefined &&
      column !== undefined &&
      !chosen.has(targetField) &&
      (current === UNMAPPED || current === EXTRA_INFO) &&
      !isSensitiveColumn(data, sourceColumn)
      ? [{ column: sourceColumn, field: targetField, label, values: filled(column.sampleValues) }]
      : [];
  });
  type Candidate = (typeof candidates)[number];
  const hold = ({ column, label }: Candidate, reason: string) =>
    result.held.push({ column, label, reason });

  const proposals: DealProposal[] = [];
  let dealTypes: string[] | null = null;
  for (const item of candidates) {
    if (candidates.some((other) => other !== item && other.field === item.field)) {
      hold(item, `${item.label}로 보이는 열이 둘 이상입니다.`);
      continue;
    }
    if (item.values.length === 0) {
      hold(item, "샘플 값이 비어 있어 확인할 수 없습니다.");
      continue;
    }
    if (item.field === MANAGER) {
      if (item.values.some((value) => /[,/·&+\d]/.test(value))) {
        hold(item, "한 칸에 이름이 둘 이상이거나 이름이 아닌 값이 있습니다.");
        continue;
      }
      result.manager = proposal(item, (value) => value);
    } else if (item.field === DEAL_TYPE) {
      // 회수 파일의 표준 코드도 한글 원본과 같은 필수 금액 검사를 거친다.
      const label = (value: string) =>
        value === "반전세" ? "월세" : dealTypeLabel(value.toUpperCase());
      const types = item.values.map(label);
      if (types.some((value) => !Object.hasOwn(REQUIRED_AMOUNTS, value))) {
        hold(item, "매매, 전세, 월세 중 하나로 읽을 수 없는 값이 있습니다.");
        continue;
      }
      dealTypes = types;
      proposals.push(proposal(item, label));
    } else {
      if (item.values.some((value) => certainAmount(value, item.column) === null)) {
        hold(item, "금액 단위를 확실히 읽을 수 없는 값이 있습니다.");
        continue;
      }
      proposals.push(proposal(item, (value) => formatKrw(certainAmount(value, item.column))));
    }
  }

  const ready = new Set([...chosen, ...proposals.map(({ field }) => field)]);
  const missing = (dealTypes ?? [])
    .flatMap((type) => REQUIRED_AMOUNTS[type] ?? [])
    .find((field) => !ready.has(field));
  const reason = !ready.has(DEAL_TYPE)
    ? "거래유형을 확실히 읽을 수 있어야 함께 연결할 수 있습니다."
    : missing
      ? `거래유형에 필요한 ${labels.get(missing) ?? "금액"} 열을 확실히 읽지 못했습니다.`
      : null;
  if (reason) {
    for (const { column, label } of proposals) result.held.push({ column, label, reason });
  } else {
    result.deal = proposals;
  }
  return result;
}

function filled(values: string[]): string[] {
  return values.map((value) => value.trim()).filter((value) => value !== "" && value !== "-");
}

function proposal(
  item: { column: string; field: string; label: string; values: string[] },
  after: (value: string) => string,
): DealProposal {
  const { column, field, label, values } = item;
  return {
    column,
    field,
    label,
    samples: [...new Set(values)].map((before) => ({ before, after: after(before) })),
  };
}

/** 금액만 연결하고 거래유형을 연결하지 않으면 금액이 있는 줄이 모두 오류가 된다. */
export function needsDealType(state: MappingState): boolean {
  const chosen = Object.values(state.selection);
  return AMOUNTS.some((field) => chosen.includes(field)) && !chosen.includes(DEAL_TYPE);
}
