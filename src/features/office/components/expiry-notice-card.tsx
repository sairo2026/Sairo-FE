"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { MutedNote } from "@/shared/components/feedback/page-parts";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { Chip } from "@/shared/components/ui/chip";
import { TextField } from "@/shared/components/ui/text-field";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { updateExpiryNoticePolicy } from "../api/office.api";
import type { ExpiryNoticePolicy } from "../api/office.api";
import { officeKeys, useExpiryNoticePolicy } from "../hooks/office-queries";
import {
  LEAD_DAY_PRESETS,
  LEAD_DAYS_COUNT_MAX_ERROR,
  LEAD_DAYS_MAX,
  LEAD_DAYS_MAX_COUNT,
  LEAD_DAYS_MIN,
  formatLeadDay,
  formatLeadDays,
  normalizeLeadDays,
  parseLeadDayInput,
  validateLeadDays,
} from "../model/expiry-notice";
import { describeOfficeError, fieldErrorMap } from "../model/messages";

const CARD_DESCRIPTION =
  "만기 알림은 설정한 날짜에 담당 중개사와 대표에게 계약마다 한 번씩 보냅니다.";
const SAVE_FAILURE_COPY = "만기 알림 기간을 저장하지 못했습니다. 다시 시도해 주세요.";

function LeadDayChips({ days }: { days: readonly number[] }) {
  return (
    <ul aria-label="현재 알림 시점" className="flex flex-wrap gap-2">
      {days.map((day) => (
        <li
          key={day}
          className="inline-flex min-h-11 items-center rounded-control border border-primary bg-primary-soft px-4 text-caption font-semibold text-primary"
        >
          {formatLeadDay(day)}
        </li>
      ))}
    </ul>
  );
}

type EditorProps = {
  initial: readonly number[];
  isPending: boolean;
  serverError?: string;
  onSave: (days: number[]) => void;
  onCancel: () => void;
};

function LeadDaysEditor({ initial, isPending, serverError, onSave, onCancel }: EditorProps) {
  const [selected, setSelected] = useState<number[]>(() => normalizeLeadDays(initial));
  const [customText, setCustomText] = useState("");
  const [error, setError] = useState<string>();

  // 미리 정한 선택지에 직접 입력해 더한 값도 같은 칩으로 보여 주어 한 번에 풀 수 있게 한다.
  const options = normalizeLeadDays([...LEAD_DAY_PRESETS, ...selected]);

  function toggle(day: number) {
    setError(undefined);
    if (selected.includes(day)) {
      setSelected(selected.filter((item) => item !== day));
      return;
    }
    if (selected.length >= LEAD_DAYS_MAX_COUNT) {
      setError(LEAD_DAYS_COUNT_MAX_ERROR);
      return;
    }
    setSelected(normalizeLeadDays([...selected, day]));
  }

  function addCustom() {
    const parsed = parseLeadDayInput(customText);
    if ("error" in parsed) {
      setError(parsed.error);
      return;
    }
    if (!selected.includes(parsed.day)) {
      if (selected.length >= LEAD_DAYS_MAX_COUNT) {
        setError(LEAD_DAYS_COUNT_MAX_ERROR);
        return;
      }
      setSelected(normalizeLeadDays([...selected, parsed.day]));
    }
    setCustomText("");
    setError(undefined);
  }

  function save() {
    const problem = validateLeadDays(selected);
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
          알림 시점 고르기 (1~{LEAD_DAYS_MAX_COUNT}개)
        </legend>
        <div className="flex flex-wrap gap-2">
          {options.map((day) => (
            <Chip
              key={day}
              size="sm"
              emphasis="subtle"
              isSelected={selected.includes(day)}
              onClick={() => toggle(day)}
              aria-label={formatLeadDay(day)}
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
        placeholder={`${LEAD_DAYS_MIN}~${LEAD_DAYS_MAX}`}
        hint={`만기 ${LEAD_DAYS_MIN}일부터 ${LEAD_DAYS_MAX}일 전까지 입력할 수 있습니다.`}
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
          {selected.length > 0 ? formatLeadDays(selected) : "없음"}
        </strong>
      </p>
      {error ? (
        <p role="alert" className="text-caption text-danger">
          {error}
        </p>
      ) : null}
      {serverError ? <FormAlert>{serverError}</FormAlert> : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="form" isLoading={isPending}>
          저장
        </Button>
        <Button variant="cancel" size="form" onClick={onCancel} disabled={isPending}>
          취소
        </Button>
      </div>
    </form>
  );
}

function PolicyBody({ policy }: { policy: ExpiryNoticePolicy }) {
  const queryClient = useQueryClient();
  const { role, isReadOnly } = useOfficeAccess();
  const canEdit = role === "OWNER" && !isReadOnly;
  const [isEditing, setIsEditing] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [serverError, setServerError] = useState<string>();

  const mutation = useMutation({
    mutationFn: (leadDays: number[] | null) => updateExpiryNoticePolicy(leadDays),
    onSuccess: async (_data, leadDays) => {
      setIsEditing(false);
      setServerError(undefined);
      setNotice(
        leadDays === null
          ? `기본값(${formatLeadDays(policy.defaultLeadDays)})으로 되돌렸습니다.`
          : `만기 알림 기간을 저장했습니다. ${formatLeadDays(leadDays)}에 알림을 보냅니다.`,
      );
      await queryClient.invalidateQueries({ queryKey: officeKeys.expiryNoticePolicy });
    },
    onError: (caught) => {
      setServerError(
        fieldErrorMap(caught).leadDays ?? describeOfficeError(caught, SAVE_FAILURE_COPY),
      );
    },
  });

  function startEdit() {
    setNotice(undefined);
    setServerError(undefined);
    setIsEditing(true);
  }

  return (
    <div className="flex flex-col gap-5">
      {isEditing ? (
        <LeadDaysEditor
          initial={policy.leadDays}
          isPending={mutation.isPending}
          serverError={serverError}
          onSave={(days) => {
            setServerError(undefined);
            mutation.mutate(days);
          }}
          onCancel={() => {
            setServerError(undefined);
            setIsEditing(false);
          }}
        />
      ) : (
        <>
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-caption font-semibold text-ink">현재 알림 시점</span>
              <Badge tone={policy.custom ? "blue" : "gray"} statusGroup={null}>
                {policy.custom ? "사용자 지정" : "기본값"}
              </Badge>
            </div>
            <LeadDayChips days={policy.leadDays} />
            {policy.custom ? (
              <MutedNote>{`기본값은 ${formatLeadDays(policy.defaultLeadDays)}입니다.`}</MutedNote>
            ) : null}
          </div>
          {notice ? <FormNotice>{notice}</FormNotice> : null}
          {serverError ? <FormAlert>{serverError}</FormAlert> : null}
          {canEdit ? (
            <div className="flex flex-wrap gap-2">
              <Button variant="outlined" size="form" onClick={startEdit}>
                알림 기간 변경
              </Button>
              {policy.custom ? (
                <Button
                  variant="neutral"
                  size="form"
                  isLoading={mutation.isPending}
                  onClick={() => {
                    setNotice(undefined);
                    setServerError(undefined);
                    mutation.mutate(null);
                  }}
                >
                  기본값으로 되돌리기
                </Button>
              ) : null}
            </div>
          ) : (
            <MutedNote>
              {role === "OWNER"
                ? "지금은 알림 기간을 바꿀 수 없는 상태입니다."
                : "알림 기간은 대표만 바꿀 수 있습니다."}
            </MutedNote>
          )}
        </>
      )}
      <MutedNote>법률상 통보 기한은 계약 내용과 관련 법령을 보고 별도로 확인해 주세요.</MutedNote>
    </div>
  );
}

/** 사무소 관리 화면의 임대 만기 알림 기간 카드. 모든 구성원이 보고 대표만 바꾼다. */
export function ExpiryNoticeCard() {
  const query = useExpiryNoticePolicy();

  return (
    <Card title="임대 만기 알림" description={CARD_DESCRIPTION}>
      {query.isPending ? (
        <p role="status" className="text-caption text-ink-2">
          만기 알림 설정을 불러오는 중입니다.
        </p>
      ) : query.isError ? (
        <div className="flex flex-col gap-3">
          <FormAlert>
            {describeOfficeError(query.error, "만기 알림 설정을 불러오지 못했습니다.")}
          </FormAlert>
          <div>
            <Button variant="outlined" size="form" onClick={() => void query.refetch()}>
              다시 시도
            </Button>
          </div>
        </div>
      ) : (
        <PolicyBody policy={query.data} />
      )}
    </Card>
  );
}
