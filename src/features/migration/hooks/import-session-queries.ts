"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError } from "@/shared/api/api-error";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { readTabPrincipalEpoch } from "@/shared/session/session-principal";
import { fetchImportSession, listImportSessions } from "../api/import-sessions.api";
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
    session.files.some(({ batch }) => batch.officeId !== officeId)
  ) {
    throw new ApiError(403, { code: "FORBIDDEN", message: "다른 사무소의 묶음입니다." });
  }
  return session;
}

/** 실행·다시 시도·멈추기가 돌려준 상태를 다시 읽지 않고 화면에 반영한다. */
export function useStoreImportSession(sessionId: number) {
  const queryClient = useQueryClient();
  const queryKey = [...importSessionKeys.all, "detail", ...useScope(), sessionId];
  return async (session: ImportSession) => {
    // 요청 전에 시작한 조회가 늦게 끝나 새 상태를 덮지 않게 한다.
    await queryClient.cancelQueries({ queryKey });
    queryClient.setQueryData(queryKey, session);
  };
}

export function useImportSession(sessionId: number) {
  const { context } = useOfficeAccess();
  const scope = useScope();
  return useQuery({
    queryKey: [...importSessionKeys.all, "detail", ...scope, sessionId],
    queryFn: async ({ signal }) =>
      ownImportSession(await fetchImportSession(sessionId, signal), sessionId, context.officeId),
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

/** 큰 파일 하나의 올리기·나누기 상태. 나누는 동안에만 주기적으로 읽는다. */
export function useImportUpload(uploadId: number, initial?: ImportUpload) {
  const scope = useScope();
  return useQuery({
    queryKey: [...importSessionKeys.uploads, ...scope, uploadId],
    queryFn: ({ signal }) => fetchImportUpload(uploadId, signal),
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
