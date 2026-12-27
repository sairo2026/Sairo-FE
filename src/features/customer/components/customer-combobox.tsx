"use client";

import type { z } from "zod";
import { EntityCombobox } from "@/shared/components/ui/entity-combobox";
import type { EntityChoice } from "@/shared/components/ui/entity-combobox";
import { ENTITY_SEARCH_LIMIT } from "@/shared/hooks/use-entity-search";
import type { EntitySearchPage } from "@/shared/hooks/use-entity-search";
import { phoneTail } from "@/shared/lib/format";
import { listCustomerSlice } from "../api/customer.api";
import type { CustomerSliceWireSchema } from "../api/wire";

export type CustomerCandidate = z.infer<typeof CustomerSliceWireSchema>["items"][number];

/** 이름이나 연락처로 고객을 찾는다. 키워드는 요청 본문으로만 보내고 필요한 만큼(한도)만 받는다. */
export async function searchCustomers(
  keyword: string,
  signal: AbortSignal,
  pageIndex = 0,
): Promise<EntitySearchPage<CustomerCandidate>> {
  const page = await listCustomerSlice(
    { keyword, page: pageIndex, size: ENTITY_SEARCH_LIMIT },
    signal,
  );
  return { items: page.items, hasMore: page.hasNext };
}

/** 후보 한 줄. 연락처는 같은 이름을 구분할 수 있게 끝 네 자리만 보인다. */
export function customerChoice(item: CustomerCandidate): EntityChoice {
  const tail = phoneTail(item.phone);
  return {
    id: String(item.customerId),
    label: item.name,
    description: tail ? `끝자리 ${tail}` : undefined,
  };
}

export type CustomerComboboxProps = {
  label: string;
  value: EntityChoice | null;
  onSelect: (customer: CustomerCandidate) => void;
  onClear: () => void;
  placeholder?: string;
  hint?: string;
  error?: string;
  required?: boolean;
  disabled?: boolean;
  /** 일치하는 고객이 없을 때 이어서 보일 다음 행동 안내. */
  emptyGuide?: string;
};

/** 입력 중에 등록된 고객을 찾아 연결하는 공용 콤보박스. 새 개인정보는 여기서 만들지 않는다. */
export function CustomerCombobox({
  placeholder = "이름이나 연락처로 찾기",
  ...props
}: CustomerComboboxProps) {
  return (
    <EntityCombobox<CustomerCandidate>
      {...props}
      noun="고객"
      placeholder={placeholder}
      search={searchCustomers}
      toChoice={customerChoice}
    />
  );
}
