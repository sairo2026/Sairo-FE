import type { QueryClient, QueryKey } from "@tanstack/react-query";
import { TRANSIENT_RETRY_OPTIONS } from "@/shared/api/query-client";
import { readRememberedSessionPrincipal } from "@/shared/session/session-principal";
import { fetchMe } from "../api/account.api";
import { fetchAuthContext } from "../api/auth-context.api";
import { authContextQueryKey } from "@/shared/session/auth-context-key";
import { decideAccess } from "./access-policy";

/** 사전 조회 결과를 쓰면 안 되는 경우다. 쿼리를 오류로 끝내 화면이 열릴 때 일반 조회가 다시 나가게 한다. */
class PrefetchDiscarded extends Error {
  constructor() {
    super("사전 조회 결과를 쓰지 않습니다.");
    this.name = "PrefetchDiscarded";
  }
}

/**
 * 접근 상태 확인과 같은 시점에 화면의 첫 조회를 미리 보내되, 결과는 다음 조건을 모두 만족할 때만 쿼리에 남긴다.
 * - 이 브라우저가 기억한 로그인 주체가 있었고(없으면 미리 보내지 않는다),
 * - 접근 상태가 이 경로를 허용으로 판정했고,
 * - 접근 상태와 내 정보가 가리키는 주체(사용자·사무소)가 사전 조회를 시작할 때 기억한 주체와 같다.
 * 하나라도 어긋나면 응답을 버리고 쿼리를 오류로 끝낸다. 그러면 화면이 열릴 때 인증 처리(세션 만료·재동의·재인증)를
 * 포함한 일반 조회가 새로 나간다. 사전 조회 자체는 이 처리를 건드리지 않는 옵션으로 보내야 한다.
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
  void queryClient.prefetchQuery({
    queryKey: options.queryKey,
    queryFn: async ({ signal }) => {
      const settled = options
        .fetcher(signal)
        .then((value) => ({ ok: true as const, value }))
        .catch((error: unknown) => ({ ok: false as const, error }));
      // 접근 상태 화면이 이미 보낸 같은 조회에 합류하므로 요청이 늘지 않는다.
      const [context, me] = await Promise.all([
        queryClient.fetchQuery({
          queryKey: authContextQueryKey,
          queryFn: fetchAuthContext,
          ...TRANSIENT_RETRY_OPTIONS,
        }),
        fetchMe(),
      ]);
      const allowed = decideAccess(context, options.pathname).kind === "allow";
      const isSamePrincipal =
        context.officeId !== null &&
        remembered.officeId === context.officeId &&
        remembered.userId === me.userId;
      if (!allowed || !isSamePrincipal) throw new PrefetchDiscarded();
      const result = await settled;
      if (!result.ok) throw result.error;
      return result.value;
    },
  });
}
