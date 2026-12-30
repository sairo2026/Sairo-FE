"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { ApiError } from "@/shared/api/api-error";
import { createRequestId } from "@/shared/api/client";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import { MemberSelectField } from "@/shared/components/ui/member-select-field";
import { Modal } from "@/shared/components/ui/modal";
import { describeAuthError } from "@/shared/lib/api-messages";
import { isWriteOutcomeUnknown } from "@/shared/lib/write-outcome";
import { useAssignableMembers } from "@/shared/session/assignable-members";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { readTabPrincipalEpoch } from "@/shared/session/session-principal";
import { BULK_LIST_BLOCKED } from "./bulk-job-copy";
import type { BulkTarget } from "./bulk-job-dialog";
import { BulkTargetNames } from "./bulk-target-names";
import { REASSIGN_MAX_ITEMS, reassignWork } from "./bulk-jobs.api";
import { refreshBulkJobTargets } from "./use-bulk-jobs";

type Failure = { message: string; changed: string[]; unseen: number };

/** isUnresolved는 앞서 보낸 변경의 결과를 아직 모르는지다. 그때는 이번 거절만으로 바뀌지 않았다고 하지 않는다. */
function describeFailure(error: unknown, isUnresolved: boolean): string {
  if (isUnresolved && !isWriteOutcomeUnknown(error)) {
    return "앞서 보낸 변경이 처리됐는지 아직 확인하지 못했습니다. 창을 닫고 고객이나 매물 상세에서 담당자를 확인한 뒤 다시 골라 주세요.";
  }
  if (isWriteOutcomeUnknown(error)) {
    return "담당자가 바뀌었는지 확인하지 못했습니다. 다시 눌러도 두 번 바뀌지 않으며, 이미 바뀌었으면 그 결과를 보여 드립니다.";
  }
  if (error instanceof ApiError) {
    if (error.code === "VERSION_CONFLICT") {
      return "그사이 다른 사용자가 수정한 항목이 있어 아무것도 바꾸지 않았습니다. 최신 내용을 확인한 뒤 다시 시도해 주세요.";
    }
    if (error.status === 409 || error.status === 404) {
      return "보관됐거나 합쳐졌거나 지워진 항목이 있어 아무것도 바꾸지 않았습니다. 창을 닫고 목록에서 다시 골라 주세요.";
    }
  }
  return describeAuthError(error, "담당자를 바꾸지 못했습니다. 잠시 뒤 다시 시도해 주세요.");
}

/**
 * 고른 고객·매물의 담당자를 한 번에 바꾼다. 일괄 작업이 없는 서버에서 쓰며 최대 100건이고,
 * 한 건이라도 실패하면 아무것도 바뀌지 않는다.
 */
export function ReassignDialog({
  targetType,
  selected,
  reload,
  isBlocked = false,
  onClose,
  onDone,
}: {
  targetType: "CUSTOMER" | "PROPERTY";
  selected: readonly BulkTarget[];
  /** 목록을 다시 읽어 지금 쪽의 최신 대상을 돌려준다. 읽지 못하면 빈 배열이다. */
  reload: () => Promise<readonly BulkTarget[]>;
  /** 목록 조회가 거부된 동안에는 새로 보내지 않는다. */
  isBlocked?: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const client = useQueryClient();
  const { isReadOnly } = useOfficeAccess();
  const members = useAssignableMembers();
  const [epoch] = useState(() => readTabPrincipalEpoch("member"));
  const [manager, setManager] = useState("");
  const [targets, setTargets] = useState(selected);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [isUnresolved, setIsUnresolved] = useState(false);
  const sending = useRef(false);
  const attempt = useRef<{ body: string; key: string } | null>(null);
  const unit = targetType === "CUSTOMER" ? "명" : "건";
  const noun = targetType === "CUSTOMER" ? "고객" : "매물";
  const isSameSession = () => readTabPrincipalEpoch("member") === epoch;

  const change = useMutation({
    mutationFn: ({ body, key }: { body: Parameters<typeof reassignWork>[0]; key: string }) =>
      reassignWork(body, key),
    onSuccess: () => {
      if (!isSameSession()) {
        onClose();
        return;
      }
      void refreshBulkJobTargets(client, targetType);
    },
    onError: async (error) => {
      if (!isSameSession()) return;
      if (isWriteOutcomeUnknown(error)) setIsUnresolved(true);
      if (!(error instanceof ApiError) || error.status !== 409) {
        setFailure({ message: describeFailure(error, isUnresolved), changed: [], unseen: 0 });
        return;
      }
      // 서버는 어느 항목이 바뀌었는지 알려 주지 않으므로 목록을 다시 읽어 버전이 달라진 항목을 찾는다.
      const latest = new Map((await reload()).map((item) => [item.id, item]));
      if (!isSameSession()) return;
      const next = targets.map((item) => latest.get(item.id) ?? item);
      setFailure({
        message: describeFailure(error, isUnresolved),
        changed: next
          .filter((item, index) => item.version !== targets[index]?.version)
          .map((item) => item.name),
        unseen: targets.filter((item) => !latest.has(item.id)).length,
      });
      setTargets(next);
    },
    onSettled: () => {
      sending.current = false;
    },
  });

  if (change.isSuccess) {
    const { changed, unchanged } = change.data;
    return (
      <Modal
        key="result"
        size="notice"
        isOpen
        title={`${noun} ${changed}${unit}의 담당자를 바꿨습니다.`}
        onClose={onDone}
        footer={<Button onClick={onDone}>확인</Button>}
      >
        {unchanged > 0 ? (
          <p>
            {unchanged}
            {unit}은 이미 그 담당자여서 바꾸지 않았습니다.
          </p>
        ) : null}
      </Modal>
    );
  }

  const isTooMany = targets.length > REASSIGN_MAX_ITEMS;
  const canStart =
    !isReadOnly &&
    !isBlocked &&
    manager !== "" &&
    targets.length > 0 &&
    !isTooMany &&
    !change.isPending;
  function start() {
    if (!canStart || sending.current) return;
    if (!isSameSession()) {
      onClose();
      return;
    }
    sending.current = true;
    setFailure(null);
    const body = {
      toMembershipId: Number(manager),
      items: targets.map((item) => ({ targetType, targetId: item.id, version: item.version })),
    };
    const text = JSON.stringify(body);
    if (attempt.current?.body !== text) attempt.current = { body: text, key: createRequestId() };
    change.mutate({ body, key: attempt.current.key });
  }

  return (
    <Modal
      key="confirm"
      size="form"
      isOpen
      title={`선택한 ${noun} ${targets.length}${unit}의 담당자를 바꾸시겠습니까?`}
      onClose={() => {
        if (!change.isPending) onClose();
      }}
      footer={
        <>
          <Button variant="cancel" onClick={onClose} disabled={change.isPending}>
            취소
          </Button>
          <Button isLoading={change.isPending} disabled={!canStart} onClick={start}>
            담당자 변경
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {isBlocked ? <FormAlert>{BULK_LIST_BLOCKED}</FormAlert> : null}
        <BulkTargetNames names={targets.map((item) => item.name)} unit={unit} />
        {isTooMany ? (
          <FormAlert>
            한 번에 {REASSIGN_MAX_ITEMS}
            {unit}까지 바꿀 수 있습니다. 창을 닫고 선택을 줄여 주세요.
          </FormAlert>
        ) : null}
        <MemberSelectField
          label="새 담당자"
          value={manager}
          disabled={change.isPending}
          options={[
            { value: "", label: "선택해 주세요" },
            ...(members.data ?? []).map((member) => ({
              value: String(member.membershipId),
              label: member.displayName,
            })),
          ]}
          onValueChange={setManager}
        />
        {members.isError ? (
          <FormAlert>
            담당자 목록을 불러오지 못했습니다.
            <Button variant="outlined" size="sm" onClick={() => void members.refetch()}>
              다시 불러오기
            </Button>
          </FormAlert>
        ) : null}
        <p className="text-caption">한 건이라도 바꿀 수 없으면 아무것도 바꾸지 않습니다.</p>
        {failure ? (
          <FormAlert>
            {failure.message}
            {failure.changed.length > 0 ? ` 바뀐 ${noun}: ${failure.changed.join(", ")}.` : ""}
            {failure.unseen > 0
              ? ` 지금 목록 쪽에 없는 ${failure.unseen}${unit}은 바뀌었는지 확인하지 못했습니다. 계속 실패하면 창을 닫고 다시 골라 주세요.`
              : ""}
          </FormAlert>
        ) : null}
      </div>
    </Modal>
  );
}
