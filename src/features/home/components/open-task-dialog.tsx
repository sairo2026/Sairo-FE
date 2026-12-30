"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { CustomerCombobox } from "@/features/customer/components/customer-combobox";
import { PropertyCombobox } from "@/features/property/components/property-combobox";
import type { OpenTaskCreateRequest } from "@/lib/api/contracts/open-task.schema";
import { useIdempotencyKeyHolder } from "@/shared/api/idempotency-key";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import { DateTimeField } from "@/shared/components/ui/date-time-field";
import type { EntityChoice } from "@/shared/components/ui/entity-combobox";
import { Modal } from "@/shared/components/ui/modal";
import { TextField } from "@/shared/components/ui/text-field";
import { fieldErrorMap } from "@/shared/lib/api-messages";
import {
  blockHeldKeyRepeat,
  isDecidedRejection,
  isWriteOutcomeUnknown,
  withWriteReference,
} from "@/shared/lib/write-outcome";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { readTabPrincipalEpoch } from "@/shared/session/session-principal";
import { createOpenTask } from "../api/open-tasks.api";
import { homeKeys } from "../hooks/home-queries";
import { describeWorkError } from "../model/messages";
import {
  TASK_MEMO_LIMIT,
  emptyTaskForm,
  toCreateRequest,
  validateTaskForm,
} from "../model/task-form";
import type { TaskFormValues } from "../model/task-form";

/** 서버는 멱등 키를 24시간 보관한다. 그 뒤에 같은 키로 보내면 새 업무가 만들어지므로 조금 먼저 멈춘다. */
const KEY_TTL_MS = 23 * 60 * 60_000;

function seoulToday(): string {
  return new Date(new Date().getTime() + 9 * 3_600_000).toISOString().slice(0, 10);
}

type Attempt = { request: OpenTaskCreateRequest; sentAt: number };

/** 보낸 지 오래되어 같은 키로 결과를 확인할 수 없다. 서버에 보내지 않았다. */
class KeyExpiredError extends Error {}

/** 맡을 사람을 정하지 않은 새 업무를 올린다. */
export function OpenTaskDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (title: string) => void;
}) {
  const queryClient = useQueryClient();
  const { isReadOnly } = useOfficeAccess();
  const [values, setValues] = useState<TaskFormValues>(() => emptyTaskForm("", seoulToday()));
  const [customer, setCustomer] = useState<EntityChoice | null>(null);
  const [property, setProperty] = useState<EntityChoice | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string>();
  // 만들어졌는지 모르는 요청. 같은 키로 같은 내용만 다시 보내도록 입력을 잠근다.
  const [unconfirmed, setUnconfirmed] = useState<Attempt | null>(null);
  const [isExpired, setIsExpired] = useState(false);
  const isUnconfirmed = unconfirmed !== null;
  const [epoch] = useState(() => readTabPrincipalEpoch("member"));
  const keys = useIdempotencyKeyHolder();
  const saving = useRef(false);
  const errorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (formError) errorRef.current?.focus();
  }, [formError]);

  function set<K extends keyof TaskFormValues>(key: K, value: TaskFormValues[K]) {
    setValues((current) => ({ ...current, [key]: value }));
    setErrors((current) => ({ ...current, [key]: "" }));
  }

  const save = useMutation({
    retry: false,
    mutationFn: async ({ request, sentAt }: Attempt) => {
      // 연결을 기다리느라 늦게 실행될 수 있으므로 누른 때가 아니라 보내기 직전에 본다.
      if (new Date().getTime() - sentAt >= KEY_TTL_MS) throw new KeyExpiredError();
      return createOpenTask(request, keys.keyFor(request));
    },
    onSuccess: async (_result, { request }) => {
      keys.discard();
      if (epoch !== readTabPrincipalEpoch("member")) return;
      onClose();
      onCreated(request.title);
      await queryClient.invalidateQueries({ queryKey: homeKeys.all });
    },
    onError: (error, attempt) => {
      if (epoch !== readTabPrincipalEpoch("member")) return;
      if (error instanceof KeyExpiredError) {
        keys.discard();
        if (isUnconfirmed) {
          setIsExpired(true);
          setFormError(
            "보낸 지 하루 가까이 지나 결과를 자동으로 확인할 수 없습니다. 창을 닫고 업무 목록에 같은 업무가 있는지 확인해 주세요.",
          );
        } else {
          setFormError(
            "연결을 기다리는 동안 시간이 오래 지나 업무를 올리지 않았습니다. 내용을 확인한 뒤 다시 올려 주세요.",
          );
        }
        return;
      }
      // 서버는 권한과 요청 횟수를 먼저 보므로, 다시 확인하다 거절되어도 처음 요청이 실패했다는 뜻은 아니다.
      if (isWriteOutcomeUnknown(error) || (isUnconfirmed && !isDecidedRejection(error))) {
        setUnconfirmed(attempt);
        setFormError(
          withWriteReference(
            "올라갔는지 확인하지 못했습니다. 아래 ‘다시 확인’을 누르면 같은 업무가 두 번 만들어지지 않습니다.",
            error,
          ),
        );
        void queryClient.invalidateQueries({ queryKey: homeKeys.all });
        return;
      }
      keys.discard();
      setUnconfirmed(null);
      setErrors(fieldErrorMap(error));
      setFormError(describeWorkError(error, "업무를 올리지 못했습니다."));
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
    // 담당자는 서버가 올린 사람으로 정하므로 입력 검사에서만 채워 둔다.
    const next = validateTaskForm({ ...values, assigneeMembershipId: "0" });
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    saving.current = true;
    setFormError(undefined);
    const base = toCreateRequest(values);
    save.mutate({
      request: {
        title: base.title,
        dueDate: base.dueDate,
        dueTime: base.dueTime,
        relatedCustomerId: base.relatedCustomerId,
        relatedPropertyId: base.relatedPropertyId,
        memo: base.memo,
      },
      sentAt: new Date().getTime(),
    });
  }

  const busy = save.isPending;
  const locked = busy || isUnconfirmed || isReadOnly;

  return (
    <Modal
      isOpen
      size="form"
      title="업무 올리기"
      onClose={busy ? () => undefined : onClose}
      footer={
        <>
          <Button variant="cancel" onClick={onClose} disabled={busy}>
            {isUnconfirmed ? "닫기" : "취소"}
          </Button>
          {isExpired ? null : (
            <Button
              onClick={submit}
              onKeyDown={blockHeldKeyRepeat}
              isLoading={busy}
              disabled={isReadOnly}
            >
              {isUnconfirmed ? "다시 확인" : "올리기"}
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-8">
        <FormNotice>
          대표와 소속공인중개사 중 먼저 맡은 사람이 담당자가 됩니다. 그때까지는 내가 담당자입니다.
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
          emptyGuide="관련 고객 없이 올릴 수 있습니다. 새 고객은 고객 관리에서 먼저 등록해 주세요."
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
          emptyGuide="관련 매물 없이 올릴 수 있습니다. 새 매물은 매물 관리에서 먼저 등록해 주세요."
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
