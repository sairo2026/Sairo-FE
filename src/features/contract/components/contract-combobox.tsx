"use client";

import type { ContractListResponse } from "@/lib/api/contracts/contract.schema";
import { EntityCombobox } from "@/shared/components/ui/entity-combobox";
import type { EntityChoice } from "@/shared/components/ui/entity-combobox";
import type { EntitySearchPage } from "@/shared/hooks/use-entity-search";
import { listContracts } from "../api/contract.api";
import { CONTRACT_STATUS_LABEL, DEAL_TYPE_LABEL, labelOf } from "../model/labels";

export type ContractCandidate = ContractListResponse["items"][number];

/**
 * 한 번에 받는 계약 수. 같은 주소(같은 매물)의 계약은 주소를 더 입력해도 구분되지 않으므로, 서버가 받는 가장
 * 큰 크기(25, 50, 100 중 100)로 요청해 같은 주소의 계약이 한도에 걸려 가려지는 일을 줄인다.
 */
export const CONTRACT_SEARCH_SIZE = 100;

/**
 * 매물 주소로 계약을 찾는다. 주소는 개인정보라 요청 본문(POST /api/contracts/search)으로만 보낸다.
 * 이 서버 검색은 매물 주소와 당사자 이름만 받으며 매물명·연락처로는 찾지 못한다.
 */
export async function searchContractsByAddress(
  address: string,
  signal: AbortSignal,
  excludeContractId?: number,
  pageIndex = 0,
): Promise<EntitySearchPage<ContractCandidate>> {
  const page = await listContracts(
    { propertyAddress: address, page: pageIndex, size: CONTRACT_SEARCH_SIZE },
    signal,
  );
  return {
    items: page.items.filter((item) => item.contractId !== excludeContractId),
    hasMore: page.totalElements > pageIndex * CONTRACT_SEARCH_SIZE + page.items.length,
  };
}

/** 후보 한 줄. 같은 매물의 여러 계약은 번호·상태·거래 유형·체결일로 구분한다. */
export function contractChoice(item: ContractCandidate): EntityChoice {
  const parts = [
    labelOf(CONTRACT_STATUS_LABEL, item.contractStatus),
    labelOf(DEAL_TYPE_LABEL, item.dealType),
    item.signedDate ? `체결일 ${item.signedDate}` : null,
  ].filter((part) => part);
  return {
    id: String(item.contractId),
    label: `#${item.contractId} ${item.propertyAddress}`,
    description: parts.join(" · "),
  };
}

export type ContractComboboxProps = {
  label: string;
  value: EntityChoice | null;
  /** 후보에서 뺄 계약(지금 보고 있는 계약 자신). */
  excludeContractId: number;
  onSelect: (contract: ContractCandidate) => void;
  onClear: () => void;
  hint?: string;
  error?: string;
  required?: boolean;
  disabled?: boolean;
  emptyGuide?: string;
};

/** 입력 중에 매물 주소로 계약을 찾아 고르는 콤보박스. 처음부터 계약 목록을 받아 오지 않는다. */
export function ContractCombobox({ excludeContractId, ...props }: ContractComboboxProps) {
  return (
    <EntityCombobox<ContractCandidate>
      {...props}
      noun="계약"
      moreGuide="주소의 다른 부분이나 동·호수 중 한쪽만 입력해 좁혀 보세요."
      placeholder="매물 주소로 찾기"
      search={(keyword, signal, page) =>
        searchContractsByAddress(keyword, signal, excludeContractId, page)
      }
      toChoice={contractChoice}
    />
  );
}
