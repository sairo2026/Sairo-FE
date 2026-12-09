"use client";

import { useState } from "react";
import { Card } from "@/shared/components/ui/card";
import { RadioGroup } from "@/shared/components/ui/select-field";
import {
  TEXT_SIZE_OPTIONS,
  applyTextSize,
  parseTextSize,
  readStoredTextSize,
  writeStoredTextSize,
} from "@/shared/lib/text-size";

export const TEXT_SIZE_COPY = {
  title: "글자 크기",
  description:
    "화면의 글자를 크게 볼 수 있습니다. 이 기기의 브라우저에만 저장되며 로그인·로그아웃과 관계없이 유지됩니다. 다른 기기에서는 따로 설정해야 합니다.",
  legend: "글자 크기 선택",
  sample: "이 문장의 크기로 화면이 표시됩니다. 계약과 방문 일정을 확인해 보세요.",
  saved: (label: string) => `글자 크기를 '${label}'로 바꿨습니다.`,
  notSaved:
    "이 브라우저에서는 설정을 저장할 수 없어 지금 화면에만 적용됩니다. 새로 열면 유지되지 않을 수 있습니다.",
} as const;

/** 내 계정 화면의 글자 크기 설정. 서버 호출 없이 이 기기의 저장소에만 쓴다. */
export function TextSizeCard() {
  const [size, setSize] = useState(readStoredTextSize);
  const [message, setMessage] = useState<string>();
  const [isNotSaved, setIsNotSaved] = useState(false);

  function select(value: string) {
    const next = parseTextSize(value);
    setSize(next);
    applyTextSize(next);
    const isSaved = writeStoredTextSize(next);
    setIsNotSaved(!isSaved);
    const label = TEXT_SIZE_OPTIONS.find((option) => option.value === next)?.label ?? next;
    setMessage(isSaved ? TEXT_SIZE_COPY.saved(label) : TEXT_SIZE_COPY.notSaved);
  }

  return (
    <Card title={TEXT_SIZE_COPY.title}>
      <div className="flex flex-col gap-4">
        <p className="text-caption text-ink-2">{TEXT_SIZE_COPY.description}</p>
        <RadioGroup
          legend={TEXT_SIZE_COPY.legend}
          name="text-size"
          value={size}
          options={TEXT_SIZE_OPTIONS.map((option) => ({
            value: option.value,
            label: option.label,
          }))}
          onValueChange={select}
          variant="segmented"
        />
        <p className="rounded-control border border-line bg-surface px-4 py-3 text-body text-ink">
          {TEXT_SIZE_COPY.sample}
        </p>
        {message ? (
          <p
            role="status"
            className={`text-caption font-semibold ${isNotSaved ? "text-ink-2" : "text-primary"}`}
          >
            {message}
          </p>
        ) : null}
      </div>
    </Card>
  );
}
