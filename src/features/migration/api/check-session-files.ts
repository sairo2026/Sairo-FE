import { ApiError } from "@/shared/api/client";
import { retryWhenBusy } from "@/shared/api/retry-when-busy";
import {
  isSessionPrincipalPending,
  readTabPrincipalEpoch,
} from "@/shared/session/session-principal";
import { initialState, validateMapping, EXCLUDE } from "../model/mapping-model";
import { needsRecoveryManager, checkLegacyRecoveryPages } from "../model/recovery-manager";
import { IMPORT_COPY } from "../model/messages";
import { previewNewCount } from "../model/preview-counts";
import { selectedSheetWarning } from "../model/sheet-warning";
import { mappingWarning } from "../model/standard-mapping";
import { fetchImportBatch, fetchImportPreview, fetchMappingSuggestion } from "./migration.api";
import type { ImportSessionFile } from "./import-sessions.api";

export class FileCheckError extends Error {
  constructor(
    readonly notice: string,
    readonly changedFile?: string,
  ) {
    super("IMPORT_FILE_CHECK_FAILED");
  }
}

// 이전에 저장한 연결과 일괄 적용한 연결도 개별 화면과 같은 기준으로 다시 확인한다.
// 여러 파일의 미리보기를 동시에 요청하지 않고, 행 원문은 확인 창이나 캐시에 남기지 않는다.
export async function checkSessionFiles(
  files: ImportSessionFile[],
  officeId: number | undefined | null,
  sessionId: number,
  current: () => boolean,
  onProgress: (fileNumber: number) => void = () => undefined,
) {
  const epoch = readTabPrincipalEpoch("member");
  const reports: Record<number, string> = {};
  let recovery = false;
  const duplicates = new Set<number>();
  const check = () => {
    if (
      !current() ||
      isSessionPrincipalPending("member") ||
      epoch !== readTabPrincipalEpoch("member")
    )
      throw new FileCheckError(
        "계정이 변경되어 확인을 멈췄습니다. 현재 사무소에서 다시 확인하세요.",
      );
  };
  // 서버는 미리보기를 한 번에 정해진 수만 계산한다. 자리가 없다고 하면 알려 준 시간만큼 기다려 이어서 확인하고, 그사이 화면을 떠났으면 멈춘다.
  const readPreview = (request: Parameters<typeof fetchImportPreview>[0]) =>
    retryWhenBusy("member", async () => {
      check();
      return fetchImportPreview(request);
    });
  for (const [index, { batch, sourceSystem, selectedSheetName }] of files.entries()) {
    check();
    onProgress(index + 1);
    const { batchId, targetType, fileName } = batch;
    const fail = (reason: string) => new FileCheckError(fileName + " · " + reason);
    try {
      const suggestion = await fetchMappingSuggestion(batchId);
      check();
      const state = initialState(suggestion, true);
      const issues = validateMapping(suggestion, state, sourceSystem ?? "", IMPORT_COPY);
      const warning =
        mappingWarning(suggestion, state, targetType) ??
        issues.sourceSystem ??
        issues.mapping ??
        issues.excluded;
      if (warning) throw fail(warning);
      const required =
        targetType === "CUSTOMER"
          ? "customerName"
          : targetType === "PROPERTY"
            ? "propertyName"
            : null;
      if (
        !suggestion.availableTargetFields.length ||
        (required && !Object.values(state.selection).includes(required))
      )
        throw fail("필수 연결을 확인할 수 없습니다. 파일별 열 연결을 확인하세요.");
      const first = await readPreview({ batchId, page: 0, size: 25 });
      check();
      const preview =
        targetType === "PROPERTY"
          ? await checkLegacyRecoveryPages(
              first,
              suggestion.sourceColumns.map((c) => c.name),
              async (page, size) => {
                check();
                const part = await readPreview({ batchId, page, size });
                check();
                return part;
              },
            )
          : first;
      check();
      const detail = await fetchImportBatch(batchId);
      check();
      if (
        detail.officeId !== officeId ||
        detail.batchId !== batchId ||
        detail.version !== batch.version ||
        detail.targetType !== targetType ||
        (detail.sessionId !== undefined &&
          detail.sessionId !== null &&
          detail.sessionId !== sessionId) ||
        (selectedSheetName !== undefined &&
          selectedSheetName !== null &&
          selectedSheetName !== detail.selectedSheetName) ||
        (detail.status !== "MAPPING" && detail.status !== "PREVIEW")
      )
        throw new FileCheckError(
          "확인 도중 파일이 바뀌었습니다. 목록을 새로 확인하세요.",
          fileName,
        );
      const sheetWarning = selectedSheetWarning(detail);
      if (sheetWarning) throw fail(sheetWarning);
      const { summary } = preview;
      const newRows = previewNewCount(summary);
      if (
        preview.rows.length > 0 &&
        newRows === 0 &&
        summary.errorRowCount === 0 &&
        summary.rowCount > 0 &&
        summary.duplicateCount === summary.rowCount
      ) {
        duplicates.add(batchId);
        reports[batchId] = "전부 중복 " + summary.duplicateCount + "행";
        continue;
      }
      if (!preview.rows.length || newRows <= 0 || newRows > summary.rowCount)
        throw fail(
          "가져올 행을 확인하지 못했습니다. 파일별 미리보기를 확인하세요. 모든 줄이 오류인 파일은 묶음에서 빼면 나머지를 실행할 수 있습니다.",
        );
      const excluded = Object.values(state.selection).filter((value) => value === EXCLUDE).length;
      const needsChoice =
        targetType === "PROPERTY" &&
        needsRecoveryManager(
          preview,
          suggestion.sourceColumns.map((c) => c.name),
        );
      recovery ||= needsChoice;
      reports[batchId] =
        (needsChoice ? "담당자 직접 선택 필요 · " : "") +
        "신규 " +
        newRows +
        "행 · 오류 " +
        summary.errorRowCount +
        "행 · 중복 " +
        summary.duplicateCount +
        "행" +
        (summary.warningCount > 0
          ? " · 확인할 내용이 있는 행 " + summary.warningCount + "행"
          : "") +
        " · 제외 " +
        excluded +
        "열";
    } catch (error) {
      if (error instanceof FileCheckError) throw error;
      check();
      if (error instanceof ApiError && error.isRateLimited)
        throw fail(
          "서버가 다른 파일을 확인하고 있어 실행하지 않았습니다. 잠시 뒤 다시 실행해 주세요. 파일과 열 연결은 그대로 있습니다.",
        );
      throw fail(
        "열 연결 또는 미리보기를 확인하지 못해 실행하지 않았습니다. 권한과 파일 상태를 다시 확인하세요.",
      );
    }
  }
  if (duplicates.size && duplicates.size === files.length)
    throw new FileCheckError("확인한 파일의 모든 행이 중복되어 실행하지 않았습니다.");
  return { reports, epoch, recovery, duplicates };
}
