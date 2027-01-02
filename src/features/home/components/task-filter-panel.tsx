"use client";

import { useState } from "react";
import { DateTimeField } from "@/shared/components/ui/date-time-field";
import { FilterPanel } from "@/shared/components/ui/filter-panel";
import { SelectField } from "@/shared/components/ui/select-field";
import { TASK_SOURCE_LABEL } from "../model/labels";
import {
  EMPTY_TASK_FILTER,
  IMPORTANCE_SORT,
  TASK_SORT_OPTIONS,
  countTaskFilter,
  isContractSource,
  taskFilterError,
} from "../model/task-filter";
import type { TaskFilterValues } from "../model/task-filter";

/** 구분·예정일로 업무를 거르고 예정일 순서를 바꾼다. */
export function TaskFilterPanel({
  applied,
  hidesContracts,
  allowsImportanceSort,
  onApply,
}: {
  applied: TaskFilterValues;
  /** 계약 자동 업무를 볼 수 없는 역할이면 그 구분을 보이지 않는다. */
  hidesContracts: boolean;
  /** 중요도를 주는 서버에서 미완료 업무를 볼 때만 참이다. 아니면 중요도 순서를 보이지 않는다. */
  allowsImportanceSort: boolean;
  onApply: (values: TaskFilterValues) => void;
}) {
  const [draft, setDraft] = useState(applied);
  const [error, setError] = useState<string>();
  // 고른 뒤 상태를 바꿔 선택지에서 사라진 순서는 적용하지도 않는다.
  const sort = draft.sort === IMPORTANCE_SORT && !allowsImportanceSort ? "" : draft.sort;
  const set = (key: keyof TaskFilterValues) => (value: string) =>
    setDraft((current) => ({ ...current, [key]: value }));
  return (
    <FilterPanel
      appliedCount={countTaskFilter(applied)}
      error={error}
      onApply={() => {
        const problem = taskFilterError(draft);
        setError(problem);
        if (!problem) onApply({ ...draft, sort });
      }}
      onClear={() => {
        setDraft(EMPTY_TASK_FILTER);
        setError(undefined);
        onApply(EMPTY_TASK_FILTER);
      }}
    >
      <SelectField
        label="구분"
        value={draft.source}
        options={[
          { value: "", label: "전체" },
          ...Object.entries(TASK_SOURCE_LABEL)
            .filter(([value]) => !hidesContracts || !isContractSource(value))
            .map(([value, label]) => ({ value, label })),
        ]}
        onValueChange={set("source")}
      />
      <SelectField
        label="순서"
        value={sort}
        options={TASK_SORT_OPTIONS.filter(
          (item) => allowsImportanceSort || item.value !== IMPORTANCE_SORT,
        ).map((item) => ({ ...item }))}
        onValueChange={set("sort")}
      />
      <DateTimeField
        kind="date"
        label="예정일 시작"
        value={draft.dueFrom}
        onValueChange={set("dueFrom")}
      />
      <DateTimeField
        kind="date"
        label="예정일 끝"
        value={draft.dueTo}
        onValueChange={set("dueTo")}
      />
    </FilterPanel>
  );
}
