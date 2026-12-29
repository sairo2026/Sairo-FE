"use client";

import type { PropertyListResponse } from "@/lib/api/contracts/property.schema";
import { EntityCombobox } from "@/shared/components/ui/entity-combobox";
import type { EntityChoice } from "@/shared/components/ui/entity-combobox";
import { ENTITY_SEARCH_LIMIT } from "@/shared/hooks/use-entity-search";
import type { EntitySearchPage } from "@/shared/hooks/use-entity-search";
import { listPropertySlice } from "../api/property.api";

export type PropertyCandidate = PropertyListResponse["items"][number];

/** 매물 이름이나 주소로 찾는다. 키워드는 요청 본문으로만 보내고 필요한 만큼(한도)만 받는다. */
export async function searchProperties(
  keyword: string,
  signal: AbortSignal,
  pageIndex = 0,
): Promise<EntitySearchPage<PropertyCandidate>> {
  const page = await listPropertySlice(
    { keyword, page: pageIndex, size: ENTITY_SEARCH_LIMIT },
    signal,
  );
  return { items: page.items, hasMore: page.hasNext };
}

/** 결과가 없을 때 새로 등록하기 전에 먼저 해 볼 일. 이미 있는 매물을 다시 등록하지 않게 한다. */
export const PROPERTY_SEARCH_AGAIN =
  "매물명 일부나 주소로 다시 찾아 보세요. 보관한 매물은 검색되지 않습니다.";

/** 후보 한 줄. 같은 이름의 매물은 주소로 구분하며 소유자·점유자 이름은 보이지 않는다. */
export function propertyChoice(item: PropertyCandidate): EntityChoice {
  const place = [item.address, item.addressDetail].filter((part) => part).join(" ");
  return {
    id: String(item.propertyId),
    label: item.name,
    description: place === "" ? undefined : place,
  };
}

export type PropertyComboboxProps = {
  label: string;
  value: EntityChoice | null;
  onSelect: (property: PropertyCandidate) => void;
  onClear: () => void;
  placeholder?: string;
  hint?: string;
  error?: string;
  required?: boolean;
  disabled?: boolean;
  /** 일치하는 매물이 없을 때 이어서 보일 다음 행동 안내. */
  emptyGuide?: string;
};

/** 입력 중에 등록된 매물을 찾아 고르는 공용 콤보박스. */
export function PropertyCombobox({
  placeholder = "매물명이나 주소로 찾기",
  ...props
}: PropertyComboboxProps) {
  return (
    <EntityCombobox<PropertyCandidate>
      {...props}
      noun="매물"
      placeholder={placeholder}
      search={searchProperties}
      toChoice={propertyChoice}
    />
  );
}
