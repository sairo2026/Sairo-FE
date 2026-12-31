import type { ImportPreview } from "../api/wire";
import { recoveryPropertyHeaders as legacy } from "./recovery-layout";

type Row = ImportPreview["rows"][number];
function requiresChoice(row: Row) {
  return (
    row.duplicateJudgement === "NEW" &&
    !row.warnings?.some((w) => w.severity === "ERROR") &&
    row.warnings?.some((w) => w.code === "RECOVERY_MANAGER_REQUIRED")
  );
}

function hasWarning(row: Row) {
  return row.warnings?.some(({ severity }) => severity === "WARNING" || severity === "WARN");
}

// 회수본의 담당자는 같은 이름만으로 연결하지 않는다. 행 경고는 페이지에 따라 달라질 수 있다.
export function needsRecoveryManager(preview: ImportPreview, headers: string[]) {
  if (preview.rows.some(requiresChoice)) return true;
  const { recoveryManagerRequired, warningCount, rowCount } = preview.summary;
  if (typeof recoveryManagerRequired === "boolean") return recoveryManagerRequired;
  // 전체 플래그가 없는 버전은 경고가 표시 범위 밖에 있을 수 있다. 일반 양식에는 적용하지 않는다.
  if (preview.summary.newCount === 0) return false;
  const visibleWarnings = preview.rows.filter(hasWarning).length;
  const known = new Set(headers);
  return (
    warningCount > visibleWarnings &&
    rowCount > preview.rows.length &&
    (known.has("회수V2매물번호") ||
      (known.size === legacy.length && legacy.every((header) => known.has(header))))
  );
}

// 구판에는 페이지 전체를 집계한 필드가 없다. 회수본의 경고가 다른 쪽에만 있을 때
// 최대 페이지 크기로 순차 확인하고, 원본 행은 합치거나 별도로 저장하지 않는다.
export async function checkLegacyRecoveryPages(
  first: ImportPreview,
  headers: string[],
  read: (page: number, size: number) => Promise<ImportPreview>,
): Promise<ImportPreview> {
  const summary = first.summary;
  if (
    typeof summary.recoveryManagerRequired === "boolean" ||
    !needsRecoveryManager(first, headers) ||
    first.rows.some(requiresChoice)
  )
    return first;
  const withChoice = (required: boolean) => ({
    ...first,
    summary: { ...summary, recoveryManagerRequired: required },
  });
  const changed = () => new Error("미리보기 내용이 바뀌었습니다. 다시 확인해 주세요.");
  const size = 100;
  if (
    !Number.isSafeInteger(summary.rowCount) ||
    summary.rowCount !== first.totalElements ||
    summary.rowCount > 10000 ||
    summary.rowCount <= 0
  )
    throw changed();
  let warnings = 0;
  for (let page = 0; page * size < summary.rowCount; page++) {
    const part = first.page === page && first.size === size ? first : await read(page, size);
    if (
      part.page !== page ||
      part.size !== size ||
      part.totalElements !== summary.rowCount ||
      part.rows.length !== Math.min(size, summary.rowCount - page * size) ||
      part.summary.rowCount !== summary.rowCount ||
      part.summary.newCount !== summary.newCount ||
      part.summary.duplicateCount !== summary.duplicateCount ||
      part.summary.errorRowCount !== summary.errorRowCount ||
      part.summary.warningCount !== summary.warningCount
    )
      throw changed();
    if (part.rows.some(requiresChoice)) return withChoice(true);
    warnings += part.rows.filter(hasWarning).length;
    if (warnings === summary.warningCount) return withChoice(false);
  }
  throw changed();
}
