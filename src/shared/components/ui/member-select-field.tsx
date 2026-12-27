"use client";

import { useRef, useState } from "react";
import { Combobox } from "./combobox";
import { SelectField, type SelectFieldProps } from "./select-field";

function normalizeName(value: string) {
  return value.normalize("NFC").replace(/\s+/gu, "").toLowerCase();
}

/** 현재 화면이 허용한 구성원만 찾는다. '내 업무', '전체', 직접 입력 등은 기존 선택칸에 남긴다. */
export function MemberSelectField({
  searchableMembers,
  ...props
}: SelectFieldProps & { searchableMembers?: readonly { membershipId: number }[] }) {
  const allowed =
    searchableMembers && new Set(searchableMembers.map((m) => String(m.membershipId)));
  const names = new Set<string>();
  const duplicates = new Set<string>();
  for (const item of props.options) {
    if (!/^[1-9]\d*$/.test(item.value)) continue;
    const name = normalizeName(item.label);
    if (names.has(name)) duplicates.add(name);
    names.add(name);
  }
  const options = props.options.map((item) =>
    /^[1-9]\d*$/.test(item.value) && duplicates.has(normalizeName(item.label))
      ? { ...item, label: `${item.label} (구성원 번호 ${item.value})` }
      : item,
  );
  const members = options.filter(
    (option) =>
      !option.isDisabled &&
      /^[1-9]\d*$/.test(option.value) &&
      (!allowed || allowed.has(option.value)),
  );
  if (props.disabled || members.length < 2) return <SelectField {...props} options={options} />;
  return <MemberPicker {...props} options={options} members={members} />;
}

function MemberPicker({
  members,
  ...props
}: SelectFieldProps & { members: SelectFieldProps["options"] }) {
  const [query, setQuery] = useState<string | null>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const term = normalizeName(query ?? "");
  const matches = members.filter((member) => normalizeName(member.label).includes(term));
  const open = query !== null;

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
            onValueChange={(value) => {
              setQuery(null);
              props.onValueChange(value);
            }}
          />
        </div>
        <button
          type="button"
          ref={toggle}
          aria-expanded={open}
          aria-label={open ? "구성원 이름 검색 닫기" : "구성원 이름 검색"}
          className="min-h-[42px] shrink-0 text-caption font-semibold text-primary clickable-link"
          onClick={() => setQuery(open ? null : "")}
        >
          {open ? "검색 닫기" : "이름 검색"}
        </button>
      </div>
      {open ? (
        <Combobox
          autoFocus
          label="구성원 이름"
          listLabel="담당자 후보"
          listPosition="inline"
          size="compact"
          value={query}
          onValueChange={setQuery}
          options={matches.map((member) => ({ id: member.value, label: member.label }))}
          liveMessage={`담당자 후보 ${matches.length}명`}
          statusContent="일치하는 담당자가 없습니다."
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
