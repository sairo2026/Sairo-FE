import { Button } from "@/shared/components/ui/button";
import type { MatchReason } from "../api/matching.api";
import type { useCandidateProperties } from "../hooks/customer-queries";
import { splitReasons } from "../model/match-reasons";
import { describeCustomerError } from "../model/messages";

export function CandidateGuide({ hasReasons }: { hasReasons: boolean }) {
  return (
    <p className="text-caption text-ink-2">
      {hasReasons
        ? "희망조건에 맞는 이유를 함께 보여 줍니다. ‘확인 필요’는 매물에 값이 없어 직접 확인해야 하는 조건이며, 적합성을 보증하지 않습니다."
        : "희망조건을 단순 필터로 찾은 결과이며 적합성을 보증하지 않습니다."}
    </p>
  );
}

export function CandidateEmpty({ hasNext }: { hasNext: boolean }) {
  return (
    <p className="text-caption text-ink-2">
      {hasNext
        ? "지금까지 살펴본 매물에는 맞는 매물이 없습니다. 더 찾기를 눌러 이어서 찾아 주세요."
        : "조건에 맞는 후보 매물이 없습니다."}
    </p>
  );
}

/** 색만으로 구분하지 않도록 맞는 조건과 확인할 조건을 글로 나눠 보인다. */
export function CandidateReasons({ reasons }: { reasons?: readonly MatchReason[] }) {
  if (!reasons || reasons.length === 0) return null;
  const { matched, toCheck } = splitReasons(reasons);
  return (
    <span className="block break-words text-caption text-ink-2">
      {matched.length > 0 ? `맞는 조건: ${matched.join(", ")}` : ""}
      {matched.length > 0 && toCheck.length > 0 ? " · " : ""}
      {toCheck.length > 0 ? `확인 필요: ${toCheck.join(", ")}` : ""}
    </span>
  );
}

export function CandidateMore({ query }: { query: ReturnType<typeof useCandidateProperties> }) {
  if (!query.hasNextPage) return null;
  return (
    <div className="flex flex-col items-start gap-2">
      {query.isFetchNextPageError ? (
        <p role="alert" className="text-caption text-danger">
          {describeCustomerError(query.error, "후보 매물을 더 찾지 못했습니다.")}
        </p>
      ) : null}
      <Button
        variant="ghost"
        size="sm"
        isLoading={query.isFetchingNextPage}
        onClick={() => void query.fetchNextPage()}
      >
        더 찾기
      </Button>
    </div>
  );
}
