"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError } from "@/shared/api/api-error";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { readTabPrincipalEpoch } from "@/shared/session/session-principal";
import {
  fetchImportSession,
  hasEveryFile,
  listImportSessions,
  runsReadyFiles,
} from "../api/import-sessions.api";
import type { ImportSession } from "../api/import-sessions.api";
import { fetchImportUpload } from "../api/import-uploads.api";
import type { ImportUpload } from "../api/import-uploads.api";

const POLL_INTERVAL_MS = 3_000;

export const importSessionKeys = {
  all: ["migration", "sessions"] as const,
  uploads: ["migration", "session-uploads"] as const,
};

/** 대표와 직원이 보는 범위가 다르고 계정이 바뀔 수 있으므로 사무소·역할·로그인별로 조회를 나눈다. */
function useScope() {
  const { context, role } = useOfficeAccess();
  return [context.officeId, role, readTabPrincipalEpoch("member")] as const;
}

export function isSessionBusy(session: ImportSession): boolean {
  return (
    session.status === "RUNNING" || session.files.some(({ batch }) => batch.status === "EXECUTING")
  );
}

export function useImportSessions(page: number, enabled: boolean) {
  const scope = useScope();
  return useQuery({
    queryKey: [...importSessionKeys.all, "list", ...scope, page],
    queryFn: ({ signal }) => listImportSessions(page, signal),
    enabled,
    gcTime: 0,
    refetchOnMount: "always",
    refetchInterval: (query) =>
      query.state.status === "success" &&
      query.state.data?.items.some((item) => item.status === "RUNNING")
        ? POLL_INTERVAL_MS
        : false,
  });
}

/** 다른 묶음이나 다른 사무소의 파일이 섞인 응답은 화면에 그리지 않는다. */
export function ownImportSession(
  session: ImportSession,
  sessionId: number,
  officeId: number | null | undefined,
): ImportSession {
  if (
    session.sessionId !== sessionId ||
    session.uploads.some((item) => item.sessionId !== sessionId) ||
    session.files.some(({ batch }) => batch.officeId !== officeId)
  ) {
    throw new ApiError(403, { code: "FORBIDDEN", message: "다른 사무소의 묶음입니다." });
  }
  return session;
}

/**
 * 실행·다시 시도·멈추기가 돌려준 상태를 다시 읽지 않고 화면에 반영한다.
 * 파일이 많아 앞부분만 왔으면 빠진 파일이 없도록 처음부터 다시 읽는다.
 */
export function useStoreImportSession(sessionId: number) {
  const queryClient = useQueryClient();
  const queryKey = [...importSessionKeys.all, "detail", ...useScope(), sessionId];
  return async (session: ImportSession) => {
    // 요청 전에 시작한 조회가 늦게 끝나 새 상태를 덮지 않게 한다.
    await queryClient.cancelQueries({ queryKey });
    if (typeof session.nextFileAfter === "number" || !hasEveryFile(session)) {
      await queryClient.invalidateQueries({ queryKey });
      return;
    }
    queryClient.setQueryData(queryKey, session);
  };
}

export function useImportSession(sessionId: number, enabled = true) {
  const { context } = useOfficeAccess();
  const scope = useScope();
  return useQuery({
    queryKey: [...importSessionKeys.all, "detail", ...scope, sessionId],
    queryFn: async ({ signal }) =>
      ownImportSession(await fetchImportSession(sessionId, signal), sessionId, context.officeId),
    enabled,
    gcTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
    refetchInterval: (query) =>
      query.state.status === "success" && query.state.data && isSessionBusy(query.state.data)
        ? POLL_INTERVAL_MS
        : false,
  });
}

/**
 * 이 파일이 든 묶음 때문에 지금 열 연결을 바꿀 수 없는지. 실행할 파일이 도중에 바뀌면 묶음이 그 파일부터 멈추므로
 * 실행이 끝날 때까지 막고, 상태를 모를 때도 막는다. 묶음을 받지 않는 서버(404)이면 막지 않는다.
 */
export function useSessionMappingLock(sessionId: number | null | undefined, enabled: boolean) {
  const active = enabled && typeof sessionId === "number";
  const query = useImportSession(sessionId ?? 0, active);
  const missing = query.error instanceof ApiError && query.error.status === 404;
  const reason =
    !active || missing
      ? null
      : query.isError
        ? "unknown"
        : query.data === undefined
          ? "checking"
          : runsReadyFiles(query.data)
            ? "running"
            : null;
  return { reason, isFetching: query.isFetching, refetch: query.refetch } as const;
}

/** 큰 파일 하나의 올리기·나누기 상태. 나누는 동안에만 주기적으로 읽는다. */
export function useImportUpload(initial: ImportUpload) {
  const { uploadId, sessionId } = initial;
  const scope = useScope();
  return useQuery({
    queryKey: [...importSessionKeys.uploads, ...scope, sessionId, uploadId],
    queryFn: async ({ signal }) => {
      const result = await fetchImportUpload(uploadId, signal);
      if (
        result.sessionId !== sessionId ||
        result.size !== initial.size ||
        result.targetType !== initial.targetType ||
        result.fileName !== initial.fileName
      ) {
        throw new ApiError(403, {
          code: "FORBIDDEN",
          message: "올리기 정보를 확인할 수 없습니다.",
        });
      }
      return result;
    },
    retry: false,
    initialData: initial,
    // 묶음 응답의 목록에는 받은 조각이 없으므로 그때는 바로 상태를 읽는다.
    initialDataUpdatedAt: initial && !initial.receivedParts ? 0 : undefined,
    gcTime: 0,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
    refetchInterval: (query) =>
      query.state.status === "success" && query.state.data?.status === "SPLITTING"
        ? POLL_INTERVAL_MS
        : false,
  });
}
