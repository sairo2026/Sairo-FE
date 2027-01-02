"use client";

import { customerChoice, searchCustomers } from "@/features/customer/components/customer-combobox";
import type { CustomerCandidate } from "@/features/customer/components/customer-combobox";
import { Badge } from "@/shared/components/ui/badge";
import { EntityMultiCombobox } from "@/shared/components/ui/entity-multi-combobox";
import type { PickedCustomer } from "./pickers";

/** 직접 기록한 방문의 고객 고르기. 대표 고객이 아직 없으면 첫 번째로 고른 고객이 대표가 된다. */
export function DirectRecordCustomers({
  picked,
  max,
  excludedIds = [],
  hasRepresentative = false,
  disabled,
  onChange,
}: {
  picked: PickedCustomer[];
  max: number;
  excludedIds?: number[];
  hasRepresentative?: boolean;
  disabled?: boolean;
  onChange: (next: PickedCustomer[]) => void;
}) {
  const isPicked = (id: number) => picked.some((item) => item.customerId === id);
  return (
    <EntityMultiCombobox<CustomerCandidate>
      label="고객 검색"
      noun="고객"
      placeholder="이름이나 연락처를 입력해 주세요."
      hint={`두 글자 이상 입력하면 등록된 고객 중에서 찾습니다. ${max}명까지 고를 수 있습니다.`}
      selectedListLabel="함께 방문한 고객"
      disabled={disabled}
      selected={picked.map((item, index) => ({
        id: String(item.customerId),
        label: item.name,
        description: item.description,
        badge:
          index === 0 && !hasRepresentative ? (
            <Badge tone="blue" statusGroup={null}>
              대표 고객
            </Badge>
          ) : undefined,
      }))}
      removeLabel={(item) => `${item.label} 선택 해제`}
      search={searchCustomers}
      toOption={(item) => {
        const isAdded = excludedIds.includes(item.customerId);
        const selected = isPicked(item.customerId);
        return {
          ...customerChoice(item),
          selected: selected || isAdded,
          disabled: isAdded || (!selected && picked.length >= max),
        };
      }}
      onToggle={(item) =>
        onChange(
          isPicked(item.customerId)
            ? picked.filter((other) => other.customerId !== item.customerId)
            : [
                ...picked,
                {
                  customerId: item.customerId,
                  name: item.name,
                  description: customerChoice(item).description,
                },
              ],
        )
      }
      onRemove={(id) => onChange(picked.filter((item) => String(item.customerId) !== id))}
      listNotice={picked.length >= max ? `고객은 ${max}명까지 고를 수 있습니다.` : undefined}
    />
  );
}
