"use client";

import { useQuery } from "@tanstack/react-query";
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

export function useImportSession(sessionId: number) {
  const { context } = useOfficeAccess();
  const scope = useScope();
  return useQuery({
    queryKey: [...importSessionKeys.all, "detail", ...scope, sessionId],
    queryFn: async ({ signal }) => {
      const session = await fetchImportSession(sessionId, signal);
      if (
        session.sessionId !== sessionId ||
        session.files.some(({ batch }) => batch.officeId !== context.officeId)
      ) {
        throw new ApiError(403, { code: "FORBIDDEN", message: "다른 사무소의 묶음입니다." });
      }
      return session;
    },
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
    gcTime: 0,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
    refetchInterval: (query) =>
      query.state.status === "success" && query.state.data?.status === "SPLITTING"
        ? POLL_INTERVAL_MS
        : false,
  });
}
