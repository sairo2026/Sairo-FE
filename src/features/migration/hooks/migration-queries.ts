"use client";

import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { ApiError } from "@/shared/api/api-error";
import { readTabPrincipalEpoch } from "@/shared/session/session-principal";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import {
  fetchImportBatch,
  fetchImportRows,
  fetchImportPreservation,
  fetchImportPreview,
  fetchVersionedMappingSuggestion,
  listImportBatches,
} from "../api/migration.api";
import type { PageParams, RowOutcome } from "../api/migration.api";
import type { ImportBatchDetail, PreservationResponse } from "../api/wire";

export const migrationKeys = {
  batches: ["migration", "batches"] as const,
  sheets: (batchId: number) => ["migration", "sheets", batchId] as const,
  batch: (batchId: number) => ["migration", "batch", batchId] as const,
  suggestion: (batchId: number) => ["migration", "suggestion", batchId] as const,
  rowsAll: (batchId: number) => ["migration", "rows", batchId] as const,
  rows: (batchId: number, outcome: RowOutcome, params: PageParams) =>
    ["migration", "rows", batchId, outcome, params] as const,
  preservation: (batchId: number) => ["migration", "preservation", batchId] as const,
  preview: (batchId: number, version: number, params: PageParams) =>
    ["migration", "preview", batchId, version, params] as const,
};

export function useImportBatches() {
  const { context, role } = useOfficeAccess();
  const key = [...migrationKeys.batches, context.officeId];
  return useQuery({
    queryKey: role === "AGENT" ? [...key, role, readTabPrincipalEpoch("member")] : key,
    gcTime: role === "AGENT" ? 0 : undefined,
    refetchOnMount: "always",
    queryFn: async ({ signal }) => {
      const list = await listImportBatches(signal);
      if (list.items.some((item) => item.officeId !== context.officeId)) {
        throw new ApiError(403, { code: "FORBIDDEN", message: "다른 사무소의 이력입니다." });
      }
      return list;
    },
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
    refetchInterval: (query) =>
      query.state.status === "success" &&
      query.state.data?.items.some((item) => item.status === "EXECUTING")
        ? POLL_INTERVAL_MS
        : false,
  });
}

const POLL_INTERVAL_MS = 2000;

/**
 * 서버가 호출마다 원본 파일을 다시 읽는 조회(보존 현황·미리보기·매핑 제안·줄별 결과)는 재연결·창 포커스·주기로
 * 자동 재조회하지 않는다. 화면에 들어올 때(오래된 결과일 때)와 사용자가 누른 확인·저장·처리 뒤에만 읽는다.
 * 가벼운 DB 조회(배치 상세·목록)는 공통 기본값을 그대로 쓴다.
 */
const FILE_READ_REFETCH = {
  refetchOnReconnect: false,
  refetchOnWindowFocus: false,
  refetchInterval: false,
} as const;

export function useImportBatch(batchId: number) {
  const { role } = useOfficeAccess();
  return useQuery({
    refetchOnMount: role === "AGENT" ? "always" : true,
    queryKey: migrationKeys.batch(batchId),
    queryFn: () => fetchImportBatch(batchId),
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
    refetchInterval: (query) =>
      query.state.status === "success" && query.state.data?.status === "EXECUTING"
        ? POLL_INTERVAL_MS
        : false,
  });
}

export function useMappingSuggestion(batchId: number, enabled: boolean) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: migrationKeys.suggestion(batchId),
    queryFn: async () => {
      const snapshot = await fetchVersionedMappingSuggestion(batchId);
      adoptNewerBatch(queryClient, snapshot.batch);
      return snapshot;
    },
    enabled,
    ...FILE_READ_REFETCH,
  });
}

/**
 * 보존 현황 조회 결과. 원본 보관 기간이 지나 서버가 판정할 수 없다고 답한 경우(fileDeleted)와
 * 조회 자체가 실패했거나 판정(completeness)이 빠진 응답을 받은 경우(failed)를 구분한다.
 * 둘 다 판정을 얻지 못한 것이므로 화면은 완료라고 하지 않는다. 정상일 때만 response가 있다.
 */
export type PreservationOutcome = {
  response: PreservationResponse | null;
  fileDeleted: boolean;
  failed: boolean;
};

function preservationOutcomeQuery(batchId: number, enabled: boolean) {
  return {
    queryKey: migrationKeys.preservation(batchId),
    queryFn: async ({ signal }: { signal: AbortSignal }): Promise<PreservationOutcome> => {
      try {
        const response = await fetchImportPreservation(batchId, signal);
        // 판정이 없는 응답은 완료인지 알 수 없으므로 실패로 본다.
        if (!response.completeness) return { response: null, fileDeleted: false, failed: true };
        return { response, fileDeleted: false, failed: false };
      } catch (caught) {
        const fileDeleted = caught instanceof ApiError && caught.code === "IMPORT_FILE_DELETED";
        return { response: null, fileDeleted, failed: !fileDeleted };
      }
    },
    enabled,
    retry: false,
    ...FILE_READ_REFETCH,
  };
}

export function useImportPreservation(batchId: number, enabled: boolean) {
  return useQuery({
    ...preservationOutcomeQuery(batchId, enabled),
    select: (outcome) => outcome.response,
  });
}

/** 보존 판정을 얻지 못한 이유(원본 파일 보관 기간 경과 또는 조회 실패)까지 함께 돌려준다. */
export function useImportPreservationOutcome(batchId: number, enabled: boolean) {
  return useQuery(preservationOutcomeQuery(batchId, enabled));
}

export function adoptNewerBatch(queryClient: QueryClient, current: ImportBatchDetail) {
  queryClient.setQueryData<ImportBatchDetail>(migrationKeys.batch(current.batchId), (previous) =>
    previous && previous.version >= current.version ? previous : current,
  );
}

export function useImportPreview(batchId: number, version: number, params: PageParams) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: migrationKeys.preview(batchId, version, params),
    queryFn: async () => {
      const preview = await fetchImportPreview({ batchId, ...params });
      // 상세 화면이 읽은 버전과 응답 후의 버전이 같을 때만 이 미리보기를 사용한다.
      const current = await fetchImportBatch(batchId);
      if (current.version !== version) {
        adoptNewerBatch(queryClient, current);
        return null;
      }
      return { preview, version };
    },
    ...FILE_READ_REFETCH,
  });
}

export function useImportRows(batchId: number, outcome: RowOutcome, params: PageParams) {
  return useQuery({
    queryKey: migrationKeys.rows(batchId, outcome, params),
    queryFn: () => fetchImportRows({ batchId, outcome, ...params }),
    ...FILE_READ_REFETCH,
  });
}
