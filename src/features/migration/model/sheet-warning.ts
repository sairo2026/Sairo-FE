import type { ImportBatchDetail } from "../api/wire";

const STANDARD_SHEETS: Record<string, string> = { CUSTOMER: "고객", PROPERTY: "매물" };

/** 표준 양식의 다른 종류 시트를 골랐으면 그 종류의 이름. 매물이 고객으로 저장되는 것을 막는 데 쓴다. */
export function otherKindOfSheet(targetType: string, sheetName: string | null | undefined) {
  const expected = STANDARD_SHEETS[targetType];
  const name = sheetName?.trim();
  if (expected === undefined || name === undefined || name === expected) return null;
  return Object.values(STANDARD_SHEETS).includes(name) ? name : null;
}

export function selectedSheetWarning(batch: ImportBatchDetail) {
  const expectedSheet =
    batch.targetType === "CUSTOMER" ? "고객" : batch.targetType === "PROPERTY" ? "매물" : null;
  const selected = batch.sheets?.find((sheet) => sheet.name === batch.selectedSheetName);
  if ((batch.sheets?.length ?? 0) > 1 && !selected)
    return "시트를 다시 선택하고 첫 행의 열 이름을 확인하세요.";
  const wrongSheet =
    expectedSheet &&
    selected &&
    selected.name !== expectedSheet &&
    (selected.name === "고객" || selected.name === "매물") &&
    batch.sheets?.some((sheet) => sheet.name === expectedSheet);
  return wrongSheet
    ? `현재 ${selected.name} 시트가 선택되어 있습니다. ${expectedSheet} 시트로 바꿔 주세요.`
    : selected?.rowCount === 0
      ? "선택한 시트에 자료가 없습니다. 첫 행은 열 이름, 2행부터는 자료가 있는지 확인하세요."
      : null;
}
