"use client";

import { FormNotice } from "@/shared/components/feedback/form-frame";
import { DetailList } from "@/shared/components/feedback/page-parts";
import type { ExcludeReasonCode, Preservation } from "../api/wire";
import { targetFieldLabel } from "../model/labels";
import { EXCLUDE_REASON_LABEL } from "../model/mapping-model";
import { IMPORT_COPY } from "../model/messages";

export const DISPOSITION_LABEL: Record<string, string> = {
  MAPPED: "항목에 연결",
  EXTRA_INFO: "추가 정보로 보존",
  EXCLUDED: "제외",
};

type Counts = { failed: number; unprocessed: number };

/**
 * 이전 결과에 아직 이전되지 않은 업무정보가 남아 있는지. 서버가 completeness를 주면 그 값을 우선하고,
 * 주지 않는 구버전 서버에서는 실패·미처리 건수와 보존 건수로만 판단한다. 판단 근거가 없으면 완료라고 말하지 않는다.
 */
export function hasUnmigratedInfo(
  preservation: Preservation | null | undefined,
  completeness: string | null | undefined,
  counts: Counts | null | undefined,
): boolean {
  // 제외한 열만 빠진 경우는 사용자가 정한 것이므로 미이전 정보로 보지 않는다(제외 사유는 아래에 따로 보인다).
  if (
    completeness &&
    completeness !== "COMPLETE" &&
    completeness !== "COMPLETE_WITH_EXCLUDED_COLUMNS"
  ) {
    return true;
  }
  return Boolean(counts && (counts.failed > 0 || counts.unprocessed > 0));
}

/**
 * 제외한 열을 뺀 모든 열에서 값이 있는데 보존되지 않은 행의 합. 중복으로 건너뛴 행처럼 실패·미처리로
 * 잡히지 않는 누락도 여기서 드러난다. 서버가 notPreservedRows를 주면 그 값을, 아니면 값이 있는 행과
 * 보존된 행의 차이를 쓴다.
 */
export function notPreservedTotal(preservation: Preservation | null | undefined): number {
  return (preservation?.columns ?? [])
    .filter((column) => column.disposition !== "EXCLUDED")
    .reduce((sum, column) => {
      const reported = column.notPreservedRows ?? 0;
      const derived =
        typeof column.nonEmptyRows === "number" && typeof column.preservedRows === "number"
          ? Math.max(0, column.nonEmptyRows - column.preservedRows)
          : 0;
      return sum + Math.max(reported, derived);
    }, 0);
}

export function PreservationSummary({
  preservation,
  completeness,
  counts,
  mode,
}: {
  preservation: Preservation | null | undefined;
  completeness: string | null | undefined;
  counts?: Counts | null;
  mode: "preview" | "result";
}) {
  const columns = preservation?.columns ?? [];
  const showResultNotice = mode === "result" && (Boolean(completeness) || columns.length > 0);
  if (columns.length === 0 && !showResultNotice) return null;
  const unmigrated = hasUnmigratedInfo(preservation, completeness, counts);
  const notPreserved = notPreservedTotal(preservation);
  const items = [
    ...(preservation?.extraInfoRows !== undefined && preservation.extraInfoRows !== null
      ? [{ label: "추가 정보를 남기는 행", value: `${preservation.extraInfoRows}건` }]
      : []),
    ...(preservation?.reviewRows !== undefined && preservation.reviewRows !== null
      ? [{ label: "확인이 필요한 행", value: `${preservation.reviewRows}건` }]
      : []),
  ];
  return (
    <section aria-label="추가 정보 보존 현황" className="flex flex-col gap-3">
      {mode === "result" && showResultNotice ? (
        completeness === "INCOMPLETE_VALUES_NOT_PRESERVED" ? (
          <FormNotice>{IMPORT_COPY.incompleteValues}</FormNotice>
        ) : unmigrated ? (
          <FormNotice>
            아직 이전되지 않은 정보가 남아 있어 전체 이전이 끝난 것이 아닙니다. 실패한 줄은 아래에서
            고친 뒤 &apos;실패한 줄만 다시 처리&apos;로 이어서 이전할 수 있습니다.
          </FormNotice>
        ) : notPreserved > 0 ? (
          <FormNotice>
            제외한 열을 뺀 열 중 {notPreserved}건의 값이 아직 보존되지 않아 전체 이전이 끝난 것이
            아닙니다. 중복으로 건너뛴 줄 등이 원인일 수 있으니 열별 현황을 확인해 주세요.
          </FormNotice>
        ) : completeness === "COMPLETE" ? (
          <p role="status" className="text-caption font-semibold text-primary">
            원본의 업무정보를 모두 이전했습니다.
          </p>
        ) : completeness === "COMPLETE_WITH_EXCLUDED_COLUMNS" ? (
          <p role="status" className="text-caption font-semibold text-primary">
            제외한 열을 뺀 나머지 업무정보는 모두 이전했습니다. 제외한 열의 내용은 이전되지
            않았습니다.
          </p>
        ) : null
      ) : null}
      {columns.length > 0 ? (
        <>
          <p className="text-caption text-ink-2">
            원본 열별 이전 현황입니다. 추가 정보로 보존한 열은 원본 열 이름과 함께 고객·매물 상세의
            메모에서 볼 수 있습니다.
          </p>
          {items.length > 0 ? <DetailList items={items} /> : null}
          <ul className="flex flex-col gap-1 text-caption text-ink">
            {columns.map((column) => {
              const label =
                column.disposition === "MAPPED" && column.targetField
                  ? `${targetFieldLabel(column.targetField)} 항목에 연결`
                  : (DISPOSITION_LABEL[column.disposition ?? ""] ?? "확인 필요");
              const detail =
                column.disposition === "EXCLUDED"
                  ? column.excludedReason
                    ? ` — 사유: ${EXCLUDE_REASON_LABEL[column.excludedReason as ExcludeReasonCode] ?? column.excludedReason}`
                    : ""
                  : typeof column.nonEmptyRows === "number" &&
                      typeof column.preservedRows === "number"
                    ? ` — 값이 있는 ${column.nonEmptyRows}행 중 ${column.preservedRows}행 보존${
                        (column.notPreservedRows ?? 0) > 0
                          ? `, ${column.notPreservedRows}행은 아직 보존되지 않음`
                          : ""
                      }`
                    : "";
              return (
                <li key={column.sourceColumn}>
                  <span className="font-semibold">{column.sourceColumn}</span>: {label}
                  {detail}
                </li>
              );
            })}
          </ul>
        </>
      ) : null}
    </section>
  );
}
