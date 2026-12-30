import type { ImportRow } from "../api/wire";

export const CONTRACT_ENDED = "contractEnded";
export const CONTRACT_ENDED_DATE = "contractEndedDate";

const END_FIELDS = [CONTRACT_ENDED, CONTRACT_ENDED_DATE];
const END_CODES = ["CONTRACT_END_UNCLEAR", "CONTRACT_END_DATE_REQUIRED"];

const valueOf = (row: ImportRow, field: string) =>
  row.fields.find((item) => item.field === field)?.value?.trim() ?? "";

export function isEndField(field: string): boolean {
  return END_FIELDS.includes(field);
}

/** 종료 여부나 실제 종료일이 없어 저장하지 못한 계약 줄인지. */
export function needsContractEnd(row: ImportRow): boolean {
  return !row.readyToRetry && row.issues.some(({ code }) => END_CODES.includes(code));
}

/**
 * 종료 여부와 실제 종료일 칸을 함께 보일 줄인지. 하나만 고치면 다시 처리할 때 다른 하나 때문에 또 실패한다.
 * 이미 고쳐 둔 줄도 다시 처리하기 전에는 적어 둔 날짜를 보고 바꿀 수 있게 한다.
 */
export function editsContractEnd(row: ImportRow): boolean {
  return (
    row.issues.some(({ field }) => typeof field === "string" && isEndField(field)) ||
    row.fields.some(({ field, corrected }) => corrected && isEndField(field))
  );
}

/** 종료일로 쓸 수 있게 파일에 적힌 날짜. 매매는 잔금일, 임대는 만기일이다. 날짜로 쓸 수 있는지는 서버가 확인한다. */
export function contractTermDate(row: ImportRow): { label: string; value: string } | null {
  const isSale = valueOf(row, "contractDealType").includes("매매");
  const value = valueOf(row, isSale ? "contractBalanceDueDate" : "contractLeaseEndDate");
  return value === "" ? null : { label: isSale ? "잔금일" : "만기일", value };
}

/** 서로 맞지 않는 종료 여부와 실제 종료일이면 이유를 돌려준다. */
export function contractEndProblem(ended: string, endedDate: string): string | undefined {
  const hasDate = endedDate.trim() !== "";
  if (ended === "예" && !hasDate) return "끝난 계약이면 실제 종료일을 함께 적어 주세요.";
  if (ended === "아니오" && hasDate) return "계속되는 계약이면 실제 종료일 칸을 비워 주세요.";
  return undefined;
}
