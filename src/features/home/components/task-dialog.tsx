"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useId, useState } from "react";
import type { TaskListResponse } from "@/lib/api/contracts/work.schema";
import { listCustomerSlice } from "@/features/customer/api/customer.api";
import { usePropertySlice } from "@/features/property/hooks/property-queries";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import { DateTimeField } from "@/shared/components/ui/date-time-field";
import { Modal } from "@/shared/components/ui/modal";
import { SelectField } from "@/shared/components/ui/select-field";
import { TextField } from "@/shared/components/ui/text-field";
import { useInlineAlertDialog } from "@/shared/hooks/use-inline-alert-dialog";
import { fieldErrorMap, isApiCode } from "@/shared/lib/api-messages";
import { useAssignableMembers } from "@/shared/session/assignable-members";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { createTask, deleteTask, updateTask } from "../api/home.api";
import { homeKeys, useMyMembership } from "../hooks/home-queries";
import { TASK_SOURCE_LABEL, TASK_STATUS_LABEL, isAutoTask } from "../model/labels";
import { describeWorkError } from "../model/messages";
import {
  TASK_MEMO_LIMIT,
  emptyTaskForm,
  toCreateRequest,
  validateTaskForm,
} from "../model/task-form";
import type { TaskFormValues } from "../model/task-form";

export type TaskItem = TaskListResponse["items"][number];

/** 자동으로 만들어진 업무의 담당자를 바꾸려면 어디를 고쳐야 하는지. 계약 업무는 체결 뒤 바꾸는 화면이 없다. */
const AUTO_ASSIGNEE_GUIDE: Record<string, string> = {
  VISIT: "담당자를 바꾸려면 방문 조율 상세의 '담당자 변경'에서 바꿔 주세요.",
  CONTRACT_BALANCE: "담당자는 계약의 담당자를 따르며 이 화면에서 바꿀 수 없습니다.",
  CONTRACT_MATURITY: "담당자는 계약의 담당자를 따르며 이 화면에서 바꿀 수 없습니다.",
};

function seoulToday(): string {
  return new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);
}

function fromTask(task: TaskItem): TaskFormValues {
  return {
    title: task.title,
    assigneeMembershipId: String(task.assigneeMembershipId),
    dueDate: task.dueDate,
    dueTime: task.dueTime?.slice(0, 5) ?? "",
    relatedCustomerId: task.relatedCustomerId ? String(task.relatedCustomerId) : "",
    relatedPropertyId: task.relatedPropertyId ? String(task.relatedPropertyId) : "",
    memo: task.memo ?? "",
  };
}

/** 저장한 업무가 다른 사람에게 배정되었을 때 목록 화면이 안내하려고 받는 정보. */
export type TaskReassignment = {
  title: string;
  assigneeMembershipId: number;
  assigneeName: string;
  /** 새로 만든 업무이면 참, 기존 업무의 담당자를 바꾼 것이면 거짓이다. */
  isCreated: boolean;
};

export type TaskDialogProps = {
  task: TaskItem | null;
  isOpen: boolean;
  onClose: () => void;
  /** 다른 사용자가 먼저 고쳐 저장이 거절되었을 때, 목록을 다시 받아 이 업무의 최신 내용으로 창을 바꾼다. */
  onReload?: (taskId: number) => Promise<void>;
  onReassigned?: (change: TaskReassignment) => void;
};

export function TaskDialog(props: TaskDialogProps) {
  if (!props.isOpen) return null;
  // 최신 내용을 불러와 version이 바뀌면 창을 새로 열어 입력칸을 그 내용으로 되돌린다.
  const key = props.task ? `${props.task.taskId}:${props.task.version}` : "new";
  return <TaskDialogBody key={key} {...props} />;
}

function TaskDialogBody({ task, onClose, onReload, onReassigned }: TaskDialogProps) {
  const deleteMessageId = useId();
  const queryClient = useQueryClient();
  const { role, isReadOnly } = useOfficeAccess();
  const isDeputy = role === "DEPUTY";
  const members = useAssignableMembers();
  const me = useMyMembership();
  const customers = useQuery({
    queryKey: homeKeys.taskCustomers,
    queryFn: () => listCustomerSlice({ page: 0, size: 100 }),
    enabled: !isDeputy,
  });
  const properties = usePropertySlice({ page: 0, size: 100 }, !isDeputy);
  const isEdit = task !== null;
  const auto = task ? isAutoTask(task.sourceType) : false;
  const [values, setValues] = useState<TaskFormValues>(() =>
    task ? fromTask(task) : emptyTaskForm("", seoulToday()),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string>();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [isConflict, setIsConflict] = useState(false);
  const [isReloading, setIsReloading] = useState(false);
  const closeConfirmDelete = useCallback(() => setConfirmDelete(false), []);
  const confirmDeleteRef = useInlineAlertDialog(confirmDelete, closeConfirmDelete);

  const myId = me.data ? String(me.data.membershipId) : "";
  const assignee = values.assigneeMembershipId || (isEdit ? "" : myId);

  function set<K extends keyof TaskFormValues>(key: K, value: TaskFormValues[K]) {
    setValues((current) => ({ ...current, [key]: value }));
    setErrors((current) => ({ ...current, [key]: "" }));
  }

  async function done() {
    await queryClient.invalidateQueries({ queryKey: homeKeys.all });
    onClose();
  }

  function onFail(error: unknown, fallback: string) {
    setErrors((current) => ({ ...current, ...fieldErrorMap(error) }));
    setFormError(describeWorkError(error, fallback));
    if (isApiCode(error, "VERSION_CONFLICT")) {
      // 이 창이 쥔 version은 낡았다. 그대로 다시 저장하면 같은 거절이 반복되므로 최신 내용을 확인하게 한다.
      setIsConflict(true);
      void queryClient.invalidateQueries({ queryKey: homeKeys.taskLists });
    }
  }

  async function reload() {
    if (!task || !onReload) return;
    setIsReloading(true);
    try {
      await onReload(task.taskId);
      // 내용이 그대로여서 창이 새로 열리지 않아도 다시 시도할 수 있게 한다.
      setIsConflict(false);
      setFormError(undefined);
    } finally {
      setIsReloading(false);
    }
  }

  const save = useMutation({
    mutationFn: async () => {
      const request = toCreateRequest({ ...values, assigneeMembershipId: assignee });
      if (!task) return createTask(request);
      if (auto) return updateTask(task.taskId, task.version, { memo: request.memo });
      return updateTask(task.taskId, task.version, request);
    },
    onSuccess: async () => {
      const name = memberOptions.find((item) => item.value === assignee)?.label ?? "";
      const changed = task
        ? !auto && assignee !== String(task.assigneeMembershipId)
        : assignee !== myId;
      if (changed && name !== "") {
        onReassigned?.({
          title: values.title.trim(),
          assigneeMembershipId: Number(assignee),
          assigneeName: name,
          isCreated: task === null,
        });
      }
      await done();
    },
    onError: (error) => onFail(error, "업무를 저장하지 못했습니다."),
  });

  const toggle = useMutation({
    mutationFn: () => {
      if (!task) throw new Error("대상 업무가 없습니다.");
      return updateTask(task.taskId, task.version, {
        status: task.status === "DONE" ? "TODO" : "DONE",
      });
    },
    onSuccess: done,
    onError: (error) => onFail(error, "업무 상태를 바꾸지 못했습니다."),
  });

  const remove = useMutation({
    mutationFn: () => {
      if (!task) throw new Error("대상 업무가 없습니다.");
      return deleteTask(task.taskId, task.version);
    },
    onSuccess: done,
    onError: (error) => {
      setConfirmDelete(false);
      onFail(error, "업무를 삭제하지 못했습니다.");
    },
  });

  function submit() {
    const next = validateTaskForm({ ...values, assigneeMembershipId: assignee });
    if (auto) {
      delete next.title;
      delete next.dueDate;
      delete next.assigneeMembershipId;
    }
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    setFormError(undefined);
    save.mutate();
  }

  const memberOptions = (members.data ?? []).map((item) => ({
    value: String(item.membershipId),
    label: item.displayName,
  }));
  if (me.data && !memberOptions.some((item) => item.value === myId)) {
    memberOptions.unshift({ value: myId, label: "나" });
  }
  if (task && !memberOptions.some((item) => item.value === String(task.assigneeMembershipId))) {
    memberOptions.push({ value: String(task.assigneeMembershipId), label: task.assigneeName });
  }
  const customerOptions = (customers.data?.items ?? []).map((item) => ({
    value: String(item.customerId),
    label: item.name,
  }));
  const propertyOptions = (properties.data?.items ?? []).map((item) => ({
    value: String(item.propertyId),
    label: item.name,
  }));
  const busy = save.isPending || toggle.isPending || remove.isPending || isReloading;
  // 낡은 version으로는 저장해도 다시 거절된다. 최신 내용을 불러오거나 창을 닫을 때까지 막는다.
  const locked = busy || isReadOnly || (isConflict && onReload !== undefined);

  return (
    <Modal
      isOpen
      size="form"
      title={isEdit ? "업무 수정" : "오늘의 업무 생성"}
      onClose={onClose}
      footer={
        <>
          {task && !auto ? (
            <Button variant="ghost" onClick={() => setConfirmDelete(true)} disabled={locked}>
              삭제
            </Button>
          ) : null}
          {task ? (
            <Button
              variant="outlined"
              onClick={() => toggle.mutate()}
              isLoading={toggle.isPending}
              disabled={locked}
            >
              {task.status === "DONE" ? "완료 취소" : "완료 처리"}
            </Button>
          ) : null}
          <Button variant="cancel" onClick={onClose} disabled={busy}>
            취소
          </Button>
          <Button onClick={submit} isLoading={save.isPending} disabled={locked}>
            {isEdit ? "저장" : "업무 생성"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-8">
        {formError ? <FormAlert>{formError}</FormAlert> : null}
        {isConflict && task && onReload ? (
          <div className="flex flex-col items-start gap-2">
            <p className="text-caption text-ink-2">
              최신 내용을 불러오면 지금 입력한 내용은 사라지고, 다른 사용자가 바꾼 내용이 그대로
              보입니다. 확인한 뒤 필요한 부분을 다시 고쳐 저장해 주세요.
            </p>
            <Button
              variant="outlined"
              size="sm"
              onClick={() => void reload()}
              isLoading={isReloading}
            >
              최신 내용 불러오기
            </Button>
          </div>
        ) : null}
        {task && auto ? (
          <FormNotice>
            {TASK_SOURCE_LABEL[task.sourceType] ?? "자동 생성"} 업무입니다. 제목·예정일·담당자는
            원천이 바뀌면 함께 갱신되어 고칠 수 없고 삭제할 수 없습니다. 완료 처리와 완료 취소, 메모
            입력만 가능합니다.
            {AUTO_ASSIGNEE_GUIDE[task.sourceType] ? ` ${AUTO_ASSIGNEE_GUIDE[task.sourceType]}` : ""}
          </FormNotice>
        ) : null}
        {task ? (
          <p className="text-caption text-ink-2">
            현재 상태: {TASK_STATUS_LABEL[task.status] ?? task.status}
          </p>
        ) : null}
        <TextField
          label="할 일 제목"
          placeholder="업무 제목을 입력해 주세요."
          required
          value={values.title}
          onValueChange={(v) => set("title", v)}
          error={errors.title}
          disabled={auto}
          maxLength={100}
        />
        <div className="grid grid-cols-1 gap-x-6 gap-y-8 sm:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-2">
            <SelectField
              label="담당자"
              required
              value={assignee}
              options={memberOptions}
              placeholder="담당자 선택"
              layout="block"
              onValueChange={(v) => set("assigneeMembershipId", v)}
              error={errors.assigneeMembershipId}
              disabled={auto || isDeputy}
            />
            {members.isError && !isDeputy ? (
              <p role="status" className="text-caption text-ink-2">
                구성원 목록을 불러오지 못해 본인만 선택할 수 있습니다. 창을 닫고 다시 열어 주세요.
              </p>
            ) : null}
          </div>
          <DateTimeField
            label="예정일"
            kind="date"
            required
            value={values.dueDate}
            onValueChange={(v) => set("dueDate", v)}
            error={errors.dueDate}
            disabled={auto}
          />
          <DateTimeField
            label="예정 시간 (선택)"
            kind="time"
            value={values.dueTime}
            onValueChange={(v) => set("dueTime", v)}
            error={errors.dueTime}
            disabled={auto}
          />
          {isDeputy ? null : (
            <SelectField
              label="관련 고객(선택)"
              value={values.relatedCustomerId}
              options={customerOptions}
              placeholder="선택 안 함"
              layout="block"
              onValueChange={(v) => set("relatedCustomerId", v)}
              disabled={auto}
            />
          )}
        </div>
        {isDeputy ? (
          <FormNotice>이 계정은 본인 업무만 만들고 고칠 수 있습니다.</FormNotice>
        ) : (
          <SelectField
            label="관련 매물(선택)"
            value={values.relatedPropertyId}
            options={propertyOptions}
            placeholder="선택 안 함"
            layout="block"
            onValueChange={(v) => set("relatedPropertyId", v)}
            disabled={auto}
          />
        )}
        <TextField
          label="메모(선택)"
          placeholder="메모를 입력해 주세요."
          value={values.memo}
          onValueChange={(v) => set("memo", v)}
          error={errors.memo}
          hint={`${TASK_MEMO_LIMIT}자까지 입력할 수 있습니다.`}
        />
        {confirmDelete ? (
          <div
            ref={confirmDeleteRef}
            role="alertdialog"
            aria-label="업무 삭제 확인"
            aria-describedby={deleteMessageId}
            tabIndex={-1}
            className="rounded-control border border-line p-4 outline-none"
          >
            <p id={deleteMessageId} className="text-body text-ink">
              이 업무를 삭제하시겠습니까? 삭제하면 되돌릴 수 없습니다.
            </p>
            <div className="mt-3 flex gap-2">
              <Button variant="cancel" size="sm" onClick={() => setConfirmDelete(false)}>
                취소
              </Button>
              <Button size="sm" onClick={() => remove.mutate()} isLoading={remove.isPending}>
                삭제 확인
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
