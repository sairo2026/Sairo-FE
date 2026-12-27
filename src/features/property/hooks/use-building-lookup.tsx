import { useQuery } from "@tanstack/react-query";
import { WaitButton } from "@/shared/components/feedback/wait-button";
import { Button } from "@/shared/components/ui/button";
import { describeAddressSearchFailure } from "../model/address-search";

type Result = {
  available: boolean;
  status: string;
  retryAfterSeconds?: number | null;
  items: unknown[];
  complete?: boolean;
  hasNext?: boolean;
};

// 조회 키가 바뀌거나 대화상자가 닫히면 이전 요청을 중단하고 검색어·결과를 캐시에서 지운다.
export function useBuildingLookup<T extends Result>(
  key: unknown[],
  load: (signal: AbortSignal) => Promise<T>,
  enabled = true,
) {
  const query = useQuery<T>({
    queryKey: ["property", "building-lookup", ...key],
    queryFn: ({ signal }) => load(signal),
    enabled,
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const data = enabled && !query.error && !query.isFetching ? query.data : undefined;
  const result = data?.available && data.status === "OK" ? data : undefined;
  const hasNext =
    data?.available === true &&
    (data.status === "OK" || data.status === "NOT_FOUND") &&
    data.hasNext === true;
  const failure = enabled && query.error ? describeAddressSearchFailure(query.error) : null;
  const rateLimited = data?.status === "RATE_LIMITED" || failure?.kind === "rate-limited";
  const unavailable = data && !result && data.status !== "NOT_FOUND";
  const message = !enabled
    ? null
    : query.isFetching
      ? "공식 자료를 조회하고 있습니다."
      : rateLimited
        ? "조회 요청이 많습니다. 잠시 기다리거나 직접 입력해 주세요."
        : failure
          ? failure.message
          : unavailable
            ? "지금은 공식 자료를 조회할 수 없습니다. 직접 입력해 주세요."
            : data?.status === "NOT_FOUND" || result?.items.length === 0
              ? hasNext
                ? "이 페이지에는 표시할 후보가 없습니다. 다음 페이지를 확인해 주세요."
                : "일치하는 자료가 없습니다. 검색 조건을 바꾸거나 직접 입력해 주세요."
              : result?.complete === false
                ? "일부 자료만 조회했습니다. 목록에 없는 동·호는 직접 입력해 주세요."
                : null;
  const retry = () => void query.refetch();
  const notice = message ? (
    <div className="grid gap-2 text-caption text-ink-2">
      <p role="status">{message}</p>
      {rateLimited ? (
        <WaitButton
          waitSeconds={data?.retryAfterSeconds ?? failure?.retryAfterSeconds ?? 10}
          error={query.error ?? data}
          busy={query.isFetching}
          label="다시 조회"
          busyLabel="조회 중"
          onClick={retry}
        />
      ) : failure?.retryable || unavailable ? (
        <Button size="sm" variant="outlined" onClick={retry}>
          다시 조회
        </Button>
      ) : null}
    </div>
  ) : null;
  return { result, notice, hasNext, pending: enabled && query.isPending };
}
