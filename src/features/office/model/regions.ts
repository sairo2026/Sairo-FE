import { REGIONS_BY_SIDO } from "@/shared/lib/admin-regions";

export { REGIONS_BY_SIDO };

export type RegionEntry = {
  sido: string;
  /** 시·군·구 이름. 세종특별자치시처럼 하위 구역이 없으면 빈 문자열이다. */
  sigungu: string;
  /** 목록에 보이는 이름. "서울특별시 성북구" */
  label: string;
  /** 사무소 검색의 지역 조건으로 보내는 값. 시·군·구 이름(없으면 시·도 이름). */
  searchValue: string;
  /** 등록관청 칸에 채우는 기본값. "서울특별시 성북구"처럼 시·도와 시·군·구 이름이다. */
  authority: string;
};

export const REGION_ENTRIES: readonly RegionEntry[] = Object.entries(REGIONS_BY_SIDO).flatMap(
  ([sido, list]) =>
    list.length === 0
      ? [{ sido, sigungu: "", label: sido, searchValue: sido, authority: sido }]
      : list.map((sigungu) => ({
          sido,
          sigungu,
          label: `${sido} ${sigungu}`,
          searchValue: sigungu,
          authority: `${sido} ${sigungu}`,
        })),
);

function compact(text: string): string {
  return text.replace(/\s+/g, "").toLowerCase();
}

/**
 * 입력한 글자가 시·도 또는 시·군·구 이름에 들어 있는 지역을 찾는다. 시·군·구 이름이 입력으로 시작하는 항목을
 * 먼저 두고 최대 `limit`개만 돌려준다. 공백은 무시한다. 입력이 비어 있으면 빈 목록이다.
 */
export function searchRegions(query: string, limit = 8): RegionEntry[] {
  const needle = compact(query);
  if (needle === "") return [];
  const hits = REGION_ENTRIES.filter((entry) => compact(entry.label).includes(needle));
  const starts = hits.filter((entry) => compact(entry.sigungu || entry.sido).startsWith(needle));
  const rest = hits.filter((entry) => !starts.includes(entry));
  return [...starts, ...rest].slice(0, limit);
}
