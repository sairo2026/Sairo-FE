"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import { CustomerCombobox } from "@/features/customer/components/customer-combobox";
import { PropertyCombobox } from "@/features/property/components/property-combobox";
import { WORK_MEMBER_LIMIT } from "@/lib/api/contracts/work-sharing.schema";
import type { SharedTaskCreateRequest } from "@/lib/api/contracts/work-sharing.schema";
import { useIdempotencyKeyHolder } from "@/shared/api/idempotency-key";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import { DateTimeField } from "@/shared/components/ui/date-time-field";
import type { EntityChoice } from "@/shared/components/ui/entity-combobox";
import { Modal } from "@/shared/components/ui/modal";
import { Checkbox } from "@/shared/components/ui/select-field";
import { TextField } from "@/shared/components/ui/text-field";
import { fieldErrorMap, isApiCode } from "@/shared/lib/api-messages";
import { isFreshQuery } from "@/shared/lib/query-fresh";
import {
  blockHeldKeyRepeat,
  isDecidedRejection,
  isWriteOutcomeUnknown,
  withWriteReference,
} from "@/shared/lib/write-outcome";
import { useAssignableMembers } from "@/shared/session/assignable-members";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { readTabPrincipalEpoch } from "@/shared/session/session-principal";
import { createSharedTask } from "../api/work-sharing.api";
import { homeKeys, useMyMembership } from "../hooks/home-queries";
import { describeWorkError } from "../model/messages";
import {
  TASK_MEMO_LIMIT,
  emptyTaskForm,
  toCreateRequest,
  validateTaskForm,
} from "../model/task-form";
import type { TaskFormValues } from "../model/task-form";

const PARTICIPANTS_REQUIRED = "함께 맡을 사람을 한 명 이상 골라 주세요.";

function seoulToday(): string {
  return new Date(new Date().getTime() + 9 * 3_600_000).toISOString().slice(0, 10);
}

export type SharedTaskDialogProps = {
  onClose: () => void;
  onCreated: (title: string, participantCount: number) => void;
};

/** 공유 업무 만들기. 만든 사람이 우선 담당자가 되고, 참여자 중 누구나 목록에서 맡을 수 있다. */
export function SharedTaskDialog({ onClose, onCreated }: SharedTaskDialogProps) {
  const queryClient = useQueryClient();
  const { isReadOnly } = useOfficeAccess();
  const members = useAssignableMembers();
  const me = useMyMembership();
  const [values, setValues] = useState<TaskFormValues>(() => emptyTaskForm("", seoulToday()));
  const [customer, setCustomer] = useState<EntityChoice | null>(null);
  const [property, setProperty] = useState<EntityChoice | null>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string>();
  // 만들어졌는지 모르는 요청. 같은 키로 같은 내용만 다시 보내도록 입력을 잠근다.
  const [unconfirmed, setUnconfirmed] = useState<SharedTaskCreateRequest | null>(null);
  const isUnconfirmed = unconfirmed !== null;
  const [epoch] = useState(() => readTabPrincipalEpoch("member"));
  const keys = useIdempotencyKeyHolder();
  const saving = useRef(false);
  const errorRef = useRef<HTMLDivElement>(null);
  const participantsErrorId = useId();

  useEffect(() => {
    if (formError) errorRef.current?.focus();
  }, [formError]);

  const ready = isFreshQuery(members) && isFreshQuery(me);
  const failed = (members.isError && !members.isFetching) || (me.isError && !me.isFetching);
  // 만든 사람은 서버가 참여자에 더하므로 고를 사람에서 뺀다.
  const myId = me.data?.membershipId;
  const candidates = ready ? (members.data ?? []).filter((item) => item.membershipId !== myId) : [];

  /** 이름이 같은 구성원이 있으면 번호를 붙여 구분한다. */
  function candidateLabel(member: { membershipId: number; displayName: string }): string {
    const isDuplicate =
      candidates.filter((item) => item.displayName === member.displayName).length > 1;
    return isDuplicate
      ? `${member.displayName} (구성원 번호 ${member.membershipId})`
      : member.displayName;
  }

  function set<K extends keyof TaskFormValues>(key: K, value: TaskFormValues[K]) {
    setValues((current) => ({ ...current, [key]: value }));
    setErrors((current) => ({ ...current, [key]: "" }));
  }

  const save = useMutation({
    retry: false,
    mutationFn: (request: SharedTaskCreateRequest) =>
      createSharedTask(request, keys.keyFor(request)),
    onSuccess: async (result, request) => {
      keys.discard();
      if (epoch !== readTabPrincipalEpoch("member")) return;
      onCreated(request.title, result.participantMembershipIds.length);
      await queryClient.invalidateQueries({ queryKey: homeKeys.all });
      onClose();
    },
    onError: (error, request) => {
      if (epoch !== readTabPrincipalEpoch("member")) return;
      // 서버는 권한과 요청 횟수를 먼저 보므로, 다시 확인하다 거절되어도 처음 요청이 실패했다는 뜻은 아니다.
      const isStillUnknown = isUnconfirmed && !isDecidedRejection(error);
      if (isWriteOutcomeUnknown(error) || isStillUnknown) {
        setUnconfirmed(request);
        setFormError(
          withWriteReference(
            "만들어졌는지 확인하지 못했습니다. 아래 ‘다시 확인’을 누르면 같은 업무가 두 번 만들어지지 않습니다.",
            error,
          ),
        );
        void queryClient.invalidateQueries({ queryKey: homeKeys.taskLists });
        return;
      }
      keys.discard();
      setUnconfirmed(null);
      const { membershipIds, participantMembershipIds, ...fields } = fieldErrorMap(error);
      const rejected = membershipIds ?? participantMembershipIds;
      const memberGone = isApiCode(error, "RESOURCE_NOT_FOUND");
      setErrors({
        ...fields,
        ...(rejected || memberGone
          ? {
              participants:
                "고른 사람 중 지금 함께 맡을 수 없는 사람이 있습니다. 다시 골라 주세요.",
            }
          : {}),
      });
      if (rejected || memberGone) {
        setSelected([]);
        void members.refetch();
      }
      setFormError(
        memberGone
          ? "참여자 목록이 바뀌어 만들지 못했습니다. 참여자를 다시 골라 주세요."
          : describeWorkError(error, "공유 업무를 만들지 못했습니다."),
      );
    },
    onSettled: () => {
      saving.current = false;
    },
  });

  function submit() {
    if (saving.current || isReadOnly) return;
    if (epoch !== readTabPrincipalEpoch("member")) {
      setFormError("로그인한 계정이 바뀌었습니다. 창을 닫고 화면을 새로 열어 주세요.");
      return;
    }
    if (unconfirmed) {
      saving.current = true;
      setFormError(undefined);
      save.mutate(unconfirmed);
      return;
    }
    // 담당자는 서버가 만든 사람으로 정하므로 입력 검사에서만 채워 둔다.
    const next = validateTaskForm({ ...values, assigneeMembershipId: "0" });
    if (selected.length === 0) next.participants = PARTICIPANTS_REQUIRED;
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    saving.current = true;
    setFormError(undefined);
    const base = toCreateRequest(values);
    save.mutate({
      title: base.title,
      dueDate: base.dueDate,
      dueTime: base.dueTime,
      relatedCustomerId: base.relatedCustomerId,
      relatedPropertyId: base.relatedPropertyId,
      memo: base.memo,
      participantMembershipIds: selected,
    });
  }

  const busy = save.isPending;
  const locked = busy || isUnconfirmed || isReadOnly;
  const isAlone = ready && candidates.length === 0;

  return (
    <Modal
      isOpen
      size="form"
      title="공유 업무 만들기"
      onClose={busy ? () => undefined : onClose}
      footer={
        <>
          <Button variant="cancel" onClick={onClose} disabled={busy}>
            {isUnconfirmed ? "닫기" : "취소"}
          </Button>
          <Button
            onClick={submit}
            onKeyDown={blockHeldKeyRepeat}
            isLoading={busy}
            disabled={isReadOnly || (!isUnconfirmed && (!ready || isAlone))}
          >
            {isUnconfirmed ? "다시 확인" : "공유 업무 만들기"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-8">
        <FormNotice>
          처음에는 내가 담당자입니다. 참여자 중 한 명이 업무 목록에서 ‘내가 맡기’를 누르면 그 사람이
          담당자가 됩니다.
        </FormNotice>
        {formError ? (
          <div ref={errorRef} tabIndex={-1} className="outline-none">
            <FormAlert>{formError}</FormAlert>
          </div>
        ) : null}
        <TextField
          label="할 일 제목"
          placeholder="업무 제목을 입력해 주세요."
          required
          value={values.title}
          onValueChange={(value) => set("title", value)}
          error={errors.title}
          disabled={locked}
          maxLength={100}
        />
        {/* 결과를 모르는 동안 아래 입력은 잠기므로 다시 불러오기는 잠기는 영역 밖에 둔다. */}
        {failed ? (
          <p role="alert" className="text-caption text-status-danger-text">
            구성원 목록을 불러오지 못했습니다.{" "}
            <button
              type="button"
              className="underline clickable-link"
              onClick={() => {
                void members.refetch();
                void me.refetch();
              }}
            >
              다시 불러오기
            </button>
          </p>
        ) : null}
        <fieldset
          disabled={locked}
          aria-describedby={errors.participants ? participantsErrorId : undefined}
          className="flex min-w-0 flex-col gap-2"
        >
          <legend className="mb-2 text-caption font-semibold text-ink">
            함께 맡을 사람 {selected.length}명 선택
          </legend>
          {failed ? null : !ready ? (
            <p role="status" className="text-caption text-ink-2">
              구성원 목록을 불러오고 있습니다.
            </p>
          ) : isAlone ? (
            <p role="status" className="text-caption text-ink-2">
              함께 맡을 수 있는 구성원이 아직 없습니다. 공유 업무는 승인된 대표와 소속공인중개사만
              함께 맡을 수 있습니다.
            </p>
          ) : (
            <div className="flex max-h-52 flex-col overflow-y-auto rounded-control border border-line px-4 py-2">
              {candidates.map((item) => {
                const checked = selected.includes(item.membershipId);
                return (
                  <Checkbox
                    key={item.membershipId}
                    label={candidateLabel(item)}
                    checked={checked}
                    disabled={locked || (!checked && selected.length >= WORK_MEMBER_LIMIT)}
                    onCheckedChange={(on) => {
                      setSelected((current) =>
                        on
                          ? [...current, item.membershipId]
                          : current.filter((id) => id !== item.membershipId),
                      );
                      setErrors((current) => ({ ...current, participants: "" }));
                    }}
                  />
                );
              })}
            </div>
          )}
          {selected.length >= WORK_MEMBER_LIMIT ? (
            <p className="text-caption text-ink-2">{WORK_MEMBER_LIMIT}명까지 고를 수 있습니다.</p>
          ) : null}
          {errors.participants ? (
            <p id={participantsErrorId} role="alert" className="text-caption text-danger">
              {errors.participants}
            </p>
          ) : null}
        </fieldset>
        <div className="grid grid-cols-1 gap-x-6 gap-y-8 sm:grid-cols-2">
          <DateTimeField
            label="예정일"
            kind="date"
            required
            value={values.dueDate}
            onValueChange={(value) => set("dueDate", value)}
            error={errors.dueDate}
            disabled={locked}
          />
          <DateTimeField
            label="예정 시간 (선택)"
            kind="time"
            value={values.dueTime}
            onValueChange={(value) => set("dueTime", value)}
            error={errors.dueTime}
            disabled={locked}
          />
        </div>
        <CustomerCombobox
          label="관련 고객(선택)"
          value={customer}
          onSelect={(item) => {
            setCustomer({ id: String(item.customerId), label: item.name });
            set("relatedCustomerId", String(item.customerId));
          }}
          onClear={() => {
            setCustomer(null);
            set("relatedCustomerId", "");
          }}
          emptyGuide="관련 고객 없이 만들 수 있습니다. 새 고객은 고객 관리에서 먼저 등록해 주세요."
          disabled={locked}
        />
        <PropertyCombobox
          label="관련 매물(선택)"
          value={property}
          onSelect={(item) => {
            setProperty({ id: String(item.propertyId), label: item.name });
            set("relatedPropertyId", String(item.propertyId));
          }}
          onClear={() => {
            setProperty(null);
            set("relatedPropertyId", "");
          }}
          emptyGuide="관련 매물 없이 만들 수 있습니다. 새 매물은 매물 관리에서 먼저 등록해 주세요."
          disabled={locked}
        />
        <TextField
          label="메모(선택)"
          placeholder="메모를 입력해 주세요."
          value={values.memo}
          onValueChange={(value) => set("memo", value)}
          error={errors.memo}
          hint={`${TASK_MEMO_LIMIT}자까지 입력할 수 있습니다.`}
          disabled={locked}
        />
      </div>
    </Modal>
  );
}
