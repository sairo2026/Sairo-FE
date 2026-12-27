"use client";

import { useState } from "react";
import type { ReactNode } from "react";
import { ApiError } from "@/shared/api/api-error";
import { WaitButton } from "@/shared/components/feedback/wait-button";
import { Button } from "@/shared/components/ui/button";
import { Combobox } from "@/shared/components/ui/combobox";
import type { ComboboxOption } from "@/shared/components/ui/combobox";
import { useEntitySearch } from "@/shared/hooks/use-entity-search";
import type { EntitySearch, EntitySearchPage } from "@/shared/hooks/use-entity-search";
import { describeApiError } from "@/shared/lib/error-copy";

/** 폼이 쥐고 있는 선택값. 검색 결과와 따로 두므로 새 검색 중에도 사라지지 않는다. */
export type EntityChoice = {
  id: string;
  label: string;
  /** 같은 이름을 구분하는 보조 문구(주소, 연락처 끝 네 자리 등). 개인정보는 최소한만 넣는다. */
  description?: string;
};

export type EntityComboboxProps<T> = {
  label: string;
  /** 문구에 쓰는 대상 이름. 예: "고객", "매물", "계약" */
  noun: string;
  value: EntityChoice | null;
  /** 후보를 골랐을 때. 표시용 선택지가 아니라 서버가 준 원본 항목을 돌려준다. */
  onSelect: (item: T) => void;
  /** 선택을 해제했을 때. */
  onClear: () => void;
  search: (keyword: string, signal: AbortSignal, page: number) => Promise<EntitySearchPage<T>>;
  toChoice: (item: T) => EntityChoice;
  placeholder?: string;
  hint?: string;
  error?: string;
  required?: boolean;
  disabled?: boolean;
  /** 일치하는 후보가 없을 때 "일치하는 ○○이 없습니다." 뒤에 덧붙일 다음 행동 안내. */
  emptyGuide?: string;
  maxLength?: number;
  /** 검색을 쓸 수 없는 조건(권한 없음 등). false면 서버에 묻지 않는다. */
  enabled?: boolean;
  /** 선택값 줄 맨 앞에 붙는 말. 기본은 "선택한 ○○". */
  selectedPrefix?: string;
  /** 후보가 한도를 넘을 때 좁히는 방법. 기본은 이름을 더 입력하라는 안내. */
  moreGuide?: string;
};

/**
 * 검색 오류 문구. 연결·권한·요청 제한은 공통 문구를 쓰고, 서버 오류는 저장 안내가 붙은 공통 문구 대신
 * 검색에 맞는 문구를 쓴다. 서버가 준 message는 읽지 않는다.
 */
function describeSearchError(error: unknown, noun: string): string {
  const fallback = `${noun} 후보를 찾지 못했습니다. 다시 시도해 주세요.`;
  if (error instanceof ApiError && error.status >= 500) {
    return `서버에서 ${noun} 후보를 찾지 못했습니다. 잠시 후 다시 시도해 주세요.`;
  }
  return describeApiError(error, fallback);
}

/** 검색어와 겹치는 글자를 강조한다. 대소문자는 구분하지 않으며 글자 내용은 바꾸지 않는다. */
export function highlightTerm(text: string, term: string): ReactNode {
  if (term === "") return text;
  const lower = text.toLowerCase();
  const needle = term.toLowerCase();
  const parts: ReactNode[] = [];
  let cursor = 0;
  let found = lower.indexOf(needle, cursor);
  if (found < 0) return text;
  while (found >= 0) {
    if (found > cursor) parts.push(text.slice(cursor, found));
    parts.push(
      <span key={found} className="rounded-small bg-primary-line text-primary">
        {text.slice(found, found + needle.length)}
      </span>,
    );
    cursor = found + needle.length;
    found = lower.indexOf(needle, cursor);
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return <>{parts}</>;
}

export function SearchPages<T>({
  result,
  root,
}: {
  result: EntitySearch<T>;
  root: HTMLDivElement | null;
}) {
  if (result.status !== "success" || (!result.pageIndex && !result.hasMore)) return null;
  function go(direction: -1 | 1) {
    result.movePage(direction);
    root?.querySelector<HTMLInputElement>('input[role="combobox"]')?.focus();
  }
  return (
    <span className="flex items-center justify-between gap-2">
      <button
        type="button"
        className="min-h-11 px-2 font-semibold text-primary disabled:text-ink-2"
        disabled={!result.pageIndex}
        onClick={() => go(-1)}
      >
        이전 후보
      </button>
      <span>{result.pageIndex + 1}쪽</span>
      <button
        type="button"
        className="min-h-11 px-2 font-semibold text-primary disabled:text-ink-2"
        disabled={!result.hasMore}
        onClick={() => go(1)}
      >
        다음 후보
      </button>
    </span>
  );
}

export type EntitySearchStatusView = {
  statusContent: ReactNode;
  statusAction: ReactNode;
  liveMessage: string;
};

/**
 * 검색 상태(글자 부족·검색 중·요청 제한·오류·결과 없음·성공)를 입력칸 아래 안내와 스크린리더 문구로 바꾼다.
 * 단일 선택(EntityCombobox)과 다중 선택(EntityMultiCombobox)이 같은 문구와 재시도 동작을 쓴다.
 */
export function describeEntitySearchStatus<T>(
  result: EntitySearch<T>,
  { noun, emptyGuide, onRetry }: { noun: string; emptyGuide?: string; onRetry: () => void },
): EntitySearchStatusView {
  let statusContent: ReactNode = null;
  let statusAction: ReactNode = null;
  let liveMessage = "";
  if (result.status === "short") {
    liveMessage = `두 글자 이상 입력하면 ${noun} 후보를 찾습니다.`;
    statusContent = liveMessage;
  } else if (result.status === "waiting" || result.status === "loading") {
    statusContent = `${noun} 후보를 찾는 중입니다.`;
    liveMessage = `${noun} 검색 중`;
  } else if (result.status === "rate-limited") {
    const rateLimited = result.rateLimitError;
    // 대기 시간은 버튼이 알리므로 문구에는 넣지 않는다(두 곳에서 읽히지 않게).
    liveMessage = "요청이 너무 많습니다. 잠시 기다린 뒤 다시 검색해 주세요.";
    statusContent = liveMessage;
    statusAction = (
      <WaitButton
        waitSeconds={rateLimited?.retryAfterSeconds ?? 0}
        error={rateLimited ?? undefined}
        busy={false}
        label="다시 검색"
        busyLabel="검색 중"
        onClick={onRetry}
      />
    );
  } else if (result.status === "error") {
    const forbidden = result.error instanceof ApiError && result.error.status === 403;
    const errorText = describeSearchError(result.error, noun);
    statusContent = errorText;
    liveMessage = errorText;
    statusAction = forbidden ? null : (
      <Button type="button" size="sm" variant="outlined" onClick={onRetry}>
        다시 시도
      </Button>
    );
  } else if (result.status === "success" && result.items.length === 0) {
    liveMessage = `일치하는 ${noun} 후보가 없습니다.${emptyGuide ? ` ${emptyGuide}` : ""}`;
    statusContent = liveMessage;
  } else if (result.status === "success") {
    liveMessage = `${result.pageIndex ? result.pageIndex + 1 + "쪽 " : ""}${noun} 후보 ${result.items.length}건${result.hasMore ? " 이상" : ""}. 위아래 화살표로 고르고 Enter로 선택합니다.`;
  }
  return { statusContent, statusAction, liveMessage };
}

/**
 * 입력하는 동안 서버에서 이름으로 찾아 고르는 콤보박스. 처음부터 목록을 내려받지 않으므로 몇 건이 있든
 * 두 글자 이상 입력하면 끝까지 찾을 수 있고, 결과가 한도를 넘으면 더 입력하도록 안내한다.
 * 고른 값은 입력칸 아래 한 줄로 남아 새 검색 중에도 유지되며 해제할 수 있다.
 */
export function EntityCombobox<T>({
  label,
  noun,
  value,
  onSelect,
  onClear,
  search,
  toChoice,
  placeholder,
  hint,
  error,
  required,
  disabled,
  emptyGuide,
  maxLength = 100,
  enabled = true,
  selectedPrefix,
  moreGuide = "이름을 더 입력해 좁혀 주세요.",
}: EntityComboboxProps<T>) {
  const [text, setText] = useState("");
  const [composing, setComposing] = useState(false);
  // 렌더 중에 ref를 건드리지 않도록 요소를 상태로 쥔다(다시 시도 때 초점을 입력칸으로 돌리는 데만 쓴다).
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const result = useEntitySearch<T>({
    query: text,
    search,
    enabled: enabled && !disabled,
    paused: composing,
  });
  const term = text.trim();

  const choices = result.items.map((item) => ({ item, choice: toChoice(item) }));
  const options: ComboboxOption[] = choices.map(({ choice }) => ({
    id: choice.id,
    label: choice.label,
    labelContent: highlightTerm(choice.label, term),
    description: choice.description ? highlightTerm(choice.description, term) : undefined,
  }));

  // 다시 시도 버튼은 누르면 사라지므로(로딩 안내로 바뀜) 키보드 초점이 버려지지 않게 검색 입력으로 되돌린다.
  function retrySearch() {
    result.retry();
    root?.querySelector<HTMLInputElement>('input[role="combobox"]')?.focus();
  }

  const { statusContent, statusAction, liveMessage } = describeEntitySearchStatus(result, {
    noun,
    emptyGuide,
    onRetry: retrySearch,
  });

  const moreNotice =
    result.status === "success" && result.hasMore
      ? `후보가 더 있습니다. ${result.pageIndex + 1}쪽에 ${result.items.length}건을 표시합니다. ${moreGuide}`
      : undefined;

  return (
    <div ref={setRoot} className="flex min-w-0 flex-col gap-2">
      <Combobox
        label={label}
        required={required}
        value={text}
        onValueChange={setText}
        onComposingChange={setComposing}
        options={options}
        listLabel={`${noun} 후보`}
        listFooter={
          result.pageIndex || result.hasMore ? (
            <>
              {moreNotice && <span>{moreNotice}</span>}
              <SearchPages result={result} root={root} />
            </>
          ) : undefined
        }
        onSelect={(option) => {
          const picked = choices.find(({ choice }) => choice.id === option.id);
          if (!picked) return;
          setText("");
          onSelect(picked.item);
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
      {value ? (
        <div className="flex min-h-11 items-center justify-between gap-3 rounded-control border border-line bg-surface pl-4 pr-1">
          <p className="min-w-0 break-words py-2 text-body text-ink">
            <span className="mr-2 text-caption text-ink-2">
              {selectedPrefix ?? `선택한 ${noun}`}
            </span>
            <span className="font-semibold">{value.label}</span>
            {value.description ? (
              <span className="ml-2 text-caption text-ink-2">{value.description}</span>
            ) : null}
          </p>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="min-h-11 min-w-11 shrink-0"
            disabled={disabled}
            aria-label={`${label} 선택 해제: ${value.label}`}
            onClick={onClear}
          >
            해제
          </Button>
        </div>
      ) : null}
    </div>
  );
}
