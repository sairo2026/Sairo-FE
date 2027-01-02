import { ApiError } from "@/shared/api/client";
import {
  isSessionPrincipalPending,
  readTabPrincipalEpoch,
} from "@/shared/session/session-principal";
import { buildMappingBody, validateMapping } from "../model/mapping-model";
import { IMPORT_COPY, describeMigrationError } from "../model/messages";
import { selectedSheetWarning } from "../model/sheet-warning";
import { mappingWarning, standardSelection } from "../model/standard-mapping";
import { FileCheckError } from "./check-session-files";
import type { ImportSessionFile } from "./import-sessions.api";
import { confirmImportMapping, fetchVersionedMappingSuggestion } from "./migration.api";

/** 자동으로 연결하지 않고 사람이 정하도록 남긴 파일. */
export type LeftFile = { batchId: number; fileName: string; reason: string };

/**
 * 사이로 양식 그대로인 파일의 열 연결을 차례로 저장한다. 열 이름이나 시트가 조금이라도 다르면 짐작하지 않고 이유와 함께 남긴다.
 * 저장한 뒤의 미리보기와 실행 확인은 직접 연결한 파일과 똑같이 거친다.
 */
export async function linkStandardFiles(
  files: ImportSessionFile[],
  request: {
    sourceSystem: string;
    officeId: number | undefined | null;
    sessionId: number;
    current: () => boolean;
    onProgress: (fileNumber: number) => void;
  },
): Promise<LeftFile[]> {
  const epoch = readTabPrincipalEpoch("member");
  const check = () => {
    if (
      !request.current() ||
      isSessionPrincipalPending("member") ||
      epoch !== readTabPrincipalEpoch("member")
    )
      throw new FileCheckError(
        "계정이 변경되어 확인을 멈췄습니다. 현재 사무소에서 다시 확인하세요.",
      );
  };
  const left: LeftFile[] = [];
  for (const [index, { batch }] of files.entries()) {
    check();
    request.onProgress(index + 1);
    const { batchId, fileName } = batch;
    const leave = (reason: string) => left.push({ batchId, fileName, reason });
    try {
      const { suggestion, batch: detail } = await fetchVersionedMappingSuggestion(batchId);
      check();
      if (
        detail.officeId !== request.officeId ||
        detail.batchId !== batchId ||
        detail.targetType !== batch.targetType ||
        detail.version !== batch.version ||
        (detail.sessionId ?? request.sessionId) !== request.sessionId
      ) {
        leave("확인하는 사이 파일이 바뀌었습니다. 파일을 열어 확인해 주세요.");
        continue;
      }
      const sheetWarning = selectedSheetWarning(detail);
      if (sheetWarning) {
        leave(sheetWarning);
        continue;
      }
      const state = standardSelection(suggestion, detail.targetType);
      if (!state) {
        leave(
          detail.targetType === "CONTRACT"
            ? "계약 파일은 열 연결을 직접 확인해야 합니다."
            : "열 이름이 사이로 양식과 달라 직접 연결해야 합니다.",
        );
        continue;
      }
      const problems = validateMapping(suggestion, state, request.sourceSystem, IMPORT_COPY);
      const problem =
        mappingWarning(suggestion, state, detail.targetType) ??
        problems.mapping ??
        problems.excluded ??
        problems.sourceSystem;
      if (problem) {
        leave(problem);
        continue;
      }
      await confirmImportMapping({
        batchId,
        version: detail.version,
        body: buildMappingBody(state, request.sourceSystem),
      });
      check();
    } catch (error) {
      // 이 파일만 거절된 것이면 남겨 두고 이어 간다. 응답을 못 받았으면 저장됐는지 알 수 없어 멈춘다.
      if (error instanceof ApiError && error.status >= 400 && error.status < 500) {
        if (error.status === 401 || error.status === 403) throw error;
        leave(describeMigrationError(error, "열 연결을 저장하지 못했습니다."));
        continue;
      }
      throw error;
    }
  }
  return left;
}
