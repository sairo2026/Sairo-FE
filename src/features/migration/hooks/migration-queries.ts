"use client";

import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import {
  fetchImportBatch,
  fetchImportRows,
  fetchImportPreview,
  fetchVersionedMappingSuggestion,
  listImportBatches,
} from "../api/migration.api";
import type { PageParams, RowOutcome } from "../api/migration.api";
import type { ImportBatchDetail } from "../api/wire";

export const migrationKeys = {
  batches: ["migration", "batches"] as const,
  sheets: (batchId: number) => ["migration", "sheets", batchId] as const,
  batch: (batchId: number) => ["migration", "batch", batchId] as const,
  suggestion: (batchId: number) => ["migration", "suggestion", batchId] as const,
  rowsAll: (batchId: number) => ["migration", "rows", batchId] as const,
  rows: (batchId: number, outcome: RowOutcome, params: PageParams) =>
    ["migration", "rows", batchId, outcome, params] as const,
  preview: (batchId: number, version: number, params: PageParams) =>
    ["migration", "preview", batchId, version, params] as const,
};

export function useImportBatches() {
  const { context } = useOfficeAccess();
  return useQuery({
    queryKey: [...migrationKeys.batches, context.officeId],
    queryFn: ({ signal }) => listImportBatches(signal),
  });
}

const POLL_INTERVAL_MS = 2000;

export function useImportBatch(batchId: number) {
  return useQuery({
    queryKey: migrationKeys.batch(batchId),
    queryFn: () => fetchImportBatch(batchId),
    refetchInterval: (query) =>
      query.state.data?.status === "EXECUTING" ? POLL_INTERVAL_MS : false,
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
  });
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
  });
}

export function useImportRows(batchId: number, outcome: RowOutcome, params: PageParams) {
  return useQuery({
    queryKey: migrationKeys.rows(batchId, outcome, params),
    queryFn: () => fetchImportRows({ batchId, outcome, ...params }),
  });
}
