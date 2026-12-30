"use client";

import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { ApiError } from "@/shared/api/api-error";
import { ASSIGNMENT_CACHE_KEYS } from "@/shared/session/assignment-caches";
import { isActiveBulkJob } from "./bulk-job-copy";
import { fetchBulkJob, listBulkJobItems, listBulkJobs, previewBulkJob } from "./bulk-jobs.api";
import type { BulkJob, BulkJobItemResult, BulkJobRequest } from "./bulk-jobs.api";

const POLL_MS = 2_500;
/** 상태를 읽지 못했을 때 다시 묻는 간격. 서버가 더 긴 시간을 알려 주면 그 시간을 따른다. */
const POLL_AFTER_ERROR_MS = 10_000;

const UNSUPPORTED_STALE_MS = 5 * 60_000;

export const bulkJobKeys = {
  all: ["bulk-jobs"] as const,
  list: ["bulk-jobs", "list"] as const,
  detail: (jobId: number) => ["bulk-jobs", "detail", jobId] as const,
  items: (jobId: number, result: BulkJobItemResult, version: string) =>
    ["bulk-jobs", "items", jobId, result, version] as const,
  categories: ["bulk-jobs", "categories"] as const,
  preview: (request: BulkJobRequest | null) => ["bulk-jobs", "preview", request] as const,
};

function pollInterval(isActive: boolean, error: unknown): number | false {
  if (error) {
    const wait = error instanceof ApiError ? (error.retryAfterSeconds ?? 0) * 1_000 : 0;
    return isActive ? Math.max(POLL_AFTER_ERROR_MS, wait) : false;
  }
  return isActive ? POLL_MS : false;
}

/** 작업이 바꾼 매물·고객 목록을 다시 읽는다. */
export function refreshBulkJobTargets(client: QueryClient, kind: string) {
  const key = kind.startsWith("CUSTOMER")
    ? ASSIGNMENT_CACHE_KEYS.customers
    : ASSIGNMENT_CACHE_KEYS.properties;
  return client.invalidateQueries({ queryKey: key });
}

/** 기능이 없는 서버(404)를 오류로 두지 않고 null로 기억해, 목록을 열 때마다 다시 묻지 않는다. */
async function readRecentJobs(signal: AbortSignal) {
  try {
    return await listBulkJobs(signal);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

/**
 * 최근 일괄 작업. 이 조회가 성공해야 서버가 일괄 작업을 지원하는 것이다.
 * 기능이 없는 서버(404)나 확인하지 못한 경우 `isAvailable`이 false이므로 화면은 기존 방식을 쓴다.
 * 창을 닫은 뒤 작업이 끝나도 목록을 새로 읽는다.
 */
export function useRecentBulkJobs(enabled = true) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: bulkJobKeys.list,
    queryFn: ({ signal }) => readRecentJobs(signal),
    enabled,
    staleTime: ({ state }) => (state.data === null ? UNSUPPORTED_STALE_MS : 0),
    refetchInterval: ({ state }) =>
      pollInterval(state.data?.items.some(isActiveBulkJob) ?? false, state.error),
  });
  const jobs = query.data?.items;
  const running = useRef<ReadonlySet<number>>(new Set());
  useEffect(() => {
    if (!jobs) return;
    for (const job of jobs) {
      if (running.current.has(job.jobId) && !isActiveBulkJob(job)) {
        void refreshBulkJobTargets(client, job.kind);
      }
    }
    running.current = new Set(jobs.filter(isActiveBulkJob).map((job) => job.jobId));
  }, [client, jobs]);
  return {
    isAvailable: enabled && jobs !== undefined,
    /** 지원 여부를 아직 모른다. */
    isChecking: enabled && query.isPending,
    jobs: jobs ?? [],
  };
}

/** 작업 한 건의 상태. 끝날 때까지 2~3초마다 다시 읽는다. */
export function useBulkJob(jobId: number) {
  return useQuery({
    queryKey: bulkJobKeys.detail(jobId),
    queryFn: ({ signal }) => fetchBulkJob(jobId, signal),
    staleTime: 0,
    refetchInterval: ({ state }) =>
      pollInterval(state.data ? isActiveBulkJob(state.data) : true, state.error),
  });
}

/** 결과별 항목. 다시 시도한 뒤에는 새로 읽도록 끝난 시각을 키에 넣는다. */
export function useBulkJobItems(job: BulkJob, result: BulkJobItemResult, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: bulkJobKeys.items(job.jobId, result, `${job.finishedAt ?? ""}:${job.processed}`),
    queryFn: ({ pageParam, signal }) =>
      listBulkJobItems(job.jobId, { result, cursor: pageParam }, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled,
  });
}

export function useBulkJobPreview(request: BulkJobRequest | null) {
  return useQuery({
    queryKey: bulkJobKeys.preview(request),
    queryFn: ({ signal }) => previewBulkJob(request as BulkJobRequest, signal),
    enabled: request !== null,
    staleTime: 0,
    gcTime: 0,
  });
}
