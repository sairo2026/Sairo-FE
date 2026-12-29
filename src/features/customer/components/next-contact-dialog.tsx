"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { createTask } from "@/features/home/api/home.api";
import type { TaskCreateBody } from "@/features/home/api/home.api";
import { homeKeys } from "@/features/home/hooks/home-queries";
import { seoulToday } from "@/features/property/model/format";
import { useIdempotencyKeyHolder } from "@/shared/api/idempotency-key";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import { DateTimeField } from "@/shared/components/ui/date-time-field";
import { MemberSelectField } from "@/shared/components/ui/member-select-field";
import { Modal } from "@/shared/components/ui/modal";
import { TextAreaField } from "@/shared/components/ui/textarea-field";
import { countCodePoints, formatSeoulDate, TEXT_LIMITS } from "@/shared/lib/format";
import { htmlMarkupError } from "@/shared/lib/html-markup";
import {
  blockHeldKeyRepeat,
  isWriteOutcomeUnknown,
  withWriteReference,
} from "@/shared/lib/write-outcome";
import { useAssignableMembers } from "@/shared/session/assignable-members";
import { useWorkFeature } from "@/shared/session/work-features";
import { fetchCustomer } from "../api/customer.api";
import type { CustomerDetail } from "../api/wire";
import { customerKeys } from "../hooks/customer-queries";
import { useMemberWrite } from "../hooks/use-member-write";
import { TASK_STATUS_LABEL, labelOf } from "../model/labels";
import { describeCustomerError, fieldErrorMap } from "../model/messages";

const TITLE_PREFIX = "다음 연락: ";

function contactTitle(name: string): string {
  return [...`${TITLE_PREFIX}${name}`].slice(0, TEXT_LIMITS.title).join("");
}

type SimilarTask = CustomerDetail["tasks"][number];

type Errors = Partial<Record<"dueDate" | "assigneeMembershipId" | "memo", string>>;

/**
 * 다음 연락일을 이 고객의 업무로 저장한다. 같은 요청을 알아보지 못하는 서버도 있어, 결과를 모르면
 * 그대로 다시 보내지 않고 고객의 할 일을 새로 읽는다. 제목과 날짜가 같은 업무가 생겼어도 다른 사람이 만든 것일 수 있어
 * 저장된 것으로 보지 않고, 비슷한 업무로 보여 주어 사용자가 정하게 한다.
 */
export function NextContactDialog({
  customer,
  onClose,
  onSaved,
}: {
  customer: CustomerDetail;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const queryClient = useQueryClient();
  const members = useAssignableMembers();
  const [today] = useState(() => seoulToday(new Date()));
  const [knownIds] = useState(() => new Set(customer.tasks.map((task) => task.taskId)));
  const [dueDate, setDueDate] = useState("");
  const [dueTime, setDueTime] = useState("");
  const [chosenMember, setChosenMember] = useState<string>();
  const [memo, setMemo] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string>();
  const [unresolved, setUnresolved] = useState<TaskCreateBody | null>(null);
  /** 확인한 뒤에만 값이 있다. 빈 배열이면 비슷한 업무가 보이지 않은 것이다. */
  const [similar, setSimilar] = useState<SimilarTask[] | null>(null);
  const hasTaskKind = useWorkFeature("contactDetails").status === "on";
  const keys = useIdempotencyKeyHolder();
  const write = useMemberWrite(onClose);

  const options = (members.data ?? []).map((item) => ({
    value: String(item.membershipId),
    label: item.displayName,
  }));
  const manager = String(customer.managingMembershipId);
  const assignee = chosenMember ?? (options.some((item) => item.value === manager) ? manager : "");

  async function finish(message: string) {
    onSaved(message);
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: customerKeys.all }),
      queryClient.invalidateQueries({ queryKey: homeKeys.all }),
    ]);
  }

  async function submit() {
    const next: Errors = {};
    if (dueDate === "") next.dueDate = "연락할 날짜를 골라 주세요.";
    else if (dueDate < today) next.dueDate = "오늘이나 그 뒤의 날짜를 골라 주세요.";
    if (assignee === "") next.assigneeMembershipId = "연락할 담당자를 골라 주세요.";
    if (countCodePoints(memo) > TEXT_LIMITS.shortMemo) {
      next.memo = `메모는 ${TEXT_LIMITS.shortMemo}자까지 입력할 수 있습니다.`;
    } else {
      const markup = htmlMarkupError(memo);
      if (markup) next.memo = markup;
    }
    setErrors(next);
    setFormError(undefined);
    if (Object.keys(next).length > 0) return;
    const request: TaskCreateBody = {
      title: contactTitle(customer.name),
      assigneeMembershipId: Number(assignee),
      dueDate,
      dueTime: dueTime === "" ? null : dueTime,
      relatedCustomerId: customer.customerId,
      relatedPropertyId: null,
      memo: memo.trim() === "" ? null : memo.trim(),
      ...(hasTaskKind ? { taskKind: "RECONTACT" as const } : {}),
    };
    const key = keys.keyFor(request);
    const result = await write.run(() => createTask(request, key));
    if (result.status === "done") {
      await finish(
        "다음 연락일을 업무로 저장했습니다. 날짜를 바꾸거나 완료하려면 업무 목록에서 열어 주세요.",
      );
    } else if (result.status === "failed") {
      setSimilar(null);
      if (isWriteOutcomeUnknown(result.error)) {
        setUnresolved(request);
        setFormError(withWriteReference("저장되었는지 아직 확인하지 못했습니다.", result.error));
        return;
      }
      const mapped = fieldErrorMap(result.error);
      setErrors({
        dueDate: mapped.dueDate,
        assigneeMembershipId: mapped.assigneeMembershipId,
        memo: mapped.memo,
      });
      setFormError(describeCustomerError(result.error, "다음 연락일을 저장하지 못했습니다."));
    }
  }

  async function checkSaved(sent: TaskCreateBody) {
    setFormError(undefined);
    const result = await write.run(() => fetchCustomer(customer.customerId));
    if (result.status === "ignored") return;
    if (result.status === "failed") {
      setFormError(
        describeCustomerError(result.error, "저장 결과를 확인하지 못했습니다. 다시 확인해 주세요."),
      );
      return;
    }
    setSimilar(
      result.value.tasks.filter(
        (task) =>
          !knownIds.has(task.taskId) && task.title === sent.title && task.dueDate === sent.dueDate,
      ),
    );
  }

  const isLocked = write.isPending || unresolved !== null;
  return (
    <Modal
      isOpen
      size="form"
      title="다음 연락일 정하기"
      onClose={() => {
        if (!write.isPending) onClose();
      }}
    >
      <form
        noValidate
        className="flex flex-col gap-5 pb-2"
        onSubmit={(event) => {
          event.preventDefault();
          void (unresolved ? checkSaved(unresolved) : submit());
        }}
      >
        <p className="text-caption text-ink-2">
          담당자의 업무로 저장되어 업무 목록과 달력에서도 볼 수 있습니다. 고객에게 알림이 가지는
          않습니다.
        </p>
        <fieldset className="flex min-w-0 flex-col gap-5" disabled={isLocked}>
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <DateTimeField
              label="연락할 날짜"
              kind="date"
              required
              min={today}
              value={dueDate}
              onValueChange={setDueDate}
              error={errors.dueDate}
            />
            <DateTimeField
              label="시각 (선택)"
              kind="time"
              value={dueTime}
              onValueChange={setDueTime}
            />
          </div>
          <MemberSelectField
            searchableMembers={members.data ?? []}
            label="담당자"
            required
            layout="block"
            placeholder={members.isPending ? "불러오는 중입니다." : "담당자 선택"}
            value={assignee}
            options={options}
            onValueChange={setChosenMember}
            error={errors.assigneeMembershipId}
          />
          {members.isError ? (
            <p role="status" className="text-caption text-ink-2">
              구성원 목록을 불러오지 못했습니다.{" "}
              <button
                type="button"
                className="font-semibold text-primary underline clickable-link"
                onClick={() => void members.refetch()}
              >
                다시 불러오기
              </button>
            </p>
          ) : null}
          <TextAreaField
            label="메모 (선택)"
            rows={3}
            value={memo}
            onValueChange={setMemo}
            error={errors.memo}
          />
        </fieldset>
        {formError ? <FormAlert>{formError}</FormAlert> : null}
        {unresolved ? (
          <FormNotice>
            {similar && similar.length > 0
              ? "비슷한 업무가 있습니다. 방금 저장한 것인지 다른 사람이 만든 것인지는 알 수 없으니 업무 목록에서 확인한 뒤 정해 주세요. 이 업무로 충분하면 ‘이 업무로 두기’를, 따로 필요하면 ‘다시 입력’을 눌러 주세요."
              : similar
                ? "아직 이 고객의 할 일에 보이지 않습니다. 잠시 뒤 다시 확인해 주세요. 계속 보이지 않으면 ‘다시 입력’을 눌러 새로 저장할 수 있습니다."
                : "‘저장 결과 확인’을 누르면 이미 저장되었는지 먼저 확인합니다."}
          </FormNotice>
        ) : null}
        {unresolved && similar && similar.length > 0 ? (
          <ul aria-label="비슷한 업무" className="flex flex-col gap-1 text-body text-ink">
            {similar.map((task) => (
              <li key={task.taskId} className="break-words">
                {formatSeoulDate(task.dueDate)} · {task.title}
                {task.status === "TODO" ? "" : ` · ${labelOf(TASK_STATUS_LABEL, task.status)}`}
              </li>
            ))}
          </ul>
        ) : null}
        <div className="flex flex-wrap items-center justify-center gap-3">
          <Button variant="cancel" disabled={write.isPending} onClick={onClose}>
            닫기
          </Button>
          {unresolved && similar && similar.length > 0 ? (
            <Button
              variant="outlined"
              disabled={write.isPending}
              onClick={() =>
                void finish("이미 있는 업무를 그대로 두었습니다. 다시 저장하지 않았습니다.")
              }
            >
              이 업무로 두기
            </Button>
          ) : null}
          {unresolved && similar ? (
            <Button
              variant="neutral"
              disabled={write.isPending}
              onClick={() => {
                setUnresolved(null);
                setSimilar(null);
                setFormError(undefined);
              }}
            >
              다시 입력
            </Button>
          ) : null}
          <Button type="submit" isLoading={write.isPending} onKeyDown={blockHeldKeyRepeat}>
            {unresolved ? "저장 결과 확인" : "저장"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
