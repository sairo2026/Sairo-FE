"use client";

import { useState } from "react";
import type { ReactNode } from "react";
import { Button } from "@/shared/components/ui/button";
import { Combobox } from "@/shared/components/ui/combobox";
import type { ComboboxOption } from "@/shared/components/ui/combobox";
import {
  describeEntitySearchStatus,
  highlightTerm,
  SearchPages,
} from "@/shared/components/ui/entity-combobox";
import { useEntitySearch } from "@/shared/hooks/use-entity-search";
import type { EntitySearchPage } from "@/shared/hooks/use-entity-search";

/** 검색 결과 한 줄. 고른 여부와 고를 수 없는 이유는 호출한 쪽이 선택 상태를 보고 정한다. */
export type MultiChoiceOption = {
  /** 결과 안에서 유일한 값. */
  id: string;
  label: string;
  /** 같은 이름을 구분하는 보조 줄(주소, 출처 등). 글자이면 검색어를 강조한다. */
  description?: ReactNode;
  selected?: boolean;
  disabled?: boolean;
};

/** 지금까지 고른 항목. 검색 결과와 따로 호출한 쪽이 쥐고 있어 새 검색 중에도 사라지지 않는다. */
export type MultiChosenItem = {
  id: string;
  label: string;
  /** 이름 옆의 짧은 표식(출처 배지 등). */
  badge?: ReactNode;
  description?: ReactNode;
};

export type EntityMultiComboboxProps<T> = {
  label: string;
  /** 문구에 쓰는 대상 이름. 예: "매물" */
  noun: string;
  selected: readonly MultiChosenItem[];
  /** 검색 결과의 항목을 골랐을 때(고른 항목을 다시 고르면 해제로 쓸 수 있다). 서버가 준 원본 항목을 돌려준다. */
  onToggle: (item: T) => void;
  /** 고른 항목 줄의 해제 버튼을 눌렀을 때. */
  onRemove: (id: string) => void;
  search: (keyword: string, signal: AbortSignal, page: number) => Promise<EntitySearchPage<T>>;
  toOption: (item: T) => MultiChoiceOption;
  /** 고른 항목 목록의 이름. */
  selectedListLabel: string;
  /** 해제 버튼의 스크린리더 이름. */
  removeLabel: (item: MultiChosenItem) => string;
  placeholder?: string;
  hint?: string;
  error?: string;
  disabled?: boolean;
  /** 검색을 쓸 수 없는 조건. false면 서버에 묻지 않는다. */
  enabled?: boolean;
  emptyGuide?: string;
  maxLength?: number;
  /** 후보 목록 아래에 덧붙일 안내(한도에 도달함 등). */
  listNotice?: ReactNode;
  listPosition?: "popover" | "inline";
};

/** 후보가 한도를 넘을 때의 안내. */
export const MORE_RESULTS_NOTICE = "더 많은 결과가 있습니다. 검색어를 더 입력해 주세요.";

/**
 * 입력하는 동안 서버에서 찾아 여러 개를 고르는 콤보박스. 항목을 골라도 목록과 입력어가 남아 같은 검색에서 이어서
 * 고를 수 있고, 고른 항목은 입력칸 아래 목록에 남아 새 검색이나 실패와 관계없이 유지되며 하나씩 해제할 수 있다.
 * 검색 상태·오류·재시도는 단일 선택(EntityCombobox)과 같은 문구와 동작을 쓴다.
 */
export function EntityMultiCombobox<T>({
  label,
  noun,
  selected,
  onToggle,
  onRemove,
  search,
  toOption,
  selectedListLabel,
  removeLabel,
  placeholder,
  hint,
  error,
  disabled,
  enabled = true,
  emptyGuide,
  maxLength = 100,
  listNotice,
  listPosition,
}: EntityMultiComboboxProps<T>) {
  const [text, setText] = useState("");
  const [composing, setComposing] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const result = useEntitySearch<T>({
    query: text,
    search,
    enabled: enabled && !disabled,
    paused: composing,
  });
  const term = text.trim();

  const choices = result.items.map((item) => ({ item, option: toOption(item) }));
  const options: ComboboxOption[] = choices.map(({ option }) => ({
    id: option.id,
    label: option.label,
    labelContent: highlightTerm(option.label, term),
    description:
      typeof option.description === "string"
        ? highlightTerm(option.description, term)
        : option.description,
    selected: option.selected,
    disabled: option.disabled,
  }));

  function focusInput() {
    root?.querySelector<HTMLInputElement>('input[role="combobox"]')?.focus();
  }

  // 다시 시도 버튼은 누르면 사라지므로(로딩 안내로 바뀜) 키보드 초점이 버려지지 않게 검색 입력으로 되돌린다.
  function retrySearch() {
    result.retry();
    focusInput();
  }

  const view = describeEntitySearchStatus(result, { noun, emptyGuide, onRetry: retrySearch });
  let statusContent = view.statusContent;
  const statusAction = view.statusAction;
  let liveMessage = view.liveMessage;

  // 일부 출처만 찾은 경우. 받은 후보는 그대로 쓰되 완전하지 않다는 것과 다시 찾는 길을 알린다.
  const partialNotice = result.status === "success" ? result.notice : undefined;
  const partialRetry = (
    <button
      type="button"
      className="ml-1 font-semibold underline hover:text-primary active:text-primary-pressed"
      onClick={retrySearch}
    >
      다시 시도
    </button>
  );
  if (partialNotice) {
    liveMessage = `${liveMessage} ${partialNotice}`.trim();
    if (result.items.length === 0) {
      statusContent = (
        <>
          {liveMessage}
          {partialRetry}
        </>
      );
    }
  }

  const footerParts: ReactNode[] = [];
  if (partialNotice && result.items.length > 0) {
    footerParts.push(
      <span key="partial">
        {partialNotice}
        {partialRetry}
      </span>,
    );
  }
  if (result.status === "success" && result.hasMore) {
    footerParts.push(<span key="more">{MORE_RESULTS_NOTICE}</span>);
  }
  if (result.pageIndex || result.hasMore)
    footerParts.push(<SearchPages key="pages" result={result} root={root} />);
  if (listNotice) footerParts.push(<span key="extra">{listNotice}</span>);
  const listFooter =
    footerParts.length === 0 ? undefined : (
      <span className="flex flex-col gap-1">{footerParts}</span>
    );

  return (
    <div ref={setRoot} className="flex min-w-0 flex-col gap-3">
      <Combobox
        label={label}
        value={text}
        onValueChange={setText}
        onComposingChange={setComposing}
        options={options}
        listLabel={`${noun} 후보`}
        listFooter={listFooter}
        multiple
        listPosition={listPosition}
        onSelect={(option) => {
          const picked = choices.find(({ option: candidate }) => candidate.id === option.id);
          if (!picked) return;
          setAnnouncement(
            picked.option.selected
              ? `${picked.option.label} 선택을 해제했습니다.`
              : `${picked.option.label}을(를) 선택했습니다.`,
          );
          onToggle(picked.item);
        }}
        statusContent={statusContent}
        statusAction={
          result.status === "success" && !result.items.length ? (
            <SearchPages result={result} root={root} />
          ) : (
            statusAction
          )
        }
        liveMessage={liveMessage}
        error={error}
        hint={hint}
        placeholder={placeholder}
        maxLength={maxLength}
        disabled={disabled}
        aria-busy={result.status === "waiting" || result.status === "loading" ? true : undefined}
      />
      <span role="status" className="sr-only">
        {announcement}
      </span>
      {selected.length > 0 ? (
        <ul aria-label={selectedListLabel} className="flex flex-col gap-2">
          {selected.map((item) => (
            <li
              key={item.id}
              className="flex min-h-11 items-center justify-between gap-3 rounded-control border border-line bg-surface pl-4 pr-1"
            >
              <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 break-words py-2 text-body text-ink">
                <span className="font-semibold">{item.label}</span>
                {item.badge}
                {item.description ? (
                  <span className="text-caption text-ink-2">{item.description}</span>
                ) : null}
              </p>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="min-h-11 min-w-11 shrink-0"
                disabled={disabled}
                aria-label={removeLabel(item)}
                onClick={() => {
                  setAnnouncement(`${item.label} 선택을 해제했습니다.`);
                  onRemove(item.id);
                  focusInput();
                }}
              >
                해제
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
