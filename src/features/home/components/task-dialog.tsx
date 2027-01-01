"use client";

import { WriteReview } from "@/shared/components/feedback/write-review";
import { WorkHistory } from "@/shared/components/work-history";
import { WorkShares } from "@/shared/components/work-shares";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { TaskListResponse } from "@/lib/api/contracts/work.schema";
import { CustomerCombobox } from "@/features/customer/components/customer-combobox";
import { PropertyCombobox } from "@/features/property/components/property-combobox";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { RecordPermissionNotice } from "@/shared/components/feedback/record-permission";
import { Button } from "@/shared/components/ui/button";
import { DateTimeField } from "@/shared/components/ui/date-time-field";
import type { EntityChoice } from "@/shared/components/ui/entity-combobox";
import { Modal } from "@/shared/components/ui/modal";
import { MemberSelectField } from "@/shared/components/ui/member-select-field";
import { SelectField } from "@/shared/components/ui/select-field";
import { TextField } from "@/shared/components/ui/text-field";
import { useInlineAlertDialog } from "@/shared/hooks/use-inline-alert-dialog";
import { fieldErrorMap, isApiCode } from "@/shared/lib/api-messages";
import { isHiddenRecordName, withoutHiddenLinks } from "@/shared/lib/hidden-record";
import { isFreshQuery } from "@/shared/lib/query-fresh";
import { describeScopeDenied } from "@/shared/lib/record-scope-copy";
import {
  blockHeldKeyRepeat,
  describeWriteOutcomeUnknown,
  isWriteOutcomeUnknown,
} from "@/shared/lib/write-outcome";
import { useAssignableMembers } from "@/shared/session/assignable-members";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { useRecordPermission } from "@/shared/session/record-permission";
import { useRecordScope } from "@/shared/session/record-scope";
import { useWorkFeature } from "@/shared/session/work-features";
import { customerKeys } from "@/features/customer/hooks/customer-queries";
import { listTasks, createTask, deleteTask, updateTask } from "../api/home.api";
import { homeKeys, useMyMembership } from "../hooks/home-queries";
import { TASK_SOURCE_LABEL, TASK_STATUS_LABEL, isAutoTask, isContractTask } from "../model/labels";
import { describeWorkError } from "../model/messages";
import type { OpenTaskActions } from "../hooks/use-open-tasks";
import type { OpenTaskAction } from "../model/open-task";
import type { TaskReload } from "../model/task-reload";
import {
  TASK_MEMO_LIMIT,
  emptyTaskForm,
  toCreateRequest,
  validateTaskForm,
} from "../model/task-form";
import type { TaskFormValues } from "../model/task-form";
import { TASK_IMPORTANCE_OPTIONS, readImportance } from "../model/importance";
import type { TaskImportance } from "../model/importance";
import { OpenTaskSection } from "./open-task-section";

export type TaskItem = TaskListResponse["items"][number] & { importance?: string | null };

/** 자동으로 만들어진 업무의 담당자를 바꾸려면 어디를 고쳐야 하는지. 계약 업무는 체결 뒤 바꾸는 화면이 없다. */
function autoAssigneeGuide(sourceType: string, isDeputy: boolean): string | null {
  if (sourceType === "VISIT") {
    // 방문 조율의 담당자 변경은 대표와 직원만 쓸 수 있다. 본인 업무만 보는 계정에는 그 칸이 없다.
    return isDeputy
      ? "담당자 변경은 대표에게 요청해 주세요."
      : "담당자를 바꾸려면 방문 조율 상세의 '담당자 변경'에서 바꿔 주세요.";
  }
  if (isContractTask(sourceType)) {
    return "담당자는 계약의 담당자를 따르며 이 화면에서 바꿀 수 없습니다.";
  }
  return null;
}

/** 폼의 id와 표시 이름으로 선택값 한 줄을 만든다. id가 비어 있으면 선택하지 않은 것이다. */
function relatedChoice(id: string, label: string | null | undefined, fallback: string) {
  if (id === "") return null;
  return { id, label: label ?? fallback } satisfies EntityChoice;
}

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
    importance: readImportance(task.importance) ?? "",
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
  /**
   * 다른 사용자가 먼저 고쳐 저장이 거절되었을 때, 목록을 다시 받아 이 업무의 최신 상태를 판정한다.
   * 판정이 gone이면 부르는 쪽이 창을 닫고 이유를 알린다.
   */
  onReload?: (taskId: number, knownVersion: number) => Promise<TaskReload>;
  onReassigned?: (change: TaskReassignment) => void;
  /** 나눠 맡는 업무를 쓰는 화면에서만 준다. 동작을 고르면 부르는 쪽이 창을 닫고 처리한다. */
  openTasks?: Pick<OpenTaskActions, "stateOf" | "actionsOf">;
  onOpenTaskAction?: (action: OpenTaskAction, task: TaskItem) => void;
  /** 새 업무 창을 열 때 미리 골라 둘 관련 고객과 매물. 열린 뒤에는 사용자가 바꾼 값을 따른다. */
  initialRelated?: { customer?: EntityChoice; property?: EntityChoice };
  /** 새 업무를 저장한 뒤, 업무 목록이 없는 화면에서 결과를 알리려고 받는다. */
  onCreated?: () => void;
};

function HiddenLinkHint() {
  return (
    <p className="text-caption text-ink-2">
      볼 수 없는 기록이라 바꿀 수 없습니다. 저장해도 지금 연결은 그대로 유지됩니다.
    </p>
  );
}

export function TaskDialog(props: TaskDialogProps) {
  if (!props.isOpen) return null;
  return <TaskDialogBody key={props.task?.taskId ?? "new"} {...props} />;
}

function TaskDialogBody({
  task: initialTask,
  onClose,
  onReload,
  onReassigned,
  openTasks,
  onOpenTaskAction,
  initialRelated,
  onCreated,
}: TaskDialogProps) {
  // 창이 열린 뒤에는 이 창이 업무를 쥔다. 밖에서 목록이 다시 받아져도 사용자 동작 없이 입력이 지워지지 않는다.
  const [task, setTask] = useState(initialTask);
  const deleteMessageId = useId();
  const queryClient = useQueryClient();
  const { role, isReadOnly } = useOfficeAccess();
  const isDeputy = role === "DEPUTY";
  const members = useAssignableMembers();
  const me = useMyMembership();
  const isEdit = task !== null;
  const { isNarrowed } = useRecordScope();
  const hasImportance = useWorkFeature("taskImportance").status === "on";
  const permission = useRecordPermission(
    "TASK",
    task?.taskId ?? null,
    task?.assigneeMembershipId ?? null,
  );
  const isCustomerHidden = isHiddenRecordName(task?.relatedCustomerName);
  const isPropertyHidden = isHiddenRecordName(task?.relatedPropertyName);
  const auto = task ? isAutoTask(task.sourceType) : false;
  const [values, setValues] = useState<TaskFormValues>(() =>
    task
      ? fromTask(task)
      : {
          ...emptyTaskForm("", seoulToday()),
          relatedCustomerId: initialRelated?.customer?.id ?? "",
          relatedPropertyId: initialRelated?.property?.id ?? "",
        },
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string>();
  // 새 업무 저장의 응답을 받지 못해 서버가 만들었는지 모르는 상태. 같은 내용을 다시 저장하면 업무와 배정 알림이 중복될 수 있다.
  const [isCreateUnconfirmed, setIsCreateUnconfirmed] = useState(false);
  // 저장 중 다시 눌러도 요청이 한 번만 나가게 하는 즉시 잠금. 시간 기준 잠금(guardDoubleClick)은 충돌 복구 뒤 바로 다시 저장하는 정상 입력까지 삼켜 쓰지 않는다.
  const saving = useRef(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [isConflict, setIsConflict] = useState(false);
  const [isReloading, setIsReloading] = useState(false);
  const [reloadFailed, setReloadFailed] = useState(false);
  const recoveryRef = useRef<HTMLDivElement>(null);
  const statusRef = useRef<HTMLParagraphElement>(null);
  // 최신 내용을 불러온 직후, 사라진 복구 버튼 대신 갱신된 내용으로 포커스를 옮기려는 표시.
  const [reloadedAt, setReloadedAt] = useState(0);
  const closeConfirmDelete = useCallback(() => setConfirmDelete(false), []);
  const confirmDeleteRef = useInlineAlertDialog(confirmDelete, closeConfirmDelete);

  // 충돌로 저장·완료·삭제가 잠기면 포커스가 사라지지 않도록 복구 버튼으로 옮긴다.
  useEffect(() => {
    if (isConflict && !isReloading) recoveryRef.current?.querySelector("button")?.focus();
  }, [isConflict, isReloading, reloadFailed]);

  useEffect(() => {
    if (reloadedAt > 0) statusRef.current?.focus();
  }, [reloadedAt]);

  // 내 번호도 지금 받은 성공 응답일 때만 기본 담당자로 쓴다. 조회 중이거나 실패한 뒤의 캐시는 쓰지 않는다.
  const meFresh = isFreshQuery(me);
  const myId = meFresh && me.data ? String(me.data.membershipId) : "";
  const assignee = values.assigneeMembershipId || (isEdit ? "" : myId);

  // 선택지를 다시 받는 동안에도 사용자가 고른 값이 화면에서 사라지거나 다른 값으로 바뀌어 보이지 않게,
  // 고를 때의 이름을 기억해 두었다가 선택지에 없으면 그 값을 선택지로 이어 둔다.
  const [chosenLabels, setChosenLabels] = useState<Record<string, string>>(() => ({
    ...(initialRelated?.customer
      ? { [`relatedCustomerId:${initialRelated.customer.id}`]: initialRelated.customer.label }
      : {}),
    ...(initialRelated?.property
      ? { [`relatedPropertyId:${initialRelated.property.id}`]: initialRelated.property.label }
      : {}),
  }));

  function choose(
    key: "assigneeMembershipId" | "relatedCustomerId" | "relatedPropertyId",
    value: string,
    options: Array<{ value: string; label: string }>,
  ) {
    const label = options.find((item) => item.value === value)?.label;
    if (label !== undefined) {
      setChosenLabels((current) => ({ ...current, [`${key}:${value}`]: label }));
    }
    set(key, value);
  }

  function keepSelected(
    options: Array<{ value: string; label: string }>,
    key: "assigneeMembershipId" | "relatedCustomerId" | "relatedPropertyId",
    value: string,
    fallbackLabel: string,
  ) {
    if (value === "" || options.some((item) => item.value === value)) return options;
    return [...options, { value, label: chosenLabels[`${key}:${value}`] ?? fallbackLabel }];
  }

  function set<K extends keyof TaskFormValues>(key: K, value: TaskFormValues[K]) {
    setValues((current) => ({ ...current, [key]: value }));
    setErrors((current) => ({ ...current, [key]: "" }));
  }

  async function done() {
    // 다시 연락할 업무를 바꾸면 고객의 다음 연락일이 달라진다.
    void queryClient.invalidateQueries({ queryKey: customerKeys.all });
    await queryClient.invalidateQueries({ queryKey: homeKeys.all });
    onClose();
  }

  function onFail(error: unknown, fallback: string) {
    setErrors((current) => ({ ...current, ...fieldErrorMap(error) }));
    setFormError(
      (task ? describeScopeDenied(error, isNarrowed) : undefined) ??
        describeWorkError(error, fallback),
    );
    if (isApiCode(error, "VERSION_CONFLICT")) {
      // 이 창이 쥔 version은 낡았다. 그대로 다시 저장하면 같은 거절이 반복되므로 최신 내용을 확인하게 한다.
      setIsConflict(true);
      // 이미 열어 둔 삭제 확인으로도 서버 삭제는 버전을 보지 않아 그대로 지워지므로 닫는다.
      setConfirmDelete(false);
      void queryClient.invalidateQueries({ queryKey: homeKeys.taskLists });
    }
  }

  async function reload() {
    if (!task || !onReload) return;
    setIsReloading(true);
    setReloadFailed(false);
    try {
      const result = await onReload(task.taskId, task.version);
      if (result.status === "updated") {
        // 사용자가 불러오기를 눌렀으므로 입력을 최신 내용으로 되돌린다.
        setTask(result.task);
        setValues(fromTask(result.task));
        setErrors({});
        setFormError(undefined);
        setIsConflict(false);
        setConfirmDelete(false);
        setReloadedAt((count) => count + 1);
        return;
      }
      // 삭제·조건 제외는 부르는 쪽이 창을 닫는다. 그 밖에는 최신 내용을 확인하지 못한 것이므로 잠금을 유지한다.
      if (result.status !== "gone") setReloadFailed(true);
    } catch {
      setReloadFailed(true);
    } finally {
      setIsReloading(false);
    }
  }

  // 저장을 누른 때의 요청값과 안내에 쓸 내용을 함께 고정한다. 응답을 기다리는 사이 입력이 바뀌어도
  // 성공 안내는 실제로 보낸 값(담당자·제목)을 말한다.
  type SaveInput = {
    request: ReturnType<typeof toCreateRequest> & { importance?: TaskImportance };
    notify: TaskReassignment | null;
  };
  const save = useMutation({
    // 업무 생성은 같은 요청을 알아보는 키가 없어 자동으로 다시 보내면 업무가 하나 더 만들어진다.
    retry: false,
    mutationFn: async ({ request }: SaveInput) => {
      if (!task) return createTask(request);
      if (auto) {
        const { memo, importance } = request;
        return updateTask(task.taskId, task.version, {
          memo,
          ...(importance ? { importance } : {}),
        });
      }
      return updateTask(task.taskId, task.version, withoutHiddenLinks(request, task));
    },
    onSuccess: async (_result, { notify }) => {
      if (notify) onReassigned?.(notify);
      if (!task) onCreated?.();
      await done();
    },
    onError: (error) => {
      if (!task && isWriteOutcomeUnknown(error)) {
        // 서버가 거절한 것이 아니라 결과를 모르는 실패다. 목록을 먼저 새로 받아 두고 확인하게 한다.
        setErrors({});
        setIsCreateUnconfirmed(true);
        setFormError(describeWriteOutcomeUnknown("업무 목록", error));
        void queryClient.invalidateQueries({ queryKey: homeKeys.taskLists });
        return;
      }
      onFail(error, "업무를 저장하지 못했습니다.");
    },
    onSettled: () => {
      saving.current = false;
    },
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
      if (isConflict) throw new Error("충돌을 해소하기 전에는 삭제할 수 없습니다.");
      return deleteTask(task.taskId, task.version);
    },
    onSuccess: done,
    onError: (error) => {
      setConfirmDelete(false);
      onFail(error, "업무를 삭제하지 못했습니다.");
    },
  });

  function submit() {
    if (isConflict || isCreateUnconfirmed || saving.current || isReadOnly || !permission.canEdit) {
      return;
    }
    const next = validateTaskForm({ ...values, assigneeMembershipId: assignee });
    if (auto) {
      delete next.title;
      delete next.dueDate;
      delete next.assigneeMembershipId;
    }
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    setFormError(undefined);
    setIsCreateUnconfirmed(false);
    saving.current = true;
    const request = {
      ...toCreateRequest({ ...values, assigneeMembershipId: assignee }),
      // 받지 않는 서버가 있고, 바꾸지 않은 값은 다른 사람이 바꾼 값을 덮을 수 있어 넣지 않는다.
      ...(hasImportance &&
      values.importance !== "" &&
      values.importance !== (task ? task.importance : "NORMAL")
        ? { importance: values.importance }
        : {}),
    };
    const name = memberOptions.find((item) => item.value === assignee)?.label ?? "";
    const changed = task
      ? !auto && assignee !== String(task.assigneeMembershipId)
      : assignee !== myId;
    save.mutate({
      request,
      notify:
        changed && name !== ""
          ? {
              title: values.title.trim(),
              assigneeMembershipId: Number(assignee),
              assigneeName: name,
              isCreated: task === null,
            }
          : null,
    });
  }

  // 구성원 목록도 지금 받은 성공 응답일 때만 선택지로 쓴다.
  const membersFresh = isFreshQuery(members);
  const membersFailed = !isDeputy && members.isError && !members.isFetching;
  const baseMemberOptions = (membersFresh ? members.data : []).map((item) => ({
    value: String(item.membershipId),
    label: item.displayName,
  }));
  if (meFresh && !baseMemberOptions.some((item) => item.value === myId)) {
    baseMemberOptions.unshift({ value: myId, label: "나" });
  }
  if (task && !baseMemberOptions.some((item) => item.value === String(task.assigneeMembershipId))) {
    baseMemberOptions.push({ value: String(task.assigneeMembershipId), label: task.assigneeName });
  }
  const memberOptions = keepSelected(
    baseMemberOptions,
    "assigneeMembershipId",
    assignee,
    "선택한 담당자",
  );
  // 관련 고객·매물은 입력 중 검색으로 고른다. 선택값의 이름은 고를 때 기억해 두거나 업무가 가진 이름을 쓰며,
  // 검색 결과와는 따로 두어 다시 검색하는 동안에도 사라지지 않는다.
  const customerValue = relatedChoice(
    values.relatedCustomerId,
    chosenLabels[`relatedCustomerId:${values.relatedCustomerId}`] ??
      (task && String(task.relatedCustomerId) === values.relatedCustomerId
        ? task.relatedCustomerName
        : null),
    "선택한 고객",
  );
  const propertyValue = relatedChoice(
    values.relatedPropertyId,
    chosenLabels[`relatedPropertyId:${values.relatedPropertyId}`] ??
      (task && String(task.relatedPropertyId) === values.relatedPropertyId
        ? task.relatedPropertyName
        : null),
    "선택한 매물",
  );
  const busy = save.isPending || toggle.isPending || remove.isPending || isReloading;
  // 낡은 version으로는 저장해도 다시 거절된다. 최신 내용을 불러오거나 창을 닫을 때까지 막는다.
  const locked = busy || isReadOnly || isConflict || isCreateUnconfirmed;

  return (
    <Modal
      isOpen
      size="form"
      title={isEdit ? "업무 수정" : "오늘의 업무 생성"}
      // 저장·완료·삭제·불러오기 응답을 기다리는 동안에는 Esc나 바깥 누름으로 닫지 못하게 한다.
      // 닫으면 늦게 온 응답이 그 뒤에 연 다른 창을 닫을 수 있다.
      onClose={busy ? () => undefined : onClose}
      footer={
        <>
          {task && !auto && permission.canManage ? (
            <Button variant="ghost" onClick={() => setConfirmDelete(true)} disabled={locked}>
              삭제
            </Button>
          ) : null}
          {task && permission.canEdit ? (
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
          {permission.canEdit ? (
            <Button
              onClick={submit}
              onKeyDown={blockHeldKeyRepeat}
              isLoading={save.isPending}
              disabled={locked}
            >
              {isEdit ? "저장" : "업무 생성"}
            </Button>
          ) : null}
        </>
      }
    >
      <div className="flex flex-col gap-8">
        {task && !auto && task.status === "TODO" ? (
          <WorkShares
            targetType="TASK"
            targetId={task.taskId}
            disabled={locked || !permission.canManage}
          />
        ) : null}
        <RecordPermissionNotice permission={permission} />
        {task && openTasks ? (
          <OpenTaskSection
            task={task}
            openTasks={openTasks}
            isDirty={JSON.stringify(values) !== JSON.stringify(fromTask(task))}
            disabled={locked}
            onAction={(action) => onOpenTaskAction?.(action, task)}
          />
        ) : null}
        {formError ? <FormAlert>{formError}</FormAlert> : null}
        {isCreateUnconfirmed ? (
          <WriteReview
            href="/tasks"
            label="업무 목록"
            read={() => listTasks({ page: 0, size: 25 })}
            disabled={busy || isReadOnly}
            onConfirm={() => {
              setIsCreateUnconfirmed(false);
              setFormError(undefined);
            }}
          />
        ) : null}
        {isConflict && task ? (
          <div ref={recoveryRef} className="flex flex-col items-start gap-2">
            <p className="text-caption text-ink-2">
              최신 내용을 불러오면 지금 입력한 내용은 사라지고, 다른 사용자가 바꾼 내용이 그대로
              보입니다. 확인한 뒤 필요한 부분을 다시 고쳐 저장해 주세요.
            </p>
            {reloadFailed ? (
              <p role="alert" className="text-caption text-status-danger-text">
                최신 내용을 불러오지 못했습니다. 다시 시도해 주세요.
              </p>
            ) : null}
            <Button
              variant="outlined"
              size="sm"
              onClick={() => void reload()}
              isLoading={isReloading}
            >
              {reloadFailed ? "다시 시도" : "최신 내용 불러오기"}
            </Button>
          </div>
        ) : null}
        {task && auto ? (
          <FormNotice>
            {TASK_SOURCE_LABEL[task.sourceType] ?? "자동 생성"} 업무입니다. 제목·예정일·담당자는
            원천이 바뀌면 함께 갱신되어 고칠 수 없고 삭제할 수 없습니다.{" "}
            {hasImportance
              ? "완료 처리와 완료 취소, 메모와 중요도 수정만 가능합니다."
              : "완료 처리와 완료 취소, 메모 입력만 가능합니다."}
            {autoAssigneeGuide(task.sourceType, isDeputy)
              ? ` ${autoAssigneeGuide(task.sourceType, isDeputy)}`
              : ""}
          </FormNotice>
        ) : null}
        {task ? (
          <p ref={statusRef} tabIndex={-1} className="text-caption text-ink-2 outline-none">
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
            <MemberSelectField
              searchableMembers={membersFresh ? members.data : []}
              label="담당자"
              required
              value={assignee}
              options={memberOptions}
              placeholder="담당자 선택"
              layout="block"
              onValueChange={(v) => choose("assigneeMembershipId", v, memberOptions)}
              error={errors.assigneeMembershipId}
              disabled={auto || isDeputy || !permission.canManage}
            />
            {membersFailed ? (
              <p role="status" className="text-caption text-ink-2">
                구성원 목록을 불러오지 못해 다른 담당자를 고를 수 없습니다.{" "}
                <button
                  type="button"
                  className="underline clickable-link"
                  onClick={() => void members.refetch()}
                >
                  구성원 목록 다시 불러오기
                </button>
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
          {hasImportance && values.importance !== "" ? (
            <SelectField
              label="중요도"
              layout="block"
              value={values.importance}
              options={TASK_IMPORTANCE_OPTIONS}
              onValueChange={(v) => set("importance", readImportance(v) ?? "NORMAL")}
              error={errors.importance}
            />
          ) : null}
          {isDeputy ? null : (
            <div className="flex min-w-0 flex-col gap-2">
              <CustomerCombobox
                label="관련 고객(선택)"
                value={customerValue}
                onSelect={(item) =>
                  choose("relatedCustomerId", String(item.customerId), [
                    { value: String(item.customerId), label: item.name },
                  ])
                }
                onClear={() => set("relatedCustomerId", "")}
                emptyGuide="관련 고객 없이 저장할 수 있습니다. 새 고객은 고객 관리에서 먼저 등록해 주세요."
                disabled={auto || isCustomerHidden}
              />
              {isCustomerHidden ? <HiddenLinkHint /> : null}
            </div>
          )}
        </div>
        {isDeputy ? (
          <FormNotice>이 계정은 본인 업무만 만들고 고칠 수 있습니다.</FormNotice>
        ) : (
          <div className="flex min-w-0 flex-col gap-2">
            <PropertyCombobox
              label="관련 매물(선택)"
              value={propertyValue}
              onSelect={(item) =>
                choose("relatedPropertyId", String(item.propertyId), [
                  { value: String(item.propertyId), label: item.name },
                ])
              }
              onClear={() => set("relatedPropertyId", "")}
              emptyGuide="관련 매물 없이 저장할 수 있습니다. 새 매물은 매물 관리에서 먼저 등록해 주세요."
              disabled={auto || isPropertyHidden}
            />
            {isPropertyHidden ? <HiddenLinkHint /> : null}
          </div>
        )}
        <TextField
          label="메모(선택)"
          placeholder="메모를 입력해 주세요."
          value={values.memo}
          onValueChange={(v) => set("memo", v)}
          error={errors.memo}
          hint={`${TASK_MEMO_LIMIT}자까지 입력할 수 있습니다.`}
        />
        {task && !auto ? <WorkHistory targetType="TASK" targetId={task.taskId} /> : null}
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
              <Button
                size="sm"
                onClick={() => remove.mutate()}
                isLoading={remove.isPending}
                disabled={locked}
              >
                삭제 확인
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
