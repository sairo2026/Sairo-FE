import type { QueryClient, QueryKey } from "@tanstack/react-query";
import type { AuthContextResponse } from "@/lib/api/contracts/common.schema";
import { TRANSIENT_RETRY_OPTIONS } from "@/shared/api/query-client";
import { readRememberedSessionPrincipal } from "@/shared/session/session-principal";
import type { SessionPrincipal } from "@/shared/session/session-principal";
import { fetchMe } from "../api/account.api";
import { fetchAuthContext } from "../api/auth-context.api";
import { authContextQueryKey } from "@/shared/session/auth-context-key";
import { decideAccess } from "./access-policy";

/** 검증을 통과했는데 화면이 가져가지 않은 사전 조회 결과를 메모리에 남겨 두는 최대 시간이다. */
const UNCLAIMED_RESULT_TTL_MS = 15_000;

type Entry = {
  promise: Promise<unknown>;
  controller: AbortController;
  expire: ReturnType<typeof setTimeout>;
  /** 사전 조회를 시작할 때 이 브라우저가 기억한 주체. 넘겨주는 시점에도 같은지 다시 본다. */
  principal: SessionPrincipal;
  queryClient: QueryClient;
  discarded: boolean;
};

const pending = new Map<string, Entry>();
const watchedClients = new WeakSet<QueryClient>();

function discard(key: string, entry: Entry, abort = true) {
  entry.discarded = true;
  clearTimeout(entry.expire);
  if (abort) entry.controller.abort();
  if (pending.get(key) === entry) pending.delete(key);
}

/** 접근 상태 조회가 지워지는 경로(캐시 비우기·접근 거절 정리)에서는 이미 나간 요청은 그대로 두고 결과만 버린다. */
function discardAllOf(queryClient: QueryClient) {
  for (const [key, entry] of [...pending]) {
    if (entry.queryClient === queryClient) discard(key, entry, false);
  }
}

/** 쿼리 캐시가 비워지거나(로그아웃·세션 전환) 접근 상태 조회가 지워지면 보관 중인 사전 조회 결과를 모두 버린다. */
function watch(queryClient: QueryClient) {
  if (watchedClients.has(queryClient)) return;
  watchedClients.add(queryClient);
  queryClient.getQueryCache().subscribe((event) => {
    if (event.type === "removed" && event.query.queryHash === JSON.stringify(authContextQueryKey)) {
      discardAllOf(queryClient);
    }
  });
}

/** 넘겨주는 시점의 세션 주체와 접근 상태 사무소가 시작할 때 기억한 것과 같은지 다시 본다. */
function isStillSamePrincipal(entry: Entry): boolean {
  if (entry.discarded) return false;
  const current = readRememberedSessionPrincipal("member");
  if (current === null || current.userId !== entry.principal.userId) return false;
  if (current.officeId !== entry.principal.officeId) return false;
  const context = entry.queryClient.getQueryData<AuthContextResponse>(authContextQueryKey);
  return context !== undefined && context.officeId === entry.principal.officeId;
}

function keyOf(queryKey: QueryKey): string {
  return JSON.stringify(queryKey);
}

/**
 * 접근 상태 확인과 같은 시점에 화면의 첫 조회를 미리 보내 두고, 결과는 쿼리 캐시가 아니라 메모리에 잠시 쥐고 있는다.
 * 화면이 같은 키로 조회를 시작할 때 takeGuardedPrefetch로 이 결과를 넘겨받아 진행 중인 요청에 합류한다.
 * 결과는 다음 조건을 모두 만족할 때만 넘겨주고, 아니면 null이라서 화면의 조회가 일반 요청(인증 처리 포함)으로 다시 읽는다.
 * - 이 브라우저가 기억한 로그인 주체가 있었고(없으면 미리 보내지 않는다),
 * - 접근 상태가 아직 캐시에 없어 이번에 새로 확인한 응답이며(캐시된 접근 상태는 사무소 전환을 반영하지 못할 수 있다),
 * - 그 접근 상태가 이 경로를 허용으로 판정했고,
 * - 접근 상태의 사무소와 내 정보의 사용자가 사전 조회를 시작할 때 기억한 주체와 같다.
 * 사전 조회 요청은 세션 만료·재동의 같은 전역 인증 처리를 건드리지 않는 옵션으로 보내야 한다. 그 처리는 화면의 일반 조회가 맡는다.
 * 결과를 쿼리 캐시에 쓰지 않으므로 사전 조회가 늦게 실패하거나 거절돼도 이미 열린 화면의 쿼리가 오류로 끝나지 않는다.
 */
export function startGuardedPrefetch<T>(
  queryClient: QueryClient,
  options: {
    queryKey: QueryKey;
    pathname: string;
    fetcher: (signal: AbortSignal) => Promise<T>;
  },
): void {
  const remembered = readRememberedSessionPrincipal("member");
  if (remembered === null) return;
  // 접근 상태가 이미 있으면 화면이 바로 열려 이득이 없고, 캐시된 값으로는 사무소 일치를 확신할 수 없다.
  if (queryClient.getQueryData(authContextQueryKey) !== undefined) return;
  const key = keyOf(options.queryKey);
  watch(queryClient);
  const previous = pending.get(key);
  if (previous) discard(key, previous);
  const controller = new AbortController();
  const settled = options
    .fetcher(controller.signal)
    .then((value) => ({ ok: true as const, value }))
    .catch(() => ({ ok: false as const }));
  const guarded: Promise<T | null> = (async () => {
    try {
      // 접근 상태 화면이 이미 보낸 같은 조회에 합류하므로 요청이 늘지 않는다.
      const [context, me] = await Promise.all([
        queryClient.fetchQuery({
          queryKey: authContextQueryKey,
          queryFn: fetchAuthContext,
          staleTime: 0,
          ...TRANSIENT_RETRY_OPTIONS,
        }),
        fetchMe(),
      ]);
      const allowed = decideAccess(context, options.pathname).kind === "allow";
      const isSamePrincipal =
        context.officeId !== null &&
        remembered.officeId === context.officeId &&
        remembered.userId === me.userId;
      if (!allowed || !isSamePrincipal) return null;
      const result = await settled;
      return result.ok ? result.value : null;
    } catch {
      return null;
    }
  })();
  const entry: Entry = {
    promise: guarded,
    controller,
    expire: setTimeout(() => {
      const current = pending.get(key);
      if (current?.promise === guarded) discard(key, current);
    }, UNCLAIMED_RESULT_TTL_MS),
    principal: remembered,
    queryClient,
    discarded: false,
  };
  pending.set(key, entry);
  void guarded.then((value) => {
    // 쓸 수 없는 결과는 기다리지 않고 바로 버린다.
    if (value === null && pending.get(key) === entry) discard(key, entry, false);
  });
}

/** 같은 키로 미리 보낸 조회가 있으면 한 번만 넘겨준다. 결과가 null이면 호출한 쪽이 일반 조회로 읽어야 한다. */
export function takeGuardedPrefetch<T>(queryKey: QueryKey): Promise<T | null> | undefined {
  const key = keyOf(queryKey);
  const found = pending.get(key);
  if (found === undefined) return undefined;
  pending.delete(key);
  clearTimeout(found.expire);
  return (found.promise as Promise<T | null>).then((value) =>
    value !== null && isStillSamePrincipal(found) ? value : null,
  );
}

/** 시험에서 남은 사전 조회를 비운다. */
export function resetGuardedPrefetch(): void {
  for (const [key, entry] of [...pending]) discard(key, entry);
}
