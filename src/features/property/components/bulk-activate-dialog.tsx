"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import { MemberSelectField } from "@/shared/components/ui/member-select-field";
import { Modal } from "@/shared/components/ui/modal";
import { useAssignableMembers } from "@/shared/session/assignable-members";
import { readTabPrincipalEpoch } from "@/shared/session/session-principal";
import { updateProperty } from "../api/property.api";
import { propertyKeys } from "../hooks/property-queries";
import { describePropertyError } from "../model/messages";

export type ActivateTarget = {
  propertyId: number;
  name: string;
  address: string | null;
  managingMembershipId?: number | null;
  version: number;
};

type Outcome = { target: ActivateTarget; reason?: string };

const ADDRESS_REQUIRED = "주소가 없습니다. 매물 수정에서 주소를 입력한 뒤 활성 등록해 주세요.";

/**
 * 임시저장 매물 여러 건을 한 건씩 차례로 활성 등록한다. 서버에는 한 건씩 저장하는 기능만 있으므로 일부가 실패해도
 * 나머지는 계속 처리하고, 처리하지 못한 매물은 이유와 함께 알린다.
 */
export function BulkActivateDialog({
  targets,
  onClose,
  onFinished,
}: {
  targets: ActivateTarget[];
  onClose: () => void;
  /** 결과 안내의 확인을 누를 때 활성 등록한 매물 번호를 넘긴다. */
  onFinished: (activatedIds: number[]) => void;
}) {
  const client = useQueryClient();
  const members = useAssignableMembers();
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
    members.isSuccess && sendable.length > 0 && (unassigned.length === 0 || manager !== "");

  const activate = useMutation({
    retry: false,
    mutationFn: async () => {
      const epoch = readTabPrincipalEpoch("member");
      const results: Outcome[] = withoutAddress.map((target) => ({
        target,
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
          results.push({ target });
        } catch (caught) {
          results.push({
            target,
            reason: describePropertyError(
              caught,
              "활성 등록 결과를 확인하지 못했습니다. 목록에서 등록 단계를 확인해 주세요.",
            ),
          });
        }
        setDone(index + 1);
      }
      return readTabPrincipalEpoch("member") === epoch ? results : null;
    },
    onSuccess: async (results) => {
      if (!results) return;
      setOutcomes(results);
      await client.invalidateQueries({ queryKey: propertyKeys.all });
    },
  });

  if (outcomes) {
    const activated = outcomes.filter((item) => !item.reason);
    const failed = outcomes.filter((item) => item.reason);
    const finish = () => onFinished(activated.map((item) => item.target.propertyId));
    return (
      <Modal
        size="notice"
        isOpen
        title={
          activated.length > 0
            ? `매물 ${activated.length}건을 활성 등록했습니다.`
            : "활성 등록한 매물이 없습니다."
        }
        onClose={finish}
        footer={<Button onClick={finish}>확인</Button>}
      >
        {failed.length > 0 ? (
          <div className="flex flex-col gap-3">
            <p>{failed.length}건은 처리하지 못했습니다.</p>
            <ul className="flex list-disc flex-col gap-2 pl-5" aria-label="처리하지 못한 매물">
              {failed.map((item) => (
                <li key={item.target.propertyId}>
                  <span className="font-semibold text-ink">{item.target.name}</span>
                  <span className="block text-caption">{item.reason}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </Modal>
    );
  }

  return (
    <Modal
      size="notice"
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
              if (canStart && !activate.isPending) activate.mutate();
            }}
          >
            활성 등록
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {withoutAddress.length > 0 ? (
          <p>주소가 없는 {withoutAddress.length}건은 등록하지 않고 결과에서 알려 드립니다.</p>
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
              label={`담당자가 없는 ${unassigned.length}건의 담당자`}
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
              이미 정해진 담당자는 바꾸지 않습니다. 다른 구성원을 고르면 매물마다 담당자 지정 알림이
              갑니다.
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
