import { TASK_SOURCE_LABEL } from "./labels";

/** 업무 목록의 상세 조건. 빈 값은 조건 없음이다. */
export type TaskFilterValues = {
  source: string;
  q: string;
  dueFrom: string;
  dueTo: string;
  sort: string;
};

export const EMPTY_TASK_FILTER: TaskFilterValues = {
  source: "",
  q: "",
  dueFrom: "",
  dueTo: "",
  sort: "",
};

export const TASK_SORT_OPTIONS = [
  { value: "", label: "예정일 빠른 순" },
  { value: "dueDate,desc", label: "예정일 늦은 순" },
] as const;

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** 주소에서 되살린 값을 확인한다. 허용하지 않는 값은 조건 없음으로 둔다. */
export function readTaskFilter(values: TaskFilterValues): TaskFilterValues {
  const date = (value: string) =>
    DATE_PATTERN.test(value) && !Number.isNaN(Date.parse(value)) ? value : "";
  return {
    source: Object.hasOwn(TASK_SOURCE_LABEL, values.source) ? values.source : "",
    q: values.q,
    dueFrom: date(values.dueFrom),
    dueTo: date(values.dueTo),
    sort: TASK_SORT_OPTIONS.some((item) => item.value === values.sort) ? values.sort : "",
  };
}

export function countTaskFilter({ source, q, dueFrom, dueTo, sort }: TaskFilterValues): number {
  return [source, q, dueFrom || dueTo, sort].filter((value) => value !== "").length;
}

/** 적용하기 전에 고칠 점. 없으면 undefined. */
export function taskFilterError({ dueFrom, dueTo }: TaskFilterValues): string | undefined {
  return dueFrom && dueTo && dueFrom > dueTo
    ? "예정일의 끝 날짜를 시작 날짜와 같거나 뒤로 골라 주세요."
    : undefined;
}
