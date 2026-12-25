"use client";

import type { ReactNode } from "react";
import type { OfficeSearchItem } from "@/lib/api/contracts/office.schema";
import { WaitButton } from "@/shared/components/feedback/wait-button";
import { Button } from "@/shared/components/ui/button";
import { Combobox } from "@/shared/components/ui/combobox";
import type { ComboboxOption } from "@/shared/components/ui/combobox";
import { classifyOfficeQuery, useOfficeAutocomplete } from "../hooks/use-office-autocomplete";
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
  const auto = useOfficeAutocomplete(value, region);
  const options: ComboboxOption[] = auto.items.map((office) => ({
    id: String(office.officeId),
    label: office.name,
    description: describeOfficeCandidate(office),
  }));

  const typed = classifyOfficeQuery(value).kind;
  // 한 글자 이름은 지역이 있을 때만 찾으므로 지역이 없으면 입력 중이라는 안내를 보이지 않는다.
  const isTyping =
    typed !== "short" &&
    typed !== "numeric-incomplete" &&
    !(typed === "single-char" && region.trim() === "");
  let statusContent: ReactNode = null;
  let liveMessage = "";
  if (typed === "numeric-incomplete") {
    statusContent = "사업자등록번호 10자리 또는 개설등록번호 전체를 입력해 주세요.";
  } else if (isTyping && auto.rateLimitError !== null) {
    statusContent = (
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>
          {describeOfficeError(auto.rateLimitError, "요청이 많아 잠시 후 다시 검색해 주세요.")}
        </span>
        <WaitButton
          waitSeconds={auto.rateLimitError.retryAfterSeconds ?? 0}
          error={auto.rateLimitError}
          busy={auto.isLoading}
          label="다시 검색"
          busyLabel="검색 중"
          onClick={auto.retry}
        />
      </div>
    );
    liveMessage = "요청이 많아 대기 중입니다.";
  } else if (isTyping && auto.isLoading) {
    statusContent = "사무소를 찾는 중입니다.";
    liveMessage = "검색 중";
  } else if (isTyping && auto.error) {
    statusContent = (
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>
          {describeOfficeError(auto.error, "사무소를 찾지 못했습니다. 다시 시도해 주세요.")}
        </span>
        <Button size="sm" variant="outlined" onClick={auto.retry}>
          다시 시도
        </Button>
      </div>
    );
    liveMessage = "검색 오류";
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
      liveMessage={liveMessage}
      error={error}
      placeholder={placeholder}
      maxLength={maxLength}
      disabled={disabled}
    />
  );
}
