"use client";

import { useState } from "react";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { FilterPanel } from "@/shared/components/ui/filter-panel";
import { MemberSelectField } from "@/shared/components/ui/member-select-field";
import { SelectField } from "@/shared/components/ui/select-field";
import { TextField } from "@/shared/components/ui/text-field";
import { useApprovedMembers } from "@/shared/session/assignable-members";
import { usePropertyCategoryOptions } from "../hooks/customer-queries";
import {
  EMPTY_CUSTOMER_FILTER,
  countCustomerFilter,
  customerFilterError,
} from "../model/customer-filter";
import type { CustomerFilterValues } from "../model/customer-filter";
import { DEAL_TYPES, DEAL_TYPE_LABEL } from "../model/labels";

/** 서버가 예산을 비교하는 기준 */
const BUDGET_HINT: Record<string, string> = {
  SALE: "매매가 기준입니다.",
  JEONSE: "보증금 기준입니다.",
  MONTHLY: "보증금 기준이며 월세액은 비교하지 않습니다.",
};

/** 담당자와 희망 조건으로 고객을 거른다. */
export function CustomerFilterPanel({
  applied,
  onApply,
}: {
  applied: CustomerFilterValues;
  onApply: (values: CustomerFilterValues) => void;
}) {
  const [draft, setDraft] = useState(applied);
  const [error, setError] = useState<string>();
  return (
    <FilterPanel
      appliedCount={countCustomerFilter(applied)}
      error={error}
      onApply={() => {
        const problem = customerFilterError(draft);
        setError(problem);
        if (!problem) onApply({ ...draft, region: draft.region.trim() });
      }}
      onClear={() => {
        setDraft(EMPTY_CUSTOMER_FILTER);
        setError(undefined);
        onApply(EMPTY_CUSTOMER_FILTER);
      }}
    >
      <CustomerFilterFields values={draft} onChange={setDraft} />
    </FilterPanel>
  );
}

function CustomerFilterFields({
  values,
  onChange,
}: {
  values: CustomerFilterValues;
  onChange: (values: CustomerFilterValues) => void;
}) {
  const members = useApprovedMembers();
  const categories = usePropertyCategoryOptions();
  const set = (key: keyof CustomerFilterValues) => (value: string) =>
    onChange({ ...values, [key]: value });
  const budgetLabel = values.dealType === "SALE" ? "매매가" : "보증금";
  return (
    <>
      <MemberSelectField
        searchableMembers={members.data ?? []}
        label="담당자"
        value={values.manager}
        options={withSelected(
          [
            { value: "", label: "전체 담당자" },
            ...(members.data ?? []).map((item) => ({
              value: String(item.membershipId),
              label: item.displayName,
            })),
          ],
          values.manager,
          "선택한 담당자",
        )}
        onValueChange={set("manager")}
      />
      <SelectField
        label="희망 거래유형"
        value={values.dealType}
        options={[
          { value: "", label: "전체" },
          ...DEAL_TYPES.map((value) => ({ value, label: DEAL_TYPE_LABEL[value] })),
        ]}
        onValueChange={(dealType) =>
          onChange({
            ...values,
            dealType,
            ...(dealType === "" ? { budgetMin: "", budgetMax: "" } : {}),
          })
        }
      />
      <SelectField
        label="희망 매물 종류"
        value={values.category}
        options={withSelected(
          [
            { value: "", label: "전체" },
            ...(categories.data?.items ?? [])
              .filter((item) => item.active)
              .map((item) => ({ value: String(item.categoryId), label: item.name })),
          ],
          values.category,
          "선택한 종류",
        )}
        onValueChange={set("category")}
      />
      <TextField
        label="희망 지역"
        placeholder="지역 이름 일부"
        value={values.region}
        onValueChange={set("region")}
      />
      <TextField
        kind="number"
        label={`최소 ${budgetLabel}`}
        unit="만원"
        value={values.budgetMin}
        disabled={values.dealType === ""}
        hint={BUDGET_HINT[values.dealType] ?? "거래유형을 고르면 입력할 수 있습니다."}
        onValueChange={set("budgetMin")}
      />
      <TextField
        kind="number"
        label={`최대 ${budgetLabel}`}
        unit="만원"
        value={values.budgetMax}
        disabled={values.dealType === ""}
        onValueChange={set("budgetMax")}
      />
      {members.isError || categories.isError ? (
        <div className="sm:col-span-2 lg:col-span-3">
          <FormAlert>
            담당자나 매물 종류 선택지를 불러오지 못했습니다.{" "}
            <button
              type="button"
              className="underline clickable-link"
              onClick={() => {
                if (members.isError) void members.refetch();
                if (categories.isError) void categories.refetch();
              }}
            >
              다시 불러오기
            </button>
          </FormAlert>
        </div>
      ) : null}
    </>
  );
}

/** 선택지를 받기 전이거나 없어진 값이어도 고른 값이 선택칸에서 사라지지 않게 한다. */
function withSelected(
  options: { value: string; label: string }[],
  selected: string,
  label: string,
) {
  return options.some((item) => item.value === selected)
    ? options
    : [...options, { value: selected, label }];
}
