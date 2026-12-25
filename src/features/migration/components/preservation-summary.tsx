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
  NOT_PRESERVED: "보존되지 않음",
};

type Counts = { failed: number; unprocessed: number; skippedDuplicate?: number };

/**
 * 서버(BE ImportPreservationService)가 값 손실·실패·미처리가 없다고 판정한 완료 계열.
 * COMPLETE_WITH_SKIPPED_DUPLICATES는 중복으로 건너뛴 줄만 있는 정상 완료다.
 */
const COMPLETE_COMPLETENESS: readonly string[] = [
  "COMPLETE",
  "COMPLETE_WITH_EXCLUDED_COLUMNS",
  "COMPLETE_WITH_SKIPPED_DUPLICATES",
];

/**
 * 완료 판정이어도 열별 notPreservedRows가 0보다 크게 남는 경우. 서버는 중복으로 건너뛴 줄을 성공 줄로 세지 않아
 * 그 줄의 값을 notPreservedRows에 넣지만 값 손실이 아니다. 이 두 판정에서는 한 열에서 건너뛴 줄 수까지는 경고하지 않는다.
 */
const DUPLICATE_SHORTFALL_COMPLETENESS: readonly string[] = [
  "COMPLETE_WITH_EXCLUDED_COLUMNS",
  "COMPLETE_WITH_SKIPPED_DUPLICATES",
];

export const LEGACY_UNVERIFIED = "INCOMPLETE_LEGACY_UNVERIFIED";
export const SKIPPED_DUPLICATES_COMPLETE = "COMPLETE_WITH_SKIPPED_DUPLICATES";

/**
 * 이전 결과에 아직 이전되지 않은 업무정보가 남아 있는지. 서버가 completeness를 주면 그 값을 우선하고,
 * 주지 않는 응답에서는 실패·미처리 건수로만 판단한다. 판단 근거가 없으면 완료라고 말하지 않는다.
 */
export function hasUnmigratedInfo(
  preservation: Preservation | null | undefined,
  completeness: string | null | undefined,
  counts: Counts | null | undefined,
): boolean {
  // 제외한 열만 빠진 경우와 중복으로 건너뛴 줄만 있는 경우는 미이전 정보가 아니다(제외 사유는 아래에 따로 보인다).
  if (completeness && !COMPLETE_COMPLETENESS.includes(completeness)) {
    return true;
  }
  return Boolean(counts && (counts.failed > 0 || counts.unprocessed > 0));
}

type Column = NonNullable<Preservation["columns"]>[number];

/** 한 열에서 값이 있는데 보존되지 않은 행 수. 서버가 notPreservedRows를 주면 그 값을, 아니면 값이 있는 행과 보존된 행의 차이를 쓴다. */
function columnShortfall(column: Column): number {
  const reported = column.notPreservedRows ?? 0;
  const derived =
    typeof column.nonEmptyRows === "number" && typeof column.preservedRows === "number"
      ? Math.max(0, column.nonEmptyRows - column.preservedRows)
      : 0;
  return Math.max(reported, derived);
}

/**
 * 완료 판정이어도 열별 미보존 행이 남을 수 있는데, 서버는 중복으로 건너뛴 줄을 성공 줄로 세지 않아 그 줄의 값을
 * 미보존에 넣는다. 제외한 열만 있는 완료와 중복 건너뜀 완료에서는 한 열에서 건너뛴 줄 수까지가 값 손실이 아니다.
 * 건너뛴 줄 수를 모르면 0으로 보아 안전하게 전부 경고한다. 요약·열별 문구·배지가 모두 이 값을 쓴다.
 */
function skippedAllowance(
  completeness: string | null | undefined,
  skipped: number | null | undefined,
): number {
  return completeness && DUPLICATE_SHORTFALL_COMPLETENESS.includes(completeness)
    ? Math.max(0, skipped ?? 0)
    : 0;
}

/**
 * 제외한 열을 뺀 모든 열에서 값이 있는데 보존되지 않은 행의 합. 열마다 건너뛴 줄 수(허용치)를 넘는 만큼만 센다.
 * 건너뛴 줄이 없거나 그 수를 모르는 채 남는 건수와 판정이 없는 응답의 건수는 경고 대상이다.
 */
export function notPreservedTotal(
  preservation: Preservation | null | undefined,
  completeness?: string | null,
  skipped?: number | null,
): number {
  const allowance = skippedAllowance(completeness, skipped);
  return (preservation?.columns ?? [])
    .filter((column) => column.disposition !== "EXCLUDED")
    .reduce((sum, column) => sum + Math.max(0, columnShortfall(column) - allowance), 0);
}

/** 완료이면서 중복으로 건너뛴 줄이 있는지. 요약 문구·열별 문구·배지가 같은 근거를 쓰도록 한다. */
export function completedWithSkippedRows(
  completeness: string | null | undefined,
  skipped: number | null,
): boolean {
  return (
    completeness === SKIPPED_DUPLICATES_COMPLETE ||
    (completeness === "COMPLETE_WITH_EXCLUDED_COLUMNS" && (skipped ?? 0) > 0)
  );
}

/** 중복으로 건너뛴 줄 수. 서버 보존 응답의 skippedRows를 우선하고 없으면 배치 건수를 쓴다. 모르면 null. */
export function skippedDuplicateCount(
  response: { skippedRows?: number | null } | null | undefined,
  counts: Counts | null | undefined,
): number | null {
  return response?.skippedRows ?? counts?.skippedDuplicate ?? null;
}

function columnDetail(
  column: Column,
  completeness: string | null | undefined,
  skipped: number | null,
): string {
  if (column.disposition === "EXCLUDED") {
    return column.excludedReason
      ? ` — 사유: ${EXCLUDE_REASON_LABEL[column.excludedReason as ExcludeReasonCode] ?? column.excludedReason}`
      : "";
  }
  if (column.disposition === "NOT_PRESERVED") {
    if (typeof column.nonEmptyRows !== "number") return "";
    return column.nonEmptyRows > 0
      ? ` — 이전할 항목에 연결되지 않아 값이 있는 ${column.nonEmptyRows}행의 내용이 옮겨지지 않았습니다`
      : " — 값이 있는 행이 없습니다";
  }
  if (typeof column.nonEmptyRows !== "number" || typeof column.preservedRows !== "number") {
    return "";
  }
  // 이 기능이 적용되기 전의 이전은 서버가 보존 건수를 확인하지 못하므로 건수를 보이지 않는다.
  if (completeness === LEGACY_UNVERIFIED) {
    return ` — 값이 있는 ${column.nonEmptyRows}행(보존 여부는 확인할 수 없음)`;
  }
  // 열별 안내도 요약과 같은 기준: 건너뛴 줄 몫과 그 초과분(아직 보존되지 않은 행)을 나눠 보인다.
  const shortfall = columnShortfall(column);
  const duplicates = Math.min(shortfall, skippedAllowance(completeness, skipped));
  const rest = shortfall - duplicates;
  const notes = [
    duplicates > 0 ? `${duplicates}행은 중복으로 건너뛴 줄이라 새로 만들지 않음` : "",
    rest > 0 ? `${rest}행은 아직 보존되지 않음` : "",
  ].filter(Boolean);
  const shortfallText = notes.length > 0 ? `, ${notes.join(", ")}` : "";
  return ` — 값이 있는 ${column.nonEmptyRows}행 중 ${column.preservedRows}행 보존${shortfallText}`;
}

export function PreservationSummary({
  preservation,
  completeness,
  counts,
  mode,
}: {
  preservation: (Preservation & { skippedRows?: number | null }) | null | undefined;
  completeness: string | null | undefined;
  counts?: Counts | null;
  mode: "preview" | "result";
}) {
  const columns = preservation?.columns ?? [];
  const showResultNotice = mode === "result" && (Boolean(completeness) || columns.length > 0);
  if (columns.length === 0 && !showResultNotice) return null;
  const unmigrated = hasUnmigratedInfo(preservation, completeness, counts);
  const skipped = skippedDuplicateCount(preservation, counts);
  const notPreserved = notPreservedTotal(preservation, completeness, skipped);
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
        ) : completeness === LEGACY_UNVERIFIED ? (
          <FormNotice>{IMPORT_COPY.legacyUnverified}</FormNotice>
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
        ) : completeness === SKIPPED_DUPLICATES_COMPLETE ? (
          <p role="status" className="text-caption font-semibold text-primary">
            {IMPORT_COPY.skippedDuplicatesComplete(skipped)}
          </p>
        ) : completeness === "COMPLETE" ? (
          <p role="status" className="text-caption font-semibold text-primary">
            원본의 업무정보를 모두 이전했습니다.
          </p>
        ) : completeness === "COMPLETE_WITH_EXCLUDED_COLUMNS" ? (
          <p role="status" className="text-caption font-semibold text-primary">
            {skipped && skipped > 0
              ? IMPORT_COPY.excludedAndSkippedComplete(skipped)
              : "제외한 열을 뺀 나머지 업무정보는 모두 이전했습니다. 제외한 열의 내용은 이전되지 않았습니다."}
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
              const detail = columnDetail(column, completeness, skipped);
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
