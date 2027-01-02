"use client";

import {
  useQuery,
  useQueryClient,
  type Query,
  type QueryClient,
  type QueryKey,
} from "@tanstack/react-query";
import { ApiError } from "@/shared/api/api-error";
import { busySeconds, canWaitWhenBusy } from "@/shared/api/retry-when-busy";
import { checkLegacyRecoveryPages } from "../model/recovery-manager";
import {
  isSessionPrincipalPending,
  readTabPrincipalEpoch,
} from "@/shared/session/session-principal";
import { isImportStaff } from "@/shared/session/import-access";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import {
  fetchImportBatch,
  fetchImportRows,
  fetchImportPreservation,
  fetchImportPreview,
  fetchImportReconciliation,
  fetchVersionedMappingSuggestion,
  listImportBatches,
} from "../api/migration.api";
import type { PageParams, RowOutcome } from "../api/migration.api";
import type { ImportBatchDetail, ImportReconciliation, PreservationResponse } from "../api/wire";

export const migrationKeys = {
  batches: ["migration", "batches"] as const,
  sheets: (batchId: number) => ["migration", "sheets", batchId] as const,
  batch: (batchId: number) => ["migration", "batch", batchId] as const,
  suggestion: (batchId: number) => ["migration", "suggestion", batchId] as const,
  rowsAll: (batchId: number) => ["migration", "rows", batchId] as const,
  rows: (batchId: number, outcome: RowOutcome, params: PageParams) =>
    ["migration", "rows", batchId, outcome, params] as const,
  preservation: (batchId: number) => ["migration", "preservation", batchId] as const,
  reconciliation: (batchId: number) => ["migration", "reconciliation", batchId] as const,
  preview: (batchId: number, version: number, params: PageParams) =>
    ["migration", "preview", batchId, version, params] as const,
};

export function useImportBatches() {
  const { context, role } = useOfficeAccess();
  const key = [...migrationKeys.batches, context.officeId];
  return useQuery({
    queryKey: isImportStaff(role) ? [...key, role, readTabPrincipalEpoch("member")] : key,
    gcTime: isImportStaff(role) ? 0 : undefined,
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

/** 이 화면이 쓰는 배치 조회의 키. 직원은 사무소·세션별로 나눈다. */
export function useBatchKey(batchId: number): QueryKey {
  const { role, context } = useOfficeAccess();
  return isImportStaff(role)
    ? [...migrationKeys.batch(batchId), role, context.officeId, readTabPrincipalEpoch("member")]
    : migrationKeys.batch(batchId);
}

export function useImportBatch(batchId: number) {
  const { role } = useOfficeAccess();
  return useQuery({
    refetchOnMount: isImportStaff(role) ? "always" : true,
    queryKey: useBatchKey(batchId),
    gcTime: isImportStaff(role) ? 0 : undefined,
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
  const batchKey = useBatchKey(batchId);
  return useQuery({
    queryKey: migrationKeys.suggestion(batchId),
    queryFn: async () => {
      const snapshot = await fetchVersionedMappingSuggestion(batchId);
      adoptNewerBatch(queryClient, batchKey, snapshot.batch);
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

/**
 * 실행하기 전에 알려야 할, 값이 있는데 옮기지 않는 열. 실행 뒤의 보존 판정과 섞이지 않게 조회를 따로 둔다.
 * 볼 권한이 없거나 이 조회가 없는 서버이면 빈 목록이다.
 */
export function useExcludedColumns(batchId: number, version: number, enabled: boolean) {
  return useQuery({
    queryKey: ["migration", "excluded-columns", batchId, version] as const,
    queryFn: async ({ signal }) => {
      try {
        const { columns } = await fetchImportPreservation(batchId, signal);
        return (columns ?? []).filter(
          (column) => column.disposition === "EXCLUDED" && (column.nonEmptyRows ?? 0) > 0,
        );
      } catch (caught) {
        if (caught instanceof ApiError && (caught.status === 403 || caught.status === 404)) {
          return [];
        }
        throw caught;
      }
    },
    enabled,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
}

export type ReconciliationOutcome =
  | { kind: "ready"; data: ImportReconciliation }
  | { kind: "file-deleted" }
  /** 이 조회가 없는 서버다. 화면에 아무것도 보이지 않는다. */
  | { kind: "unsupported" };

export function useImportReconciliation(batchId: number) {
  const { context, role } = useOfficeAccess();
  return useQuery({
    queryKey: [
      ...migrationKeys.reconciliation(batchId),
      context.officeId,
      role,
      readTabPrincipalEpoch("member"),
    ],
    gcTime: 0,
    queryFn: async ({ signal }): Promise<ReconciliationOutcome> => {
      try {
        return { kind: "ready", data: await fetchImportReconciliation(batchId, signal) };
      } catch (caught) {
        if (caught instanceof ApiError && caught.code === "IMPORT_FILE_DELETED") {
          return { kind: "file-deleted" };
        }
        if (caught instanceof ApiError && caught.status === 404) return { kind: "unsupported" };
        throw caught;
      }
    },
    retry: false,
    ...FILE_READ_REFETCH,
  });
}

/** 화면이 지금 보고 있는 배치 조회의 키. 직원은 사무소·세션별로 나눈 키를 쓰므로 고정 키만 보면 놓친다. */
export function activeBatchKey(queryClient: QueryClient, batchId: number): QueryKey {
  const queryKey = migrationKeys.batch(batchId);
  return (
    queryClient.getQueryCache().find({ queryKey, exact: false, type: "active" })?.queryKey ??
    queryKey
  );
}

/**
 * 요청을 보낼 때의 키(useBatchKey)에만 새 버전을 반영한다. 응답이 늦게 와 그 사이 다른 직원으로 바뀌었으면
 * 이전 직원의 키는 이미 지워졌으므로 아무것도 쓰지 않는다.
 */
export function adoptNewerBatch(
  queryClient: QueryClient,
  batchKey: QueryKey,
  current: ImportBatchDetail,
) {
  queryClient.setQueryData<ImportBatchDetail>(batchKey, (previous) =>
    previous && previous.version < current.version ? current : previous,
  );
}

/** 미리보기를 처음 부른 계정의 세대. 자리를 기다리는 사이 계정이 바뀌었는지 가린다. */
const previewStartedEpoch = new WeakMap<object, ReturnType<typeof readTabPrincipalEpoch>>();

export function useImportPreview(batchId: number, version: number, params: PageParams) {
  const queryClient = useQueryClient();
  const batchKey = useBatchKey(batchId);
  const queryKey = migrationKeys.preview(batchId, version, params);
  return useQuery({
    queryKey,
    // signal을 읽으면 화면을 나갈 때 조회만 취소되고 서버의 계산은 계속돼, 바로 돌아오면 같은 요청이 겹친다.
    // 읽지 않으면 돌아온 화면이 진행 중인 요청을 이어받는다. 세션이 바뀐 응답은 세대 번호로 버린다.
    queryFn: async () => {
      const own: Query | undefined = queryClient.getQueryCache().find({ queryKey, exact: true });
      const isWaitOver = own !== undefined && own.state.fetchFailureCount > 0;
      const epoch =
        (isWaitOver ? previewStartedEpoch.get(own) : undefined) ?? readTabPrincipalEpoch("member");
      if (own) previewStartedEpoch.set(own, epoch);
      const ensureActive = () => {
        if (isSessionPrincipalPending("member") || readTabPrincipalEpoch("member") !== epoch)
          throw new Error("현재 사무소에서 다시 확인해 주세요.");
      };
      // 기다리는 사이 계정이 바뀌었으면 이전 계정의 요청을 새 계정으로 보내지 않는다.
      if (isWaitOver) ensureActive();
      const first = await fetchImportPreview({ batchId, ...params });
      ensureActive();
      const mapping = queryClient.getQueryData<
        Awaited<ReturnType<typeof fetchVersionedMappingSuggestion>>
      >(migrationKeys.suggestion(batchId));
      const headers =
        mapping?.suggestion.sourceColumns.map((c) => c.name) ??
        Object.keys(first.rows[0]?.sourceValues ?? {});
      const preview = await checkLegacyRecoveryPages(first, headers, async (page, size) => {
        ensureActive();
        // 보는 화면이 없으면 나머지 쪽을 더 읽지 않는다. 보내 둔 요청이 끝난 뒤라 다시 열어도 겹치지 않는다.
        if (!queryClient.getQueryCache().find({ queryKey, exact: true })?.getObserversCount())
          throw new Error("미리보기를 다시 열어 주세요.");
        const part = await fetchImportPreview({ batchId, page, size });
        ensureActive();
        return part;
      });
      ensureActive();
      // 상세 화면이 읽은 버전과 응답 후의 버전이 같을 때만 이 미리보기를 사용한다.
      const current = await fetchImportBatch(batchId);
      ensureActive();
      if (current.version !== version) {
        adoptNewerBatch(queryClient, batchKey, current);
        return null;
      }
      return { preview, version };
    },
    // 서버는 미리보기를 한 번에 정해진 수만 계산한다. 자리가 없다고 하면 알려 준 시간만큼 기다려 다시 묻는다.
    // 화면을 나가면 더 묻지 않는다.
    retry: canWaitWhenBusy,
    retryDelay: (_count, error) => (busySeconds(error) ?? 0) * 1000,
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
