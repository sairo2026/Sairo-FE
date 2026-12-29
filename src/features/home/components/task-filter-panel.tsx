"use client";

import { useState } from "react";
import { DateTimeField } from "@/shared/components/ui/date-time-field";
import { FilterPanel } from "@/shared/components/ui/filter-panel";
import { SelectField } from "@/shared/components/ui/select-field";
import { TextField } from "@/shared/components/ui/text-field";
import { TASK_SOURCE_LABEL } from "../model/labels";
import {
  EMPTY_TASK_FILTER,
  TASK_SORT_OPTIONS,
  countTaskFilter,
  taskFilterError,
} from "../model/task-filter";
import type { TaskFilterValues } from "../model/task-filter";

/** 구분·제목·예정일로 업무를 거르고 예정일 순서를 바꾼다. */
export function TaskFilterPanel({
  applied,
  hidesContracts,
  onApply,
}: {
  applied: TaskFilterValues;
  /** 계약 자동 업무를 볼 수 없는 역할이면 그 구분을 보이지 않는다. */
  hidesContracts: boolean;
  onApply: (values: TaskFilterValues) => void;
}) {
  const [draft, setDraft] = useState(applied);
  const [error, setError] = useState<string>();
  const set = (key: keyof TaskFilterValues) => (value: string) =>
    setDraft((current) => ({ ...current, [key]: value }));
  return (
    <FilterPanel
      appliedCount={countTaskFilter(applied)}
      error={error}
      onApply={() => {
        const problem = taskFilterError(draft);
        setError(problem);
        if (!problem) onApply({ ...draft, q: draft.q.trim() });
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
            .filter(([value]) => !hidesContracts || !value.startsWith("CONTRACT"))
            .map(([value, label]) => ({ value, label })),
        ]}
        onValueChange={set("source")}
      />
      <TextField
        label="업무 검색"
        placeholder="제목 일부"
        maxLength={100}
        value={draft.q}
        onValueChange={set("q")}
      />
      <SelectField
        label="순서"
        value={draft.sort}
        options={TASK_SORT_OPTIONS.map((item) => ({ ...item }))}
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
