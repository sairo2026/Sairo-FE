"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent } from "react";
import {
  completeTerm,
  ENTITY_SEARCH_DEBOUNCE_MS,
  ENTITY_SEARCH_MIN_LENGTH,
  submittedTerm,
} from "@/shared/hooks/use-entity-search";

export type SearchFieldProps = {
  label?: string;
  placeholder?: string;
  value: string;
  onValueChange: (value: string) => void;
  /** 부모는 `submittedTerm`으로 다듬은 말로 찾는다. */
  onSearch: () => void;
  /**
   * 주면 두 글자 이상 입력하고 잠시 멈췄을 때 그 검색어로, 모두 지우면 바로 빈 값으로 부른다.
   * 찾던 검색어를 한 글자만 남기고 지우면 잠시 뒤 빈 값으로 불러, 입력칸과 다른 검색어가 계속 적용되지 않게 한다.
   * 이미 적용한 검색어와 같은 값으로도 부를 수 있으므로 부모가 비교한다.
   */
  onAutoSearch?: (value: string) => void;
};

/** 목록 화면 공통 검색창. 검색어 원문은 URL에 넣지 않으므로 부모가 상태로만 다룬다. */
export function SearchField({
  label = "검색",
  placeholder = "검색어를 입력해 주세요.",
  value,
  onValueChange,
  onSearch,
  onAutoSearch,
}: SearchFieldProps) {
  const id = useId();
  const autoSearch = useRef(onAutoSearch);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const typed = useRef(value);
  /** 조합이 끝나면 찾아야 하는 값. 조합 중 이미 예약한 값은 다시 예약하지 않는다. */
  const awaiting = useRef<string | null>(null);
  /** 목록이 검색어로 좁혀져 있을 수 있는지. 처음부터 한 글자만 쓴 때에는 풀 조건이 없어 부르지 않는다. */
  const isNarrowed = useRef(value.trim() !== "");
  /** 검색 버튼이나 Enter로 찾은 말. 한 글자도 이렇게는 찾을 수 있어, 찾은 뒤에는 안내를 거둔다. */
  const [submitted, setSubmitted] = useState(submittedTerm(value).trim());
  const shown = submittedTerm(value).trim();
  const needsSubmit =
    onAutoSearch !== undefined &&
    shown !== "" &&
    shown.length < ENTITY_SEARCH_MIN_LENGTH &&
    shown !== submitted;

  useEffect(() => {
    autoSearch.current = onAutoSearch;
  });
  useEffect(() => {
    // 초기화 버튼처럼 입력칸 밖에서 값을 바꾸면 앞서 예약한 검색을 하지 않는다.
    if (typed.current === value) return;
    typed.current = value;
    isNarrowed.current = value.trim() !== "";
    awaiting.current = null;
    clearTimeout(timer.current);
  }, [value]);
  useEffect(() => () => clearTimeout(timer.current), []);

  function schedule(next: string, isComposing: boolean) {
    clearTimeout(timer.current);
    awaiting.current = null;
    if (!onAutoSearch) return;
    const term = next.trim();
    if (term === "") {
      isNarrowed.current = false;
      onAutoSearch("");
      return;
    }
    // "국민ㄷ"처럼 쓰는 중이면 완성된 "국민"으로 찾는다. 완성된 말이 아직 짧으면 글자가 끝나기를 기다린다.
    const complete = completeTerm(next);
    const isPartial = complete !== term;
    const isShort = complete.length < ENTITY_SEARCH_MIN_LENGTH;
    if (isComposing && isPartial && isShort) {
      awaiting.current = next;
      return;
    }
    if (isShort && !isNarrowed.current) return;
    timer.current = setTimeout(() => {
      isNarrowed.current = !isShort;
      autoSearch.current?.(isShort ? "" : isPartial ? complete : next);
    }, ENTITY_SEARCH_DEBOUNCE_MS);
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    clearTimeout(timer.current);
    awaiting.current = null;
    isNarrowed.current = value.trim() !== "";
    setSubmitted(submittedTerm(value).trim());
    onSearch();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    // 한글 조합을 끝내는 Enter는 검색으로 치지 않는다. 일부 브라우저는 이 입력에도 폼을 제출한다.
    if (event.key === "Enter" && event.nativeEvent.isComposing) event.preventDefault();
  }

  const form = (
    <form
      role="search"
      onSubmit={handleSubmit}
      className="flex h-[58px] items-center gap-4 rounded-control border border-control bg-white px-5 focus-within:border-primary max-sm:gap-2 max-sm:px-3 lg:h-12 lg:gap-2 lg:px-4"
    >
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <input
        id={id}
        type="search"
        value={value}
        placeholder={placeholder}
        maxLength={100}
        aria-describedby={needsSubmit ? `${id}-hint` : undefined}
        onChange={(event) => {
          const next = event.target.value;
          typed.current = next;
          setSubmitted("");
          onValueChange(next);
          const native = event.nativeEvent;
          schedule(next, "isComposing" in native && native.isComposing === true);
        }}
        onKeyDown={handleKeyDown}
        onCompositionEnd={() => {
          if (awaiting.current !== null) schedule(awaiting.current, false);
        }}
        className="min-w-0 flex-1 self-stretch bg-transparent text-body font-medium text-ink outline-none placeholder:font-normal placeholder:text-muted"
      />
      <button
        type="submit"
        className="h-9 w-14 shrink-0 rounded-small bg-primary text-caption font-semibold text-white hover:bg-primary-hover"
      >
        검색
      </button>
    </form>
  );
  if (!onAutoSearch) return form;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {form}
      {needsSubmit ? (
        <p id={`${id}-hint`} role="status" className="text-caption text-ink-2">
          두 글자부터 자동으로 찾습니다. 한 글자로 찾으려면 검색을 눌러 주세요.
        </p>
      ) : null}
    </div>
  );
}
