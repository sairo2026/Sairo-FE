import { TASK_SOURCE_LABEL } from "./labels";

/** 업무 목록의 상세 조건. 빈 값은 조건 없음이다. 제목·메모 검색은 목록 위의 검색창에서 한다. */
export type TaskFilterValues = {
  source: string;
  dueFrom: string;
  dueTo: string;
  sort: string;
};

export const EMPTY_TASK_FILTER: TaskFilterValues = {
  source: "",
  dueFrom: "",
  dueTo: "",
  sort: "",
};

export const TASK_SORT_OPTIONS = [
  { value: "", label: "예정일 빠른 순" },
  { value: "dueDate,desc", label: "예정일 늦은 순" },
  { value: "importance,desc", label: "중요도 높은 순" },
] as const;

/**
 * 중요도를 주는 서버(taskImportance)에서만 쓰는 순서. 업무가 많은 사무소에서 느려지는 조합은 서버가 400으로
 * 거절하므로 미완료에서만 쓰고, 개인 업무나 배정 업무만 볼 때는 쓰지 않는다.
 */
export const IMPORTANCE_SORT = "importance,desc";

export function allowsImportanceSort(status: string, view: string): boolean {
  return status === "TODO" && view !== "PERSONAL" && view !== "ASSIGNED";
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** 달력에 있는 날짜인지. 2월 31일을 3월로 넘겨 읽는 해석기가 있어 되돌린 값까지 견준다. */
function isCalendarDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(value);
}

/** 계약에서 자동으로 만든 업무의 구분인지. 중개보조원은 볼 수 없다. */
export function isContractSource(source: string): boolean {
  return source.startsWith("CONTRACT");
}

/**
 * 주소에서 되살린 값을 요청 전에 확인한다. 쓸 수 없는 값은 고쳐 쓰지 않고 빼며, 무엇을 뺐는지 dropped로 알린다.
 */
export function readTaskFilter(
  values: TaskFilterValues,
  hidesContracts: boolean,
): { values: TaskFilterValues; dropped: readonly string[] } {
  const dropped: string[] = [];
  const keep = (value: string, isAllowed: boolean, label: string) => {
    if (value === "" || isAllowed) return value;
    dropped.push(label);
    return "";
  };
  const known = keep(values.source, Object.hasOwn(TASK_SOURCE_LABEL, values.source), "구분");
  const source = keep(
    known,
    !(hidesContracts && isContractSource(known)),
    "구분(이 계정에서 볼 수 없는 계약 업무)",
  );
  const sort = keep(
    values.sort,
    TASK_SORT_OPTIONS.some((item) => item.value === values.sort),
    "순서",
  );
  let dueFrom = keep(values.dueFrom, isCalendarDate(values.dueFrom), "예정일 시작(없는 날짜)");
  let dueTo = keep(values.dueTo, isCalendarDate(values.dueTo), "예정일 끝(없는 날짜)");
  if (dueFrom && dueTo && dueFrom > dueTo) {
    dropped.push("예정일 범위(끝 날짜가 시작 날짜보다 빠름)");
    dueFrom = "";
    dueTo = "";
  }
  return { values: { source, dueFrom, dueTo, sort }, dropped };
}

export function countTaskFilter({ source, dueFrom, dueTo, sort }: TaskFilterValues): number {
  return [source, dueFrom || dueTo, sort].filter((value) => value !== "").length;
}

/** 적용하기 전에 고칠 점. 없으면 undefined. */
export function taskFilterError({ dueFrom, dueTo }: TaskFilterValues): string | undefined {
  return dueFrom && dueTo && dueFrom > dueTo
    ? "예정일의 끝 날짜를 시작 날짜와 같거나 뒤로 골라 주세요."
    : undefined;
}
