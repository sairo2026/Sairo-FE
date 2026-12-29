"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { isTemporaryFailure } from "@/shared/api/error-kind";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { MutedNote } from "@/shared/components/feedback/page-parts";
import { Button } from "@/shared/components/ui/button";
import { Chip } from "@/shared/components/ui/chip";
import { Modal } from "@/shared/components/ui/modal";
import { SelectField } from "@/shared/components/ui/select-field";
import { TextField } from "@/shared/components/ui/text-field";
import { formatSeoulDate } from "@/shared/lib/format";
import {
  blockHeldKeyRepeat,
  isWriteOutcomeUnknown,
  withWriteReference,
} from "@/shared/lib/write-outcome";
import { fetchContactHours, saveContactHours } from "../api/inquiry.api";
import type { ContactHours, ContactHoursRequest } from "../api/inquiry.api";
import { activityKeys, useContactHours } from "../hooks/customer-activity-queries";
import { useMemberWrite } from "../hooks/use-member-write";
import {
  TIME_OPTIONS,
  WEEKDAYS,
  WEEKDAY_LABEL,
  addWindows,
  hasSameHours,
  sortWindows,
  summarizeWindows,
  toHoursRequest,
  validateHoursNote,
  windowLabel,
} from "../model/inquiry";
import { describeCustomerError, fieldErrorMap, isApiCode } from "../model/messages";

/** 고객이 알려 준 연락 가능 시간. 안내로만 쓰고 이 시간 밖의 연락을 막지 않는다. */
export function ContactHoursSection({
  customerId,
  canEdit,
}: {
  customerId: number;
  canEdit: boolean;
}) {
  const query = useContactHours(customerId);
  const [isEditing, setIsEditing] = useState(false);
  const [isSaved, setIsSaved] = useState(false);
  // 잠시 실패한 재조회로 적던 창을 닫지 않는다. 권한이 거두어진 오류면 받은 내용까지 거둔다.
  const isBlocked = query.isError && !isTemporaryFailure(query.error);
  const hours = isBlocked ? undefined : query.data;
  return (
    <section aria-labelledby="customer-contact-hours" className="flex flex-col items-start gap-3">
      <h3 id="customer-contact-hours" className="text-body font-semibold text-ink">
        연락 가능 시간
      </h3>
      {query.isPending ? (
        <p role="status" className="text-caption text-ink-2">
          연락 가능 시간을 불러오는 중입니다.
        </p>
      ) : query.isError ? (
        <>
          <FormAlert>
            {describeCustomerError(query.error, "연락 가능 시간을 불러오지 못했습니다.")}
          </FormAlert>
          {hours ? (
            <p className="text-caption text-ink-2">
              아래 내용은 마지막으로 불러온 것이라 지금과 다를 수 있습니다.
            </p>
          ) : null}
          <Button
            variant="outlined"
            size="sm"
            isLoading={query.isFetching}
            onClick={() => void query.refetch()}
          >
            다시 불러오기
          </Button>
        </>
      ) : null}
      {hours ? (
        <>
          {hours.windows.length === 0 && !hours.note ? (
            <MutedNote>적어 둔 연락 가능 시간이 없습니다.</MutedNote>
          ) : (
            <div className="flex min-w-0 flex-col gap-1 text-body text-ink">
              {summarizeWindows(hours.windows).map((line) => (
                <p key={line}>{line}</p>
              ))}
              {hours.note ? <p className="break-words">{hours.note}</p> : null}
              {hours.updatedAt ? (
                <p className="text-caption text-ink-2">{formatSeoulDate(hours.updatedAt)} 저장</p>
              ) : null}
            </div>
          )}
          {isSaved ? <FormNotice>연락 가능 시간을 저장했습니다.</FormNotice> : null}
          {canEdit ? (
            <Button
              variant="outlined"
              size="sm"
              onClick={() => {
                setIsSaved(false);
                setIsEditing(true);
              }}
            >
              {hours.version === 0 ? "연락 가능 시간 적기" : "연락 가능 시간 고치기"}
            </Button>
          ) : null}
          {isEditing ? (
            <ContactHoursDialog
              customerId={customerId}
              hours={hours}
              onClose={() => setIsEditing(false)}
              onSaved={() => {
                setIsEditing(false);
                setIsSaved(true);
              }}
            />
          ) : null}
        </>
      ) : null}
    </section>
  );
}

const TIME_CHOICES = TIME_OPTIONS.map((value) => ({ value, label: value }));

function ContactHoursDialog({
  customerId,
  hours,
  onClose,
  onSaved,
}: {
  customerId: number;
  hours: ContactHours;
  onClose: () => void;
  onSaved: () => void;
}) {
  const queryClient = useQueryClient();
  // 창이 열린 뒤에는 이 창이 version을 쥔다. 밖에서 다시 받아져도 적던 내용이 다른 version으로 저장되지 않는다.
  const [version, setVersion] = useState(hours.version);
  const [windows, setWindows] = useState(() => sortWindows(hours.windows));
  const [note, setNote] = useState(hours.note ?? "");
  const [days, setDays] = useState<string[]>([]);
  const [from, setFrom] = useState("10:00");
  const [to, setTo] = useState("18:00");
  const [windowError, setWindowError] = useState<string>();
  const [noteError, setNoteError] = useState<string>();
  const [formError, setFormError] = useState<string>();
  const [unresolved, setUnresolved] = useState<ContactHoursRequest | null>(null);
  const [isConflict, setIsConflict] = useState(false);
  const write = useMemberWrite(onClose);

  async function finish(saved: ContactHours) {
    queryClient.setQueryData(activityKeys.contactHours(customerId), saved);
    onSaved();
    await queryClient.invalidateQueries({ queryKey: activityKeys.contactHours(customerId) });
  }

  function add() {
    const result = addWindows(windows, days, from, to);
    if ("error" in result) {
      setWindowError(result.error);
      return;
    }
    setWindows(result.windows);
    setDays([]);
    setWindowError(undefined);
  }

  async function save() {
    const nextNoteError = validateHoursNote(note);
    setNoteError(nextNoteError);
    setFormError(undefined);
    if (nextNoteError) return;
    if (days.length > 0) {
      setWindowError("고른 요일이 아직 들어가지 않았습니다. ‘시간 넣기’를 먼저 눌러 주세요.");
      return;
    }
    const request = toHoursRequest(windows, note);
    const result = await write.run((signal) =>
      saveContactHours(customerId, request, version, signal),
    );
    if (result.status === "done") {
      await finish(result.value);
    } else if (result.status === "failed") {
      if (isWriteOutcomeUnknown(result.error)) {
        setUnresolved(request);
        setFormError(withWriteReference("저장되었는지 아직 확인하지 못했습니다.", result.error));
        return;
      }
      const mapped = fieldErrorMap(result.error);
      setWindowError(mapped.windows);
      setNoteError(mapped.note);
      setIsConflict(isApiCode(result.error, "VERSION_CONFLICT"));
      setFormError(describeCustomerError(result.error, "연락 가능 시간을 저장하지 못했습니다."));
    }
  }

  async function readLatest(): Promise<ContactHours | null> {
    setFormError(undefined);
    const result = await write.run((signal) => fetchContactHours(customerId, signal));
    if (result.status === "done") return result.value;
    if (result.status === "failed") {
      setFormError(
        describeCustomerError(result.error, "최신 내용을 확인하지 못했습니다. 다시 확인해 주세요."),
      );
    }
    return null;
  }

  async function checkSaved(sent: ContactHoursRequest) {
    const latest = await readLatest();
    if (!latest) return;
    if (latest.version === version) {
      setUnresolved(null);
      setFormError("아직 저장되지 않았습니다. 저장을 다시 눌러 주세요.");
    } else if (hasSameHours(latest, sent)) {
      await finish(latest);
    } else {
      setUnresolved(null);
      setIsConflict(true);
      setFormError("그 사이 내용이 바뀌었습니다. 최신 내용을 확인한 뒤 다시 저장해 주세요.");
    }
  }

  async function reload() {
    const latest = await readLatest();
    if (!latest) return;
    setVersion(latest.version);
    setWindows(sortWindows(latest.windows));
    setNote(latest.note ?? "");
    setDays([]);
    setWindowError(undefined);
    setNoteError(undefined);
    setIsConflict(false);
  }

  const isLocked = write.isPending || unresolved !== null || isConflict;
  return (
    <Modal
      isOpen
      size="form"
      title="연락 가능 시간"
      onClose={() => {
        if (!write.isPending) onClose();
      }}
    >
      <form
        noValidate
        className="flex flex-col gap-5 pb-2"
        onSubmit={(event) => {
          event.preventDefault();
          void (unresolved ? checkSaved(unresolved) : isConflict ? reload() : save());
        }}
      >
        <p className="text-caption text-ink-2">
          고객이 연락받기 편하다고 알려 준 시간을 적어 둡니다. 이 시간이 아니어도 연락은 할 수
          있습니다.
        </p>
        <fieldset className="flex min-w-0 flex-col gap-5" disabled={isLocked}>
          {windows.length === 0 ? (
            <MutedNote>아직 넣은 시간이 없습니다.</MutedNote>
          ) : (
            <ul aria-label="넣은 시간" className="flex flex-col gap-2">
              {windows.map((window) => {
                const label = windowLabel(window);
                return (
                  <li
                    key={label}
                    className="flex items-center justify-between gap-3 text-body text-ink"
                  >
                    {label}
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`${label} 빼기`}
                      onClick={() =>
                        setWindows((existing) =>
                          existing.filter((item) => windowLabel(item) !== label),
                        )
                      }
                    >
                      빼기
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="flex flex-col gap-4 rounded-card-flat bg-surface p-4">
            <div role="group" aria-label="요일" className="flex flex-wrap gap-2">
              {WEEKDAYS.map((day) => (
                <Chip
                  key={day}
                  isSelected={days.includes(day)}
                  onClick={() => {
                    setWindowError(undefined);
                    setDays((existing) =>
                      existing.includes(day)
                        ? existing.filter((item) => item !== day)
                        : [...existing, day],
                    );
                  }}
                >
                  {WEEKDAY_LABEL[day]}
                </Chip>
              ))}
            </div>
            <div className="flex flex-wrap items-end gap-4">
              <SelectField
                label="시작"
                value={from}
                options={TIME_CHOICES.slice(0, -1)}
                onValueChange={setFrom}
              />
              <SelectField
                label="끝"
                value={to}
                options={TIME_CHOICES.slice(1)}
                onValueChange={setTo}
              />
              <Button variant="outlined" size="action" onClick={add}>
                시간 넣기
              </Button>
            </div>
            {windowError ? (
              <p role="alert" className="text-caption text-danger">
                {windowError}
              </p>
            ) : null}
          </div>
          <TextField
            label="메모 (선택)"
            hint="예: 문자 먼저. 비밀번호나 출입 번호는 적지 마세요."
            autoComplete="off"
            value={note}
            onValueChange={setNote}
            error={noteError}
          />
        </fieldset>
        {formError ? <FormAlert>{formError}</FormAlert> : null}
        {unresolved ? (
          <FormNotice>
            ‘저장 결과 확인’을 누르면 저장되었는지 확인하며 두 번 저장되지 않습니다.
          </FormNotice>
        ) : null}
        <div className="flex flex-wrap items-center justify-center gap-3">
          <Button variant="cancel" disabled={write.isPending} onClick={onClose}>
            닫기
          </Button>
          <Button type="submit" isLoading={write.isPending} onKeyDown={blockHeldKeyRepeat}>
            {unresolved ? "저장 결과 확인" : isConflict ? "최신 내용 불러오기" : "저장"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
