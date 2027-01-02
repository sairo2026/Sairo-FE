"use client";

import { useState } from "react";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import { Chip } from "@/shared/components/ui/chip";
import { TextField } from "@/shared/components/ui/text-field";
import {
  formatLeadDay,
  formatLeadDays,
  leadDaysCountError,
  normalizeLeadDays,
  parseLeadDayInput,
  validateLeadDays,
} from "../model/expiry-notice";
import type { LeadDayRule } from "../model/expiry-notice";

type EditorProps = {
  rule: LeadDayRule;
  initial: readonly number[];
  isPending: boolean;
  serverError?: string;
  onSave: (days: number[]) => void;
  onCancel: () => void;
};

/** 알림 시점을 고르고 직접 더하는 양식. 개수와 범위는 알림 종류의 규칙을 따른다. */
export function LeadDaysEditor({
  rule,
  initial,
  isPending,
  serverError,
  onSave,
  onCancel,
}: EditorProps) {
  const [selected, setSelected] = useState<number[]>(() => normalizeLeadDays(initial));
  const [customText, setCustomText] = useState("");
  const [error, setError] = useState<string>();

  // 미리 정한 선택지에 직접 입력해 더한 값도 같은 칩으로 보여 주어 한 번에 풀 수 있게 한다.
  const options = normalizeLeadDays([...rule.presets, ...selected]);

  function toggle(day: number) {
    setError(undefined);
    if (selected.includes(day)) {
      setSelected(selected.filter((item) => item !== day));
      return;
    }
    if (selected.length >= rule.maxCount) {
      setError(leadDaysCountError(rule));
      return;
    }
    setSelected(normalizeLeadDays([...selected, day]));
  }

  function addCustom() {
    const parsed = parseLeadDayInput(customText, rule);
    if ("error" in parsed) {
      setError(parsed.error);
      return;
    }
    if (!selected.includes(parsed.day)) {
      if (selected.length >= rule.maxCount) {
        setError(leadDaysCountError(rule));
        return;
      }
      setSelected(normalizeLeadDays([...selected, parsed.day]));
    }
    setCustomText("");
    setError(undefined);
  }

  function save() {
    const problem = validateLeadDays(selected, rule);
    setError(problem);
    if (problem) return;
    onSave(selected);
  }

  return (
    <form
      noValidate
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <fieldset className="flex min-w-0 flex-col gap-3">
        <legend className="mb-3 text-caption font-semibold text-ink">
          알림 시점 고르기 ({rule.minCount}~{rule.maxCount}개)
        </legend>
        <div className="flex flex-wrap gap-2">
          {options.map((day) => (
            <Chip
              key={day}
              size="sm"
              emphasis="subtle"
              isSelected={selected.includes(day)}
              onClick={() => toggle(day)}
              aria-label={formatLeadDay(day, rule.noun)}
            >
              {day}일 전
            </Chip>
          ))}
        </div>
      </fieldset>
      <TextField
        label="직접 입력"
        kind="number"
        size="form"
        labelSize="caption"
        unit="일 전"
        maxLength={3}
        placeholder={`${rule.min}~${rule.max}`}
        hint={`${rule.noun} ${rule.min}일부터 ${rule.max}일 전까지 입력할 수 있습니다.`}
        value={customText}
        onValueChange={(next) => {
          setCustomText(next);
          setError(undefined);
        }}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          // 입력 중 Enter는 저장이 아니라 시점 추가로 쓴다.
          event.preventDefault();
          addCustom();
        }}
        actionLabel="추가"
        onAction={addCustom}
      />
      <p className="text-caption text-ink-2">
        선택한 시점:{" "}
        <strong className="font-semibold text-ink">
          {selected.length > 0 ? formatLeadDays(selected, rule.noun) : "없음"}
        </strong>
      </p>
      {error ? (
        <p role="alert" className="text-caption text-danger">
          {error}
        </p>
      ) : null}
      {serverError ? <FormAlert>{serverError}</FormAlert> : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" isLoading={isPending}>
          저장
        </Button>
        <Button variant="cancel" size="sm" onClick={onCancel} disabled={isPending}>
          취소
        </Button>
      </div>
    </form>
  );
}
