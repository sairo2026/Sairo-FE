import type { VisitCoordinationDetailResponse } from "@/lib/api/contracts/visit.schema";
import { Badge } from "@/shared/components/ui/badge";

type Candidate = VisitCoordinationDetailResponse["candidateProperties"][number];

export const LISTING_CLOSED_LABEL = "계약 완료";
export const LISTING_CLOSED_NOTICE =
  "이 매물은 계약이 끝나 방문할 수 없습니다. 일정을 다시 정하거나 후보에서 빼 주세요.";

/** 서버가 값을 보내지 않으면 닫히지 않은 매물로 본다. */
export function isListingClosed(candidate: Pick<Candidate, "listingClosed">): boolean {
  return candidate.listingClosed === true;
}

/** 계약으로 닫힌 매물의 상태 칩. 색만으로 뜻을 전하지 않도록 글자를 함께 쓴다. */
export function ListingClosedBadge() {
  return (
    <Badge tone="gray" statusGroup="warning">
      {LISTING_CLOSED_LABEL}
    </Badge>
  );
}

/** 계약으로 닫힌 매물에 붙는 한 줄 안내. 닫히지 않은 매물에는 아무것도 그리지 않는다. */
export function ListingClosedNotice({
  candidate,
}: {
  candidate: Pick<Candidate, "listingClosed">;
}) {
  if (!isListingClosed(candidate)) return null;
  return <p className="text-caption text-ink-2">{LISTING_CLOSED_NOTICE}</p>;
}
