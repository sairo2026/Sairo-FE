"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { ApiError } from "@/shared/api/api-error";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import { MemberSelectField } from "@/shared/components/ui/member-select-field";
import { Modal } from "@/shared/components/ui/modal";
import { useAssignableMembers } from "@/shared/session/assignable-members";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { readTabPrincipalEpoch } from "@/shared/session/session-principal";
import { fetchProperty, updateProperty } from "../api/property.api";
import { propertyKeys } from "../hooks/property-queries";
import { LIST_BLOCKED, describePropertyError } from "../model/messages";

export type ActivateTarget = {
  propertyId: number;
  name: string;
  address: string | null;
  managingMembershipId?: number | null;
  version: number;
};

type Outcome = {
  target: ActivateTarget;
  /** unknown은 서버가 저장했는지 알 수 없는 경우다. 실패로 알리면 이미 등록된 매물을 다시 건드리게 된다. */
  status: "done" | "failed" | "unknown";
  reason?: string;
};

/** 서버가 요청을 거절했다고 분명히 답한 경우만 실패로 본다. 끊김·시간 초과·서버 오류는 저장됐을 수 있다. */
function isRejected(error: unknown): boolean {
  return (
    error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408
  );
}

async function outcomeOf(target: ActivateTarget, error: unknown): Promise<Outcome> {
  if (isRejected(error)) {
    return {
      target,
      status: "failed",
      reason: describePropertyError(error, "활성 등록하지 못했습니다. 다시 시도해 주세요."),
    };
  }
  const latest = await fetchProperty(target.propertyId).catch(() => null);
  return { target, status: latest?.registrationStage === "ACTIVE" ? "done" : "unknown" };
}

const ADDRESS_REQUIRED = "주소가 없습니다. 매물 수정에서 주소를 입력한 뒤 활성 등록해 주세요.";

/**
 * 임시저장 매물 여러 건을 한 건씩 차례로 활성 등록한다. 서버에는 한 건씩 저장하는 기능만 있으므로 일부가 실패해도
 * 나머지는 계속 처리하고, 처리하지 못한 매물은 이유와 함께 알린다.
 */
export function BulkActivateDialog({
  targets,
  isBlocked,
  onClose,
  onFinished,
}: {
  targets: ActivateTarget[];
  /** 매물 목록 조회가 거부된 동안에는 새로 시작하지 않는다. */
  isBlocked: boolean;
  onClose: () => void;
  /** 결과 안내의 확인을 누를 때 활성 등록한 매물 번호를 넘긴다. */
  onFinished: (activatedIds: number[]) => void;
}) {
  const client = useQueryClient();
  const { isReadOnly } = useOfficeAccess();
  const members = useAssignableMembers();
  const started = useRef(false);
  const [picked, setPicked] = useState<string>();
  const [done, setDone] = useState(0);
  const [outcomes, setOutcomes] = useState<Outcome[] | null>(null);

  const assignable = members.data ?? [];
  const isAssignable = (id: number | null | undefined) =>
    assignable.some((member) => member.membershipId === id);
  const sendable = targets.filter((target) => target.address?.trim());
  const withoutAddress = targets.filter((target) => !target.address?.trim());
  // 담당자가 없거나 지금은 담당할 수 없는 구성원이면 새로 지정한다. 그 밖의 담당자는 바꾸지 않는다.
  const needsManager = (target: ActivateTarget) => !isAssignable(target.managingMembershipId);
  const unassigned = sendable.filter(needsManager);
  const only = assignable.length === 1 ? String(assignable[0]?.membershipId) : "";
  const manager = picked ?? only;
  const canStart =
    !isReadOnly &&
    !isBlocked &&
    members.isSuccess &&
    sendable.length > 0 &&
    (unassigned.length === 0 || manager !== "");

  const activate = useMutation({
    retry: false,
    mutationFn: async () => {
      const epoch = readTabPrincipalEpoch("member");
      const results: Outcome[] = withoutAddress.map((target) => ({
        target,
        status: "failed",
        reason: ADDRESS_REQUIRED,
      }));
      for (const [index, target] of sendable.entries()) {
        // 처리하는 사이 로그아웃했거나 다른 계정으로 바뀌었으면 남은 매물을 보내지 않는다.
        if (readTabPrincipalEpoch("member") !== epoch) return null;
        try {
          await updateProperty(
            target.propertyId,
            {
              registrationStage: "ACTIVE",
              ...(needsManager(target) ? { managingMembershipId: Number(manager) } : {}),
            },
            target.version,
          );
          results.push({ target, status: "done" });
        } catch (caught) {
          results.push(await outcomeOf(target, caught));
        }
        setDone(index + 1);
      }
      return readTabPrincipalEpoch("member") === epoch ? results : null;
    },
    onSuccess: async (results) => {
      if (!results) {
        onClose();
        return;
      }
      setOutcomes(results);
      await client.invalidateQueries({ queryKey: propertyKeys.all });
    },
  });

  if (outcomes) {
    const activated = outcomes.filter((item) => item.status === "done");
    const finish = () => onFinished(activated.map((item) => item.target.propertyId));
    return (
      <Modal
        key="result"
        size="form"
        isOpen
        title={
          activated.length > 0
            ? `매물 ${activated.length}건을 활성 등록했습니다.`
            : "활성 등록을 확인한 매물이 없습니다."
        }
        onClose={finish}
        footer={<Button onClick={finish}>확인</Button>}
      >
        <div className="flex flex-col gap-4">
          <OutcomeList
            label="결과를 확인하지 못한 매물"
            guide={(count) =>
              `${count}건은 등록됐는지 확인하지 못했습니다. 목록에서 등록 단계를 보고 임시저장이면 다시 등록해 주세요.`
            }
            items={outcomes.filter((item) => item.status === "unknown")}
          />
          <OutcomeList
            label="처리하지 못한 매물"
            guide={(count) => `${count}건은 처리하지 못했습니다.`}
            items={outcomes.filter((item) => item.status === "failed")}
          />
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      key="confirm"
      size="form"
      isOpen
      title={`임시저장 매물 ${targets.length}건을 활성 등록하시겠습니까?`}
      onClose={() => {
        if (!activate.isPending) onClose();
      }}
      footer={
        <>
          <Button variant="cancel" onClick={onClose} disabled={activate.isPending}>
            취소
          </Button>
          <Button
            isLoading={activate.isPending}
            disabled={!canStart}
            onClick={() => {
              // 화면이 다시 그려지기 전의 연속 클릭으로 두 번 보내지 않는다.
              if (!canStart || started.current) return;
              started.current = true;
              activate.mutate(undefined, { onError: () => (started.current = false) });
            }}
          >
            활성 등록
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {isBlocked && !activate.isPending ? <FormAlert>{LIST_BLOCKED}</FormAlert> : null}
        {withoutAddress.length > 0 ? (
          <OutcomeList
            label="주소가 없는 매물"
            guide={(count) =>
              `주소가 없는 ${count}건은 등록하지 않습니다. 매물 수정에서 주소를 입력한 뒤 다시 등록해 주세요.`
            }
            items={withoutAddress.map((target) => ({ target, status: "failed" }))}
          />
        ) : null}
        {members.isError ? (
          <FormAlert>
            담당자 목록을 불러오지 못했습니다.
            <Button variant="outlined" size="sm" onClick={() => void members.refetch()}>
              다시 불러오기
            </Button>
          </FormAlert>
        ) : null}
        {members.isSuccess && unassigned.length > 0 ? (
          <>
            <MemberSelectField
              label={`담당자 지정이 필요한 ${unassigned.length}건의 담당자`}
              value={manager}
              disabled={activate.isPending}
              options={[
                { value: "", label: "선택해 주세요" },
                ...assignable.map((member) => ({
                  value: String(member.membershipId),
                  label: member.displayName,
                })),
              ]}
              onValueChange={setPicked}
            />
            <p className="text-caption text-ink-2">
              담당자가 없거나 지금 담당할 수 없는 구성원인 매물에만 지정하고, 그 밖의 담당자는
              바꾸지 않습니다. 다른 구성원을 고르면 매물마다 담당자 지정 알림이 갑니다.
            </p>
          </>
        ) : null}
        {activate.isPending ? (
          <p role="status">
            {sendable.length}건 중 {done}건을 처리했습니다. 끝날 때까지 이 화면을 닫지 마세요.
          </p>
        ) : null}
      </div>
    </Modal>
  );
}

function OutcomeList({
  label,
  guide,
  items,
}: {
  label: string;
  guide: (count: number) => string;
  items: Outcome[];
}) {
  if (items.length === 0) return null;
  return (
    <div className="flex flex-col gap-3">
      <p>{guide(items.length)}</p>
      <ul className="flex list-disc flex-col gap-2 pl-5" aria-label={label}>
        {items.map((item) => (
          <li key={item.target.propertyId}>
            <span className="font-semibold text-ink">{item.target.name}</span>
            {item.reason ? <span className="block text-caption">{item.reason}</span> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
