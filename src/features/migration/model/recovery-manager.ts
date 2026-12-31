import type { ImportPreview } from "../api/wire";
import { recoveryPropertyHeaders as legacy } from "./recovery-layout";

// 회수본의 담당자는 같은 이름만으로 연결하지 않는다. 행 경고는 페이지에 따라 달라질 수 있다.
export function needsRecoveryManager(preview: ImportPreview, headers: string[]) {
  if (
    preview.rows.some(
      (row) =>
        row.duplicateJudgement === "NEW" &&
        !row.warnings?.some((w) => w.severity === "ERROR") &&
        row.warnings?.some((w) => w.code === "RECOVERY_MANAGER_REQUIRED"),
    )
  )
    return true;
  const { recoveryManagerRequired, warningCount, rowCount } = preview.summary;
  if (typeof recoveryManagerRequired === "boolean") return recoveryManagerRequired;
  // 전체 플래그가 없는 버전은 경고가 표시 범위 밖에 있을 수 있다. 일반 양식에는 적용하지 않는다.
  if (preview.summary.newCount === 0) return false;
  const visibleWarnings = preview.rows.filter((row) =>
    row.warnings?.some(({ severity }) => severity === "WARNING" || severity === "WARN"),
  ).length;
  const known = new Set(headers);
  return (
    warningCount > visibleWarnings &&
    rowCount > preview.rows.length &&
    (known.has("회수V2매물번호") ||
      (known.size === legacy.length && legacy.every((header) => known.has(header))))
  );
}
