"use client";

import { useMemo } from "react";
import { Combobox } from "@/shared/components/ui/combobox";
import type { TextFieldProps } from "@/shared/components/ui/text-field";
import { searchRegions } from "../model/regions";

/**
 * 시·군·구를 글자로 찾아 고르는 입력. 목록에 없는 지역은 그대로 직접 입력할 수 있다.
 * `mode="region"`은 고른 시·군·구 이름(검색 조건)을, `mode="authority"`는 그 지역 관청 이름(등록관청 기본값)을 채운다.
 */
export function OfficeRegionField({
  mode,
  value,
  onValueChange,
  onPick,
  ...fieldProps
}: Omit<TextFieldProps, "value" | "onValueChange"> & {
  mode: "region" | "authority";
  value: string;
  onValueChange: (value: string) => void;
  /** 목록에서 고른 지역(직접 입력은 호출되지 않는다). */
  onPick?: (entry: ReturnType<typeof searchRegions>[number]) => void;
}) {
  const matches = useMemo(() => searchRegions(value), [value]);
  const options = matches.map((entry) => ({
    id: entry.label,
    label: entry.label,
    description: mode === "authority" ? "등록관청 기본값으로 채웁니다." : undefined,
  }));
  return (
    <Combobox
      {...fieldProps}
      value={value}
      onValueChange={onValueChange}
      options={options}
      listLabel={mode === "authority" ? "등록관청 후보" : "지역 후보"}
      onSelect={(option) => {
        const entry = matches.find((item) => item.label === option.id);
        if (!entry) return;
        onValueChange(mode === "authority" ? entry.authority : entry.searchValue);
        onPick?.(entry);
      }}
      liveMessage={matches.length > 0 ? `지역 후보 ${matches.length}건` : ""}
    />
  );
}
