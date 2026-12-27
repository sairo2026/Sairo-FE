import { listPropertySlice } from "@/features/property/api/property.api";
import { ENTITY_SEARCH_LIMIT } from "@/shared/hooks/use-entity-search";
import type { EntitySearchPage } from "@/shared/hooks/use-entity-search";
import { listReceivedGrants } from "./visit.api";

/** 방문 조율의 후보 매물 검색 결과 한 줄. 자기 사무소 매물과 허용받은 매물을 한 목록으로 합쳐 보인다. */
export type VisitCandidate = {
  propertyId: number;
  name: string;
  address: string;
  /** 허용받은 매물이면 허용해 준 사무소 이름. 자기 사무소 매물이면 없다. */
  officeName?: string;
  source: "own" | "grant";
};

export const PARTIAL_OWN_FAILED_NOTICE =
  "우리 사무소 매물을 불러오지 못해 허용받은 매물만 보입니다.";
export const PARTIAL_GRANT_FAILED_NOTICE =
  "허용받은 매물을 불러오지 못해 우리 사무소 매물만 보입니다.";

/**
 * 키워드로 활성 등록된 우리 사무소 매물(POST 본문)과 허용받은 매물(GET)을 함께 찾는다. 두 요청은 같은 취소 신호를
 * 쓰므로 입력이 바뀌면 함께 취소된다. 한쪽만 실패하면 받은 쪽을 보이되 일부만 찾았다는 안내를 붙이고, 둘 다
 * 실패하면 오류로 돌려 다시 시도할 수 있게 한다. 같은 매물이 두 곳에 있으면 우리 사무소 쪽만 남긴다.
 */
export async function searchVisitCandidates(
  keyword: string,
  signal: AbortSignal,
  pageIndex = 0,
): Promise<EntitySearchPage<VisitCandidate>> {
  const [own, grants] = await Promise.allSettled([
    listPropertySlice(
      { keyword, registrationStage: "ACTIVE", page: pageIndex, size: ENTITY_SEARCH_LIMIT },
      signal,
    ),
    listReceivedGrants({ keyword, page: pageIndex, size: ENTITY_SEARCH_LIMIT }, signal),
  ]);
  // 입력이 바뀌어 취소됐다면 어느 쪽 결과든 쓰지 않는다(훅이 취소된 요청의 응답을 버린다).
  if (own.status === "rejected" && grants.status === "rejected") throw own.reason;

  const items: VisitCandidate[] = [];
  const seen = new Set<number>();
  if (own.status === "fulfilled") {
    for (const item of own.value.items) {
      if (seen.has(item.propertyId)) continue;
      seen.add(item.propertyId);
      items.push({
        propertyId: item.propertyId,
        name: item.name,
        address: item.address ?? "",
        source: "own",
      });
    }
  }
  if (grants.status === "fulfilled") {
    for (const item of grants.value.items) {
      if (seen.has(item.propertyId)) continue;
      seen.add(item.propertyId);
      items.push({
        propertyId: item.propertyId,
        name: item.propertyName,
        address: item.propertyAddress,
        officeName: item.ownerOfficeName,
        source: "grant",
      });
    }
  }

  const hasMore =
    (own.status === "fulfilled" && own.value.hasNext) ||
    (grants.status === "fulfilled" &&
      grants.value.totalElements > pageIndex * ENTITY_SEARCH_LIMIT + grants.value.items.length);
  const notice =
    own.status === "rejected"
      ? PARTIAL_OWN_FAILED_NOTICE
      : grants.status === "rejected"
        ? PARTIAL_GRANT_FAILED_NOTICE
        : undefined;
  return { items, hasMore, notice };
}
