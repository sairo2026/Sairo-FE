"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import type { ReactNode } from "react";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import { Modal } from "@/shared/components/ui/modal";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { readTabPrincipalEpoch } from "@/shared/session/session-principal";
import { archiveProperty } from "../api/property.api";
import type { PropertyArchiveResult } from "../api/property.api";
import { propertyKeys } from "../hooks/property-queries";
import { LIST_BLOCKED, describePropertyError } from "../model/messages";

export function PropertyArchiveGuide({ draftCount }: { draftCount: number }) {
  return (
    <>
      {draftCount > 0 ? (
        <p>
          임시저장 매물 {draftCount}건은 소유·점유, 관심 매물, 방문 후보, 계약, 승인 또는 신청 허용
          등 참조가 없으면 사진과 함께 완전히 삭제됩니다. 삭제하면 되돌릴 수 없고 백업에서 개별
          복구도 보장되지 않습니다.
        </p>
      ) : null}
      <p>
        활성 매물과 참조가 있는 임시저장 매물은 보관합니다. 기본 목록에서 숨겨지며, 방문 신청 허용은
        회수됩니다.
      </p>
      <p className="text-caption text-ink-2">
        진행 중인 방문 조율, 체결 상태의 계약 또는 다른 사무소를 포함해 예정된 확정 방문이 있으면
        처리할 수 없습니다.
      </p>
      <p className="text-caption text-ink-2">
        매물 목록에서 ‘보관된 매물만 보기’를 켜고 매물 상세에서 ‘복원’을 누르세요. 주소나 담당자가
        유효하지 않으면 임시저장으로 돌아가며, 회수된 허용은 자동 복구되지 않습니다.
      </p>
    </>
  );
}

export type ArchiveTarget = {
  propertyId: number;
  name: string;
  registrationStage: string;
  version: number;
};

export type ArchiveOutcome =
  | { target: ArchiveTarget; ok: true; result: PropertyArchiveResult }
  | { target: ArchiveTarget; ok: false; reason: string };

export function archiveCompletionTitle(results: readonly PropertyArchiveResult[]): string {
  if (results.length === 0) return "처리할 수 있는 매물이 없습니다.";
  if (results.includes("unconfirmed")) return "매물 처리 결과를 확인해 주세요.";
  return "매물 보관이 완료되었습니다.";
}

export const CHECK_ARCHIVE_RESULT =
  "서버가 요청을 처리했지만 보관 또는 삭제 결과를 확인하지 못했습니다. 처리한 사무소의 매물 목록에서 ‘보관된 매물만 보기’로 확인해 주세요.";

/** 보관 또는 삭제를 마친 뒤 보여 주는 안내. 확인을 누르면 다음 화면으로 넘어간다. */
export function ArchiveCompletedModal({
  title,
  children,
  onConfirm,
}: {
  title: string;
  children?: ReactNode;
  onConfirm: () => void;
}) {
  return (
    <Modal
      size="notice"
      isOpen
      title={title}
      onClose={onConfirm}
      footer={<Button onClick={onConfirm}>확인</Button>}
    >
      {children}
    </Modal>
  );
}

/** 여러 매물을 차례로 보관한다. 보관할 수 없는 매물은 건마다 이유를 모아 알려 준다. */
export function BulkArchiveDialog({
  targets,
  isBlocked,
  onClose,
  onFinished,
}: {
  targets: ArchiveTarget[];
  /** 매물 목록 조회가 거부된 동안에는 새로 시작하지 않는다. */
  isBlocked: boolean;
  onClose: () => void;
  /** 결과 안내의 확인을 누를 때 보관에 성공한 매물 번호를 넘긴다. */
  onFinished: (archivedIds: number[]) => void;
}) {
  const queryClient = useQueryClient();
  const { isReadOnly } = useOfficeAccess();
  const started = useRef(false);
  const [outcomes, setOutcomes] = useState<ArchiveOutcome[] | null>(null);
  const canStart = !isReadOnly && !isBlocked;
  const mutation = useMutation({
    retry: false,
    mutationFn: async (): Promise<ArchiveOutcome[] | null> => {
      const epoch = readTabPrincipalEpoch("member");
      const results: ArchiveOutcome[] = [];
      for (const target of targets) {
        // 처리하는 사이 로그아웃했거나 다른 계정으로 바뀌었으면 남은 매물을 보내지 않는다.
        if (readTabPrincipalEpoch("member") !== epoch) return null;
        try {
          const result = await archiveProperty(target);
          results.push({ target, ok: true, result });
        } catch (caught) {
          results.push({
            target,
            ok: false,
            reason: describePropertyError(caught, "보관하지 못했습니다. 다시 시도해 주세요."),
          });
        }
      }
      return readTabPrincipalEpoch("member") === epoch ? results : null;
    },
    onSuccess: async (results) => {
      if (!results) {
        onClose();
        return;
      }
      await queryClient.invalidateQueries({ queryKey: propertyKeys.all });
      setOutcomes(results);
    },
  });

  if (outcomes) {
    const done = outcomes.filter((item) => item.ok);
    const results = done.map((item) => item.result);
    const failed = outcomes.filter(
      (item): item is Extract<ArchiveOutcome, { ok: false }> => !item.ok,
    );
    return (
      <ArchiveCompletedModal
        title={archiveCompletionTitle(results)}
        onConfirm={() => onFinished(done.map((item) => item.target.propertyId))}
      >
        {results.includes("unconfirmed") ? <p>{CHECK_ARCHIVE_RESULT}</p> : null}
        {failed.length > 0 ? (
          <div className="flex flex-col gap-3">
            <p>
              {done.length > 0 ? `${done.length}건을 처리했고 ` : ""}
              {failed.length}건은 처리하지 못했습니다.
            </p>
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
      </ArchiveCompletedModal>
    );
  }

  const draftCount = targets.filter((item) => item.registrationStage === "DRAFT").length;
  return (
    <Modal
      size="notice"
      isOpen
      title={`선택한 매물 ${targets.length}건을 보관하시겠습니까?`}
      onClose={() => {
        if (!mutation.isPending) onClose();
      }}
      footer={
        <>
          <Button variant="cancel" onClick={onClose} disabled={mutation.isPending}>
            취소
          </Button>
          <Button
            isLoading={mutation.isPending}
            disabled={!canStart}
            onClick={() => {
              // 화면이 다시 그려지기 전의 연속 클릭으로 두 번 보내지 않는다.
              if (!canStart || started.current) return;
              started.current = true;
              mutation.mutate(undefined, { onError: () => (started.current = false) });
            }}
          >
            보관
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {isBlocked && !mutation.isPending ? <FormAlert>{LIST_BLOCKED}</FormAlert> : null}
        <PropertyArchiveGuide draftCount={draftCount} />
        <p className="text-caption">처리하지 못한 매물은 결과에서 따로 알려 드립니다.</p>
      </div>
    </Modal>
  );
}
