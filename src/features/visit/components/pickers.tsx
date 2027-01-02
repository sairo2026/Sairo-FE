"use client";

import Link from "next/link";
import {
  CUSTOMER_SEARCH_AGAIN,
  CustomerCombobox,
  customerChoice,
} from "@/features/customer/components/customer-combobox";
import { FieldLabel } from "@/shared/components/ui/field-label";
import { Badge } from "@/shared/components/ui/badge";
import { EntityMultiCombobox } from "@/shared/components/ui/entity-multi-combobox";
import { useOptionalOfficeAccess } from "@/shared/session/office-access-context";
import type {
  MultiChoiceOption,
  MultiChosenItem,
} from "@/shared/components/ui/entity-multi-combobox";
import { searchVisitCandidates } from "../api/candidate-search";
import type { VisitCandidate } from "../api/candidate-search";

const EMPTY_LINK_CLASS = "font-semibold text-primary clickable-link";
/** 목록 한 줄 안에 들어가는 사무소 이름 배지. 기본 배지보다 낮고 좁다. */
const OFFICE_BADGE_CLASS = "h-7 min-w-0 px-2.5";

export type CandidateChoice = {
  propertyId: number;
  name: string;
  officeName?: string;
  address?: string;
};

export type PickedCustomer = {
  customerId: number;
  name: string;
  /** 같은 이름을 구분하는 보조 문구(연락처 끝자리). 사전 선택에는 없다. */
  description?: string;
};

export function CustomerPicker({
  value,
  onChange,
  onClear,
  error,
  titleClassName,
}: {
  value: PickedCustomer | null;
  onChange: (customer: PickedCustomer) => void;
  /** 고른 고객을 해제했을 때. */
  onClear: () => void;
  error?: string;
  /** 카드 제목처럼 보이게 할 때 제목 글자 규격을 덧입힌다. 지정하지 않으면 기존 라벨 규격이다. */
  titleClassName?: string;
}) {
  // 미납으로 읽기만 가능한 상태에서는 새 고객 등록으로 이어지는 링크를 두지 않는다.
  const readOnly = useOptionalOfficeAccess()?.isReadOnly ?? false;
  return (
    <fieldset className="min-w-0 flex flex-col gap-3">
      <FieldLabel as="legend" className={titleClassName}>
        고객 선택
      </FieldLabel>
      <CustomerCombobox
        label="고객 검색"
        placeholder="이름이나 연락처를 입력해 주세요."
        hint="두 글자 이상 입력하면 등록된 고객 중에서 찾습니다."
        value={
          value
            ? { id: String(value.customerId), label: value.name, description: value.description }
            : null
        }
        onSelect={(customer) =>
          onChange({
            customerId: customer.customerId,
            name: customer.name,
            description: customerChoice(customer).description,
          })
        }
        onClear={onClear}
        error={error}
        emptyGuide={`${CUSTOMER_SEARCH_AGAIN} 등록한 적이 없는 고객만 새로 등록해 주세요.`}
      />
      {readOnly ? null : (
        <p className="flex flex-wrap gap-x-3 gap-y-1 text-caption text-ink-2">
          <span>찾는 고객이 없나요?</span>
          <Link
            href="/customers"
            className={EMPTY_LINK_CLASS}
            target="_blank"
            rel="noopener noreferrer"
          >
            고객 목록에서 확인
          </Link>
          <Link href="/customers/new" className={EMPTY_LINK_CLASS}>
            고객 등록하기
          </Link>
        </p>
      )}
    </fieldset>
  );
}

function candidateOption(
  item: VisitCandidate,
  { checked, isAdded, isFull }: { checked: boolean; isAdded: boolean; isFull: boolean },
): MultiChoiceOption {
  return {
    id: String(item.propertyId),
    label: item.name,
    selected: checked || isAdded,
    disabled: isAdded || (!checked && isFull),
    description: (
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {item.source === "grant" ? (
          <>
            <span>허용받은 매물</span>
            <Badge tone="teal" className={OFFICE_BADGE_CLASS}>
              {item.officeName}
            </Badge>
          </>
        ) : (
          <span>우리 사무소 매물</span>
        )}
        {isAdded ? <span className="font-semibold">이미 담김</span> : null}
        <span>{item.address}</span>
      </span>
    ),
  };
}

export function CandidatePicker({
  selected,
  onToggle,
  max,
  excludedIds = [],
  error,
  titleClassName,
  inlineList,
}: {
  selected: CandidateChoice[];
  onToggle: (choice: CandidateChoice) => void;
  max: number;
  excludedIds?: number[];
  error?: string;
  /** 카드 제목처럼 보이게 할 때 제목 글자 규격을 덧입힌다. 지정하지 않으면 기존 라벨 규격이다. */
  titleClassName?: string;
  /** 스크롤되는 모달 안처럼 겹쳐 뜨는 목록이 잘리는 곳에서는 후보 목록을 흐름 안에 둔다. */
  inlineList?: boolean;
}) {
  const readOnly = useOptionalOfficeAccess()?.isReadOnly ?? false;
  const isFull = selected.length >= max;
  const chosen: MultiChosenItem[] = selected.map((item) => ({
    id: String(item.propertyId),
    label: item.name,
    badge: item.officeName ? (
      <Badge tone="teal" className={OFFICE_BADGE_CLASS}>
        {item.officeName}
      </Badge>
    ) : undefined,
    description: item.address,
  }));

  return (
    <fieldset className="min-w-0 flex flex-col gap-3">
      <FieldLabel as="legend" className={titleClassName}>
        후보 매물 선택 ({selected.length}/{max})
      </FieldLabel>
      <p className="text-caption text-ink-2">
        자기 사무소 매물과 허용받은 매물을 합쳐 {max}개까지 고를 수 있습니다. 활성 등록된 매물만
        선택할 수 있고, 신청 권한이 없는 매물은 고를 수 없습니다.
      </p>
      <EntityMultiCombobox<VisitCandidate>
        label="매물 검색"
        noun="매물"
        placeholder="매물 이름을 입력해 주세요."
        hint="두 글자 이상 입력하면 우리 사무소 매물과 허용받은 매물을 함께 찾습니다. 허용받은 매물은 이름으로만 찾을 수 있습니다."
        selected={chosen}
        selectedListLabel="선택한 후보 매물"
        removeLabel={(item) => `${item.label} 선택 해제`}
        search={searchVisitCandidates}
        toOption={(item) =>
          candidateOption(item, {
            checked: selected.some((choice) => choice.propertyId === item.propertyId),
            isAdded: excludedIds.includes(item.propertyId),
            isFull,
          })
        }
        onToggle={(item) =>
          onToggle({
            propertyId: item.propertyId,
            name: item.name,
            officeName: item.officeName,
            address: item.address,
          })
        }
        onRemove={(id) => {
          const target = selected.find((item) => String(item.propertyId) === id);
          if (target) onToggle(target);
        }}
        emptyGuide="임시저장 매물은 후보에서 제외됩니다. 매물 목록에서 주소와 담당자를 확인하고 활성 등록해 주세요. 이미 가져왔거나 등록한 매물을 다시 등록하면 중복됩니다."
        listNotice={isFull ? `후보는 최대 ${max}개까지 고를 수 있습니다.` : undefined}
        listPosition={inlineList ? "inline" : "popover"}
        error={error}
      />
      {readOnly ? null : (
        <p className="flex flex-wrap gap-x-3 gap-y-1 text-caption text-ink-2">
          <span>찾는 매물이 없나요?</span>
          <Link
            href="/properties"
            className={EMPTY_LINK_CLASS}
            target="_blank"
            rel="noopener noreferrer"
          >
            매물 목록에서 확인
          </Link>
          <Link href="/properties/new" className={EMPTY_LINK_CLASS}>
            매물 등록하기
          </Link>
        </p>
      )}
    </fieldset>
  );
}
