"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import { Modal } from "@/shared/components/ui/modal";
import { useUnsavedChangesGuard } from "@/shared/hooks/use-unsaved-changes-guard";
import { isWriteOutcomeUnknown } from "@/shared/lib/write-outcome";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { readTabPrincipalEpoch } from "@/shared/session/session-principal";
import { archiveProperty, fetchProperty } from "../api/property.api";
import type { PropertyArchiveResult } from "../api/property.api";
import { propertyKeys, refreshPropertyQueries } from "../hooks/property-queries";
import { LIST_BLOCKED, describePropertyError, isApiCode, isApiStatus } from "../model/messages";
import { BlockedRetryNotice } from "./blocked-retry-notice";
import type { BlockedList } from "./blocked-retry-notice";
import { ResultList } from "./bulk-result-list";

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

/** unknown은 서버가 보관했는지 알 수 없는 경우다. 실패로 알리면 이미 보관된 매물을 다시 건드리게 된다. */
type ArchiveOutcome =
  | { target: ArchiveTarget; status: "done"; result: PropertyArchiveResult }
  | { target: ArchiveTarget; status: "failed"; reason: string; needsReselect?: boolean }
  | { target: ArchiveTarget; status: "unknown"; reason?: string };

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
  size = "notice",
  children,
  retry,
  onConfirm,
}: {
  title: string;
  /** 매물 목록이 길어질 수 있는 안내는 안쪽에서 스크롤되는 form을 쓴다. */
  size?: "notice" | "form";
  children?: ReactNode;
  /** 확인 옆에 두는 다시 시도 버튼 */
  retry?: ReactNode;
  onConfirm: () => void;
}) {
  return (
    <Modal
      size={size}
      isOpen
      title={title}
      onClose={onConfirm}
      footer={
        <>
          {retry}
          <Button onClick={onConfirm}>확인</Button>
        </>
      }
    >
      {children}
    </Modal>
  );
}

const ARCHIVE_FAILED = "보관하지 못했습니다. 다시 시도해 주세요.";
const NOT_VISIBLE =
  "매물을 더 볼 수 없어 처리됐는지 확인하지 못했습니다. 매물 목록과 ‘보관된 매물만 보기’에서 확인해 주세요.";
const CHANGED_SINCE_CONFIRM =
  "확인한 뒤 매물 내용이나 등록 단계가 바뀌었습니다. 목록에서 최신 내용을 확인한 뒤 다시 선택해 주세요.";

async function sendArchive(target: ArchiveTarget, wasUnknown = false): Promise<ArchiveOutcome> {
  try {
    return { target, status: "done", result: await archiveProperty(target) };
  } catch (caught) {
    if (wasUnknown && mayFollowOwnArchive(caught)) return { target, status: "unknown" };
    if (!isWriteOutcomeUnknown(caught)) {
      return { target, status: "failed", reason: describePropertyError(caught, ARCHIVE_FAILED) };
    }
    const latest = await fetchProperty(target.propertyId).catch(() => null);
    return latest?.deletedAt
      ? { target, status: "done", result: "archived" }
      : { target, status: "unknown" };
  }
}

/** 앞선 요청이 뒤늦게 처리됐을 때도 나오는 거절인지. 이것만으로는 보관되지 않았다고 할 수 없다. */
function mayFollowOwnArchive(error: unknown): boolean {
  return (
    isApiCode(error, "VERSION_CONFLICT") ||
    isApiCode(error, "PROPERTY_ARCHIVED") ||
    isApiStatus(error, 404)
  );
}

/**
 * 처리하지 못한 매물만 최신 상태를 다시 읽고 보낸다. 확인 창에서 안내한 결과와 달라질 매물은 보내지 않는다.
 * isHalted는 최신 상태를 읽는 사이 화면을 떠났거나 계정이 바뀌어 더 보내면 안 되는지를 알려 준다.
 */
async function retryArchive(
  previous: ArchiveOutcome,
  isHalted: () => boolean,
): Promise<ArchiveOutcome> {
  const { target } = previous;
  let latest;
  try {
    latest = await fetchProperty(target.propertyId);
  } catch (caught) {
    if (isWriteOutcomeUnknown(caught)) return previous;
    // 보관된 매물은 상세 조회가 되고 완전히 삭제된 매물만 404이지만, 다른 사람이 지웠거나 접근할 수 없는 경우와
    // 구분되지 않는다. 처리했다고 세지 않고 확인하지 못한 채로 둔다.
    if (previous.status === "unknown") return { target, status: "unknown", reason: NOT_VISIBLE };
    return { target, status: "failed", reason: describePropertyError(caught, ARCHIVE_FAILED) };
  }
  if (latest.deletedAt) return { target, status: "done", result: "archived" };
  // 임시저장 매물은 완전히 삭제될 수 있어, 확인한 뒤 바뀐 내용까지 지우지 않게 다시 고르도록 한다.
  const isChanged =
    latest.registrationStage !== target.registrationStage ||
    (target.registrationStage === "DRAFT" && latest.version !== target.version);
  if (isChanged) {
    return { target, status: "failed", reason: CHANGED_SINCE_CONFIRM, needsReselect: true };
  }
  if (isHalted()) return previous;
  return sendArchive({ ...target, version: latest.version }, previous.status === "unknown");
}

function canRetryArchive(item: ArchiveOutcome): boolean {
  return item.status === "unknown" || (item.status === "failed" && !item.needsReselect);
}

/** 여러 매물을 차례로 보관한다. 보관할 수 없는 매물은 건마다 이유를 모아 알려 준다. */
export function BulkArchiveDialog({
  targets,
  blocked,
  onClose,
  onFinished,
}: {
  targets: ArchiveTarget[];
  /** 매물 목록 조회가 거부된 동안에는 새로 시작하거나 다시 시도하지 않는다. */
  blocked: BlockedList | null;
  onClose: () => void;
  /** 결과 안내의 확인을 누를 때 보관에 성공한 매물 번호를 넘긴다. */
  onFinished: (archivedIds: number[]) => void;
}) {
  const queryClient = useQueryClient();
  const { isReadOnly } = useOfficeAccess();
  const [epoch] = useState(() => readTabPrincipalEpoch("member"));
  const started = useRef(false);
  const left = useRef(false);
  useEffect(() => {
    // 화면을 떠나면 보이지 않는 곳에서 남은 매물을 계속 보내지 않는다.
    left.current = false;
    return () => {
      left.current = true;
    };
  }, []);
  const [outcomes, setOutcomes] = useState<ArchiveOutcome[] | null>(null);
  const canStart = !isReadOnly && blocked === null;
  const mutation = useMutation({
    retry: false,
    mutationFn: async (
      previous: readonly ArchiveOutcome[] | null,
    ): Promise<ArchiveOutcome[] | null> => {
      const isHalted = () => left.current || readTabPrincipalEpoch("member") !== epoch;
      const results: ArchiveOutcome[] = [];
      for (const item of previous ??
        targets.map((target) => ({ target, status: "new" as const }))) {
        // 처리하는 사이 로그아웃했거나 다른 계정으로 바뀌었으면 남은 매물을 보내지 않는다.
        if (isHalted()) return null;
        if (item.status === "new") results.push(await sendArchive(item.target));
        else results.push(canRetryArchive(item) ? await retryArchive(item, isHalted) : item);
      }
      return isHalted() ? null : results;
    },
    onSuccess: async (results) => {
      if (!results) {
        if (left.current) void queryClient.invalidateQueries({ queryKey: propertyKeys.all });
        else onClose();
        return;
      }
      // 목록 조회가 거부됐는지까지 반영된 뒤 결과를 보여 줘, 그 전에 다시 시도할 수 없게 한다.
      await refreshPropertyQueries(queryClient);
      setOutcomes(results);
    },
    onSettled: () => {
      started.current = false;
    },
  });

  useUnsavedChangesGuard(mutation.isPending);

  function start(previous: readonly ArchiveOutcome[] | null) {
    // 화면이 다시 그려지기 전의 연속 클릭으로 두 번 보내지 않는다.
    if (!canStart || started.current) return;
    started.current = true;
    mutation.mutate(previous);
  }

  if (outcomes) {
    const done = outcomes.filter((item) => item.status === "done");
    const results = done.map((item) => item.result);
    const failed = outcomes.filter((item) => item.status === "failed");
    const unknown = outcomes.filter((item) => item.status === "unknown");
    const retryCount = outcomes.filter(canRetryArchive).length;
    return (
      <ArchiveCompletedModal
        size="form"
        title={
          unknown.length > 0 ? "매물 처리 결과를 확인해 주세요." : archiveCompletionTitle(results)
        }
        retry={
          retryCount > 0 && !isReadOnly ? (
            <Button
              variant="outlined"
              isLoading={mutation.isPending}
              disabled={!canStart}
              guardDoubleClick
              onClick={() => start(outcomes)}
            >
              {retryCount}건 다시 시도
            </Button>
          ) : null
        }
        onConfirm={() => {
          if (!mutation.isPending) onFinished(done.map((item) => item.target.propertyId));
        }}
      >
        <div className="flex flex-col gap-4">
          {results.includes("unconfirmed") ? <p>{CHECK_ARCHIVE_RESULT}</p> : null}
          <ResultList
            label="결과를 확인하지 못한 매물"
            guide={(count) =>
              `${count}건은 보관 또는 삭제됐는지 확인하지 못했습니다. 다시 시도하면 최신 상태를 먼저 확인합니다.`
            }
            items={unknown}
          />
          <ResultList
            label="처리하지 못한 매물"
            guide={(count) =>
              `${done.length > 0 ? `${done.length}건을 처리했고 ` : ""}${count}건은 처리하지 못했습니다.`
            }
            items={failed}
          />
          {retryCount > 0 && !isReadOnly && blocked && !mutation.isPending ? (
            <BlockedRetryNotice blocked={blocked} />
          ) : null}
        </div>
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
          <Button isLoading={mutation.isPending} disabled={!canStart} onClick={() => start(null)}>
            보관
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {blocked && !mutation.isPending ? <FormAlert>{LIST_BLOCKED}</FormAlert> : null}
        <PropertyArchiveGuide draftCount={draftCount} />
        <p className="text-caption">처리하지 못한 매물은 결과에서 따로 알려 드립니다.</p>
      </div>
    </Modal>
  );
}
