"use client";
import { useRef } from "react";

import { useEffect, useId, useState } from "react";
import type { FocusEvent, KeyboardEvent, ReactNode } from "react";
import { cn } from "@/shared/lib/cn";
import { TextField } from "./text-field";
import type { TextFieldProps } from "./text-field";

export type ComboboxOption = {
  /** 목록 안에서 유일한 값. 선택 항목 식별과 aria-activedescendant에 쓴다. */
  id: string;
  /** 스크린리더가 읽는 이름과 목록의 첫 줄. */
  label: string;
  /** 같은 이름의 항목을 구분하는 보조 줄. */
  description?: ReactNode;
  /** 목록의 첫 줄을 `label` 대신 이 내용으로 그린다(검색어 강조 등). 스크린리더 이름은 그대로 `label`이다. */
  labelContent?: ReactNode;
  /** 여러 개를 고르는 목록(`multiple`)에서 이미 고른 항목. 스크린리더에는 선택됨으로 읽힌다. */
  selected?: boolean;
  /** 고를 수 없는 항목(이미 담김, 한도 도달 등). 방향키로는 지나갈 수 있지만 선택되지 않는다. */
  disabled?: boolean;
};

export type ComboboxProps = Omit<
  TextFieldProps,
  | "role"
  | "aria-expanded"
  | "aria-controls"
  | "aria-activedescendant"
  | "aria-autocomplete"
  | "onSelect"
> & {
  options: readonly ComboboxOption[];
  /** 항목을 골랐을 때(클릭 또는 Enter). */
  onSelect: (option: ComboboxOption) => void;
  /** 항목이 없을 때 목록 자리에 보일 상태 문구(검색 중·결과 없음·오류 사유 등). 알림 영역에 들어간다. */
  statusContent?: ReactNode;
  /** 상태 문구 아래의 동작(다시 시도 버튼 등). 알림 영역 밖에 놓인다. */
  statusAction?: ReactNode;
  /** 스크린리더에 읽어 줄 짧은 상태 문구(예: "후보 3건"). */
  liveMessage?: string;
  /** 목록 이름. */
  listLabel: string;
  /** 후보 목록 아래에 붙는 안내(후보가 더 있음 등). 후보가 아니므로 목록 밖에 둔다. */
  listFooter?: ReactNode;
  /**
   * 여러 개를 고르는 목록. 항목을 골라도 목록과 입력어가 그대로 남고, 같은 항목을 다시 고르면 `onSelect`가 다시
   * 불린다(해제는 호출한 쪽이 정한다). 이때 `aria-selected`는 고른 항목(`option.selected`)을 뜻한다.
   */
  multiple?: boolean;
  /** popover는 입력칸 아래에 겹쳐 뜨고, inline은 흐름 안에 놓인다(스크롤되는 모달 안처럼 겹침이 잘리는 곳). */
  listPosition?: "popover" | "inline";
  /**
   * 한글 같은 조합 입력이 시작·끝날 때 불린다(true=조합 중). 조합 중의 값은 아직 확정되지 않았으므로 검색처럼
   * 값마다 서버에 묻는 쪽이 조합이 끝날 때까지 기다리는 데 쓴다.
   */
  onComposingChange?: (composing: boolean) => void;
};

function optionText(option: ComboboxOption) {
  return (
    <>
      <span className="text-body font-semibold text-ink">
        {option.labelContent ?? option.label}
      </span>
      {option.description ? (
        <span className="text-caption text-ink-2">{option.description}</span>
      ) : null}
    </>
  );
}

/**
 * 입력 중에 후보를 보여 주는 콤보박스(ARIA 1.2 목록형 자동완성). ↑↓로 후보를 고르고 Enter로 선택하며
 * Esc로 닫는다. 후보가 없을 때의 안내는 `statusContent`로 목록 자리에 보인다.
 * 후보가 선택되지 않은 상태의 Enter는 그대로 두어, 둘러싼 form의 제출이 막히지 않는다.
 */
export function Combobox({
  options,
  onSelect,
  statusContent,
  statusAction,
  liveMessage,
  listLabel,
  listFooter,
  multiple = false,
  listPosition = "popover",
  onComposingChange,
  value,
  onValueChange,
  onKeyDown,
  onFocus,
  ...fieldProps
}: ComboboxProps) {
  const baseId = useId();
  const listId = `${baseId}-list`;
  const composingRef = useRef(false);
  const [expanded, setExpanded] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);

  const hasOptions = options.length > 0;
  const isListOpen = expanded && hasOptions;
  const activeOption = options.find((option) => option.id === activeId) ?? null;
  const optionDomId = (id: string) => `${baseId}-opt-${id}`;
  const showStatusPanel = !isListOpen && expanded && Boolean(statusContent);
  const activeDomId = isListOpen && activeOption ? optionDomId(activeOption.id) : null;

  // 화살표로 옮긴 후보가 스크롤 영역 밖에 숨지 않도록 보이는 곳까지 목록을 움직인다.
  useEffect(() => {
    if (activeDomId === null) return;
    document.getElementById(activeDomId)?.scrollIntoView?.({ block: "nearest" });
  }, [activeDomId]);

  function select(option: ComboboxOption) {
    if (option.disabled) return;
    if (!multiple) {
      setExpanded(false);
      setActiveId(null);
    }
    onSelect(option);
  }

  const isInline = listPosition === "inline";

  function move(delta: 1 | -1) {
    if (!hasOptions) return;
    const index = activeOption ? options.indexOf(activeOption) : delta === 1 ? -1 : options.length;
    const next = (index + delta + options.length) % options.length;
    setExpanded(true);
    setActiveId(options[next]?.id ?? null);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    onKeyDown?.(event);
    if (event.defaultPrevented) return;
    // 한글 조합 중의 Enter·방향키는 글자를 확정하는 키이므로 후보 선택으로 쓰지 않는다. 조합을 취소하는
    // Esc는 입력기의 기본 동작은 그대로 두고, 바깥 모달까지 닫지 않도록 전파를 막으며 목록만 닫는다.
    if (
      event.nativeEvent.isComposing ||
      event.nativeEvent.keyCode === 229 ||
      composingRef.current
    ) {
      if (event.key === "Escape") {
        event.stopPropagation();
        setExpanded(false);
        setActiveId(null);
      }
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      move(1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      move(-1);
    } else if (event.key === "Enter") {
      if (isListOpen && activeOption) {
        event.preventDefault();
        select(activeOption);
      }
    } else if (event.key === "Escape") {
      if (expanded) {
        event.preventDefault();
        event.stopPropagation();
        setExpanded(false);
        setActiveId(null);
      }
    }
  }

  /** 목록 안의 다시 시도 버튼 등 입력칸이 아닌 곳에서 누른 Esc도 목록만 닫고 바깥 모달은 닫지 않는다. */
  function handleRootKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Escape" || !expanded) return;
    event.preventDefault();
    event.stopPropagation();
    // 입력칸에 초점을 돌리면 onFocus가 목록을 다시 여므로, 초점을 먼저 옮기고 그 뒤에 닫는다.
    if (!(event.target instanceof HTMLInputElement)) {
      event.currentTarget.querySelector<HTMLInputElement>('input[role="combobox"]')?.focus();
    }
    setExpanded(false);
    setActiveId(null);
  }

  function handleBlur(event: FocusEvent<HTMLDivElement>) {
    if (!event.currentTarget.contains(event.relatedTarget)) {
      setExpanded(false);
      setActiveId(null);
      composingRef.current = false;
      onComposingChange?.(false);
    }
  }

  return (
    <div className="relative" onBlur={handleBlur} onKeyDown={handleRootKeyDown}>
      <TextField
        {...fieldProps}
        value={value}
        onValueChange={(next) => {
          setExpanded(true);
          setActiveId(null);
          onValueChange(next);
        }}
        onFocus={(event) => {
          setExpanded(true);
          onFocus?.(event);
        }}
        onKeyDown={handleKeyDown}
        onCompositionStart={(event) => {
          composingRef.current = true;
          onComposingChange?.(true);
          fieldProps.onCompositionStart?.(event);
        }}
        onCompositionEnd={(event) => {
          composingRef.current = false;
          onComposingChange?.(false);
          fieldProps.onCompositionEnd?.(event);
        }}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={isListOpen}
        aria-controls={isListOpen ? listId : undefined}
        aria-activedescendant={activeDomId ?? undefined}
        autoComplete="off"
      />
      {isListOpen ? (
        <div
          className={cn(
            "overflow-hidden rounded-control border border-line bg-white",
            isInline ? "mt-1" : "absolute left-0 right-0 z-20 mt-1 shadow-lg",
          )}
        >
          <ul
            id={listId}
            role="listbox"
            aria-label={listLabel}
            aria-multiselectable={multiple ? true : undefined}
            className={cn(
              "flex max-h-72 flex-col overflow-y-auto",
              // 보조 줄이 있으면 두 줄이 한 후보라는 것이 보이도록 후보 사이를 선으로 나눈다.
              options.some((option) => option.description) ? "divide-y divide-line" : "py-1",
            )}
          >
            {options.map((option) => {
              const isActive = option.id === activeId;
              return (
                <li
                  key={option.id}
                  id={optionDomId(option.id)}
                  role="option"
                  aria-selected={multiple ? Boolean(option.selected) : isActive}
                  aria-disabled={option.disabled ? true : undefined}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => select(option)}
                  onMouseMove={() => {
                    if (!isActive) setActiveId(option.id);
                  }}
                  className={cn(
                    "flex min-h-11 px-4 py-2.5",
                    multiple ? "items-center gap-3" : "flex-col justify-center gap-0.5",
                    option.disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer",
                    isActive ? "bg-primary-soft" : option.disabled ? "" : "hover:bg-surface",
                  )}
                >
                  {multiple ? (
                    <>
                      <span
                        aria-hidden="true"
                        className={cn(
                          "flex size-5 shrink-0 items-center justify-center rounded-small border text-caption font-bold",
                          option.selected
                            ? "border-primary bg-primary text-white"
                            : "border-line bg-white",
                        )}
                      >
                        {option.selected ? "✓" : ""}
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        {optionText(option)}
                      </span>
                    </>
                  ) : (
                    optionText(option)
                  )}
                </li>
              );
            })}
          </ul>
          {listFooter ? (
            <p className="border-t border-line px-4 py-2 text-caption text-ink-2">{listFooter}</p>
          ) : null}
        </div>
      ) : null}
      {/*
        알림 영역은 항상 있어야 바뀐 내용이 읽힌다. 눈에 보이는 상태 안내가 있으면 그 안내 자체가 알림 내용이고
        (같은 글이 두 번 읽히지 않게), 없을 때만 화면 밖 문구(후보 N건 등)를 둔다.
      */}
      <div
        className={
          showStatusPanel
            ? cn(
                "flex flex-col gap-2 rounded-control border border-line bg-white px-4 py-3 text-caption text-ink-2",
                isInline ? "mt-1" : "absolute left-0 right-0 z-20 mt-1 shadow-lg",
              )
            : undefined
        }
      >
        <div role="status">
          {showStatusPanel ? statusContent : <span className="sr-only">{liveMessage ?? ""}</span>}
        </div>
        {/* 버튼은 알림 영역 밖에 둔다. 버튼 안의 대기 시간 안내가 따로 읽히므로 같은 말이 두 번 읽히지 않는다. */}
        {showStatusPanel && statusAction ? <div>{statusAction}</div> : null}
      </div>
    </div>
  );
}
