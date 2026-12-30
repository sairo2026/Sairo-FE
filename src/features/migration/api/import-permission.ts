import { z } from "zod";
import { ApiError } from "@/shared/api/api-error";
import { apiFetch, withQuery } from "@/shared/api/client";

const schema = z.object({ allowed: z.boolean() });
const base = "/api/import-permissions";

export function fetchImportPermission(member: "me" | number, signal?: AbortSignal) {
  return apiFetch(`${base}/${member}`, {
    schema,
    cache: "no-store",
    retry: false,
    timeoutMs: 5000,
    signal,
  });
}

export function setImportPermission(membershipId: number, allowed: boolean) {
  return apiFetch(`${base}/${membershipId}`, {
    method: "PUT",
    body: { allowed },
    schema,
    retry: false,
  });
}

/** 직원이 가져온 매물을 활성 등록할 수 있는 서버는 이 조회에 200으로 답한다. 본문은 쓰지 않는다. */
export function fetchStaffActivationSupport(signal?: AbortSignal) {
  return apiFetch(withQuery("/api/bulk-jobs", { page: 0, size: 1 }), {
    schema: z.object({ items: z.array(z.unknown()) }),
    cache: "no-store",
    retry: false,
    timeoutMs: 5000,
    signal,
  });
}

/** 권한이 없어 거절된 요청인지. 이용 제한이나 재위탁 동의처럼 이유가 따로 있는 403은 아니다. */
export function isImportForbidden(error: unknown): boolean {
  return error instanceof ApiError && error.status === 403 && error.code === "FORBIDDEN";
}

const forbiddenListeners = new Set<() => void>();

/** 조회·변경 캐시에 남지 않는 요청이 권한 때문에 거절됐음을 접근 판정에 알린다. */
export function reportImportForbidden(): void {
  for (const listener of [...forbiddenListeners]) listener();
}

export function subscribeImportForbidden(listener: () => void): () => void {
  forbiddenListeners.add(listener);
  return () => {
    forbiddenListeners.delete(listener);
  };
}
