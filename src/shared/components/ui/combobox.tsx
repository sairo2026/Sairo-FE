"use client";

import { useId, useState } from "react";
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
  /** 항목이 없을 때 목록 자리에 보일 상태(검색 중·결과 없음·오류와 다시 시도 버튼 등). */
  statusContent?: ReactNode;
  /** 스크린리더에 읽어 줄 짧은 상태 문구(예: "후보 3건"). */
  liveMessage?: string;
  /** 목록 이름. */
  listLabel: string;
};

/**
 * 입력 중에 후보를 보여 주는 콤보박스(ARIA 1.2 목록형 자동완성). ↑↓로 후보를 고르고 Enter로 선택하며
 * Esc로 닫는다. 후보가 없을 때의 안내는 `statusContent`로 목록 자리에 보인다.
 * 후보가 선택되지 않은 상태의 Enter는 그대로 두어, 둘러싼 form의 제출이 막히지 않는다.
 */
export function Combobox({
  options,
  onSelect,
  statusContent,
  liveMessage,
  listLabel,
  value,
  onValueChange,
  onKeyDown,
  onFocus,
  ...fieldProps
}: ComboboxProps) {
  const baseId = useId();
  const listId = `${baseId}-list`;
  const [expanded, setExpanded] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);

  const hasOptions = options.length > 0;
  const isListOpen = expanded && hasOptions;
  const activeOption = options.find((option) => option.id === activeId) ?? null;
  const optionDomId = (id: string) => `${baseId}-opt-${id}`;

  function select(option: ComboboxOption) {
    setExpanded(false);
    setActiveId(null);
    onSelect(option);
  }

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

  function handleBlur(event: FocusEvent<HTMLDivElement>) {
    if (!event.currentTarget.contains(event.relatedTarget)) {
      setExpanded(false);
      setActiveId(null);
    }
  }

  return (
    <div className="relative" onBlur={handleBlur}>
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
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={isListOpen}
        aria-controls={isListOpen ? listId : undefined}
        aria-activedescendant={
          isListOpen && activeOption ? optionDomId(activeOption.id) : undefined
        }
        autoComplete="off"
      />
      {isListOpen ? (
        <ul
          id={listId}
          role="listbox"
          aria-label={listLabel}
          className="absolute left-0 right-0 z-20 mt-1 flex max-h-72 flex-col overflow-y-auto rounded-control border border-line bg-white py-1 shadow-lg"
        >
          {options.map((option) => {
            const isActive = option.id === activeId;
            return (
              <li
                key={option.id}
                id={optionDomId(option.id)}
                role="option"
                aria-selected={isActive}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => select(option)}
                onMouseMove={() => {
                  if (!isActive) setActiveId(option.id);
                }}
                className={cn(
                  "flex cursor-pointer flex-col gap-0.5 px-4 py-2.5",
                  isActive ? "bg-primary-soft" : "hover:bg-surface",
                )}
              >
                <span className="text-body font-semibold text-ink">{option.label}</span>
                {option.description ? (
                  <span className="text-caption text-ink-2">{option.description}</span>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : expanded && statusContent ? (
        <div className="absolute left-0 right-0 z-20 mt-1 rounded-control border border-line bg-white px-4 py-3 text-caption text-ink-2 shadow-lg">
          {statusContent}
        </div>
      ) : null}
      <span role="status" className="sr-only">
        {liveMessage ?? ""}
      </span>
    </div>
  );
}
