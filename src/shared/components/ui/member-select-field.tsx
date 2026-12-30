"use client";

import { useRef, useState } from "react";
import { includesHangul } from "@/shared/lib/hangul";
import { Combobox } from "./combobox";
import { SelectField, type SelectFieldProps } from "./select-field";

export function normalizeName(value: string) {
  return value.normalize("NFC").replace(/\s+/gu, "").toLowerCase();
}

/** 현재 화면이 허용한 구성원만 찾는다. '내 업무', '전체', 직접 입력 등은 기존 선택칸에 남긴다. */
export function MemberSelectField({
  searchableMembers,
  ...props
}: SelectFieldProps & { searchableMembers?: readonly { membershipId: number }[] }) {
  const allowed =
    searchableMembers && new Set(searchableMembers.map((m) => String(m.membershipId)));
  return <SearchableChoiceField {...props} allowed={allowed} kind="member" />;
}

/** 현재 화면에서 서버가 허용한 선택지만 필터링한다. 선택을 지우거나 다른 사무소까지 조회하지 않는다. */
export function SearchableChoiceField({
  allowed,
  kind,
  ...props
}: SelectFieldProps & { allowed?: ReadonlySet<string>; kind: "member" | "property" | "event" }) {
  const memberMode = kind === "member";
  const title = memberMode ? "구성원 이름" : kind === "property" ? "매물 이름" : "이벤트 이름";
  const noun = memberMode ? "담당자" : kind === "property" ? "매물" : "이벤트";
  const names = new Set<string>();
  const duplicates = new Set<string>();
  for (const item of props.options) {
    if (!/^[1-9]\d*$/.test(item.value)) continue;
    const name = normalizeName(item.label);
    if (names.has(name)) duplicates.add(name);
    names.add(name);
  }
  const options = props.options.map((item, index) =>
    /^[1-9]\d*$/.test(item.value) && duplicates.has(normalizeName(item.label))
      ? {
          ...item,
          label: memberMode
            ? `${item.label} (구성원 번호 ${item.value})`
            : item.label + " (선택지 " + (index + 1) + ")",
        }
      : item,
  );
  const choices = options.filter(
    (option) =>
      !option.isDisabled &&
      /^[1-9]\d*$/.test(option.value) &&
      (!allowed || allowed.has(option.value)),
  );
  // 조회 전후에도 선택칸을 교체하지 않아 포커스와 이미 선택한 값을 유지한다.
  const searchable = !props.disabled && choices.length >= 2;
  const [query, setQuery] = useState<string | null>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const term = normalizeName(query ?? "");
  const matches = choices.filter((choice) => includesHangul(normalizeName(choice.label), term));
  if (!searchable && query !== null) setQuery(null);
  const open = searchable && query !== null;

  function close() {
    setQuery(null);
    toggle.current?.focus();
  }

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex min-w-0 items-end gap-2">
        <div className="min-w-0 flex-1">
          <SelectField
            {...props}
            options={options}
            onValueChange={(value) => {
              setQuery(null);
              props.onValueChange(value);
            }}
          />
        </div>
        {searchable ? (
          <button
            type="button"
            ref={toggle}
            aria-expanded={open}
            aria-label={title + (open ? " 검색 닫기" : " 검색")}
            className="min-h-[42px] shrink-0 text-caption font-semibold text-primary clickable-link"
            onClick={() => setQuery(open ? null : "")}
          >
            {open ? "검색 닫기" : "이름 검색"}
          </button>
        ) : null}
      </div>
      {open ? (
        <Combobox
          autoFocus
          label={title}
          listLabel={noun + " 후보"}
          listPosition="inline"
          size="compact"
          value={query}
          onValueChange={setQuery}
          options={matches.map((choice) => ({ id: choice.value, label: choice.label }))}
          liveMessage={noun + " 후보 " + matches.length + (memberMode ? "명" : "건")}
          statusContent={
            memberMode
              ? "일치하는 담당자가 없습니다."
              : kind === "property"
                ? "일치하는 매물이 없습니다."
                : "일치하는 이벤트가 없습니다."
          }
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              close();
            }
            // 후보를 가리키지 않은 Enter로 바깥 양식을 제출하지 않는다.
            if (
              event.key === "Enter" &&
              !event.currentTarget.hasAttribute("aria-activedescendant")
            ) {
              event.preventDefault();
            }
          }}
          onSelect={(option) => {
            close();
            props.onValueChange(option.id);
          }}
        />
      ) : null}
    </div>
  );
}
