"use client";

import { useEffect, useRef } from "react";
import type { ReactNode } from "react";
import type { OfficeSearchItem } from "@/lib/api/contracts/office.schema";
import { WaitButton } from "@/shared/components/feedback/wait-button";
import { Button } from "@/shared/components/ui/button";
import { Combobox } from "@/shared/components/ui/combobox";
import type { ComboboxOption } from "@/shared/components/ui/combobox";
import {
  classifyOfficeQuery,
  normalizeKeyword,
  useOfficeAutocomplete,
} from "../hooks/use-office-autocomplete";
import { describeOfficeCandidate } from "../model/candidate";
import { describeOfficeError } from "../model/messages";

export function OfficeSuggestField({
  label,
  value,
  onValueChange,
  region,
  onSelect,
  error,
  placeholder,
  maxLength,
  disabled,
}: {
  label: string;
  value: string;
  onValueChange: (value: string) => void;
  /** 지역(시·군·구) 조건. 없으면 이름만으로 찾는다. */
  region: string;
  onSelect: (office: OfficeSearchItem) => void;
  error?: string;
  placeholder?: string;
  maxLength?: number;
  disabled?: boolean;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const auto = useOfficeAutocomplete(value, region);
  // 다시 시도 버튼은 누르면 사라지므로(로딩 안내로 바뀜) 키보드 초점이 버려지지 않게 검색 입력으로 되돌린다.
  function retrySearch() {
    auto.retry();
    rootRef.current?.querySelector<HTMLInputElement>('input[role="combobox"]')?.focus();
  }
  // 초점이 있던 상태 단추(다시 시도·다시 검색)가 사라지면(대기 끝, 자동 재조회 등) 키보드 초점이 body로 버려지지 않게
  // 검색 입력으로 되돌린다. 마지막으로 초점을 받은 요소를 기억해 두었다가, 그 요소가 사라졌고 초점이 갈 곳이 없을 때만 되돌린다.
  const lastFocused = useRef<Element | null>(null);
  useEffect(() => {
    const last = lastFocused.current;
    if (last === null || last.isConnected) return;
    lastFocused.current = null;
    if (document.activeElement === null || document.activeElement === document.body) {
      rootRef.current?.querySelector<HTMLInputElement>('input[role="combobox"]')?.focus();
    }
  });
  // 대기 중에는 입력이 바뀌거나 이전에 받은 후보가 있어도 대기 안내가 목록에 가려지지 않게 후보를 비운다.
  const isWaiting = auto.rateLimitError !== null;
  const options: ComboboxOption[] = (isWaiting ? [] : auto.items).map((office) => ({
    id: String(office.officeId),
    label: office.name,
    description: describeOfficeCandidate(office),
  }));

  const typed = classifyOfficeQuery(value).kind;
  // 한 글자 이름은 지역이 있을 때만 찾으므로 지역이 없으면 입력 중이라는 안내를 보이지 않는다.
  const isTyping =
    typed !== "short" &&
    typed !== "numeric-incomplete" &&
    !(typed === "single-char" && normalizeKeyword(region) === "");
  let statusContent: ReactNode = null;
  let statusAction: ReactNode = null;
  let liveMessage = "";
  if (auto.rateLimitError !== null) {
    // 대기 시간은 버튼이 한 곳에서만 알리므로 문구에는 넣지 않는다. 버튼은 알림 영역 밖에 둔다.
    liveMessage = "요청이 너무 많습니다. 잠시 기다린 뒤 다시 검색해 주세요.";
    statusContent = liveMessage;
    statusAction = (
      <WaitButton
        waitSeconds={auto.rateLimitError.retryAfterSeconds ?? 0}
        error={auto.rateLimitError}
        busy={auto.isLoading && auto.waitSeconds === 0}
        label="다시 검색"
        busyLabel="검색 중"
        onClick={retrySearch}
      />
    );
  } else if (typed === "numeric-incomplete") {
    statusContent = "사업자등록번호 10자리 또는 개설등록번호 전체를 입력해 주세요.";
  } else if (isTyping && auto.isLoading) {
    statusContent = "사무소를 찾는 중입니다.";
    liveMessage = "검색 중";
  } else if (isTyping && auto.error) {
    liveMessage = describeOfficeError(auto.error, "사무소를 찾지 못했습니다. 다시 시도해 주세요.");
    statusContent = liveMessage;
    statusAction = (
      <Button size="sm" variant="outlined" onClick={retrySearch}>
        다시 시도
      </Button>
    );
  } else if (isTyping && auto.lengthUnsupported) {
    // 후보를 고르면 입력칸에 정식 상호가 채워지는데, 50자를 넘는 상호는 자동완성이 받지 않으므로 묻지도 안내하지도 않는다.
    statusContent = null;
  } else if (isTyping && auto.licenseUnsupported) {
    statusContent =
      "개설등록번호로는 바로 찾을 수 없습니다. 사업자등록번호로 찾거나 사무소명과 지역을 입력해 주세요.";
  } else if (isTyping && auto.needsRegion) {
    statusContent = "지역(시·군·구)을 함께 입력하면 사무소 후보를 찾을 수 있습니다.";
  } else if (isTyping && auto.items.length === 0) {
    statusContent =
      "일치하는 사무소가 없습니다. 이름을 다시 확인하거나 사업자등록번호로 찾아 보세요.";
    liveMessage = "검색 결과 0건";
  } else if (auto.items.length > 0) {
    liveMessage = `사무소 후보 ${auto.items.length}건. 위아래 화살표로 고르고 Enter로 선택합니다.`;
  }

  return (
    <div
      ref={rootRef}
      onFocusCapture={(event) => {
        lastFocused.current = event.target;
      }}
      onBlurCapture={(event) => {
        // 사용자가 초점을 다른 곳(초점을 못 받는 빈 영역 포함)으로 옮긴 경우에는 되돌릴 필요가 없다.
        // 요소가 사라져서 잃은 경우는 이미 DOM에서 떨어져 있고 relatedTarget도 없다.
        if (event.relatedTarget !== null || event.target.isConnected) lastFocused.current = null;
      }}
    >
      <Combobox
        label={label}
        value={value}
        onValueChange={onValueChange}
        options={options}
        listLabel="사무소 후보"
        onSelect={(option) => {
          const picked = auto.items.find((office) => String(office.officeId) === option.id);
          if (picked) onSelect(picked);
        }}
        statusContent={statusContent}
        statusAction={statusAction}
        liveMessage={liveMessage}
        error={error}
        placeholder={placeholder}
        maxLength={maxLength}
        disabled={disabled}
      />
    </div>
  );
}
