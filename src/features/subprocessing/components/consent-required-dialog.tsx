"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Button, ButtonLink } from "@/shared/components/ui/button";
import { Modal } from "@/shared/components/ui/modal";
import { hasUnsavedChanges } from "@/shared/hooks/use-unsaved-changes-guard";
import { SUBPROCESSING_COPY as COPY, SUBPROCESSING_PATH } from "../model/copy";
import { ALLOWED_TASKS_TITLE, allowedTaskLabels } from "../model/restriction";
import { AllowedTaskList } from "./allowed-task-list";

/**
 * 서버가 403 SUBPROCESSING_CONSENT_REQUIRED로 요청을 막았을 때 일반 권한 오류 대신 띄우는 안내.
 * 대표에게는 제한 사실, 허용 업무, 동의 화면 링크를, 그 밖의 구성원에게는 "대표가 동의해야 합니다"만 보인다.
 * 제한 중에도 쓸 수 있는 업무는 서버가 403 본문에 준 코드를 우선하고, 없으면 화면과 같은 기본 안내를 쓴다.
 */
export function ConsentRequiredDialog({
  isOwner,
  allowedTasks,
  onClose,
}: {
  isOwner: boolean;
  allowedTasks?: readonly string[] | null;
  onClose: () => void;
}) {
  const pathname = usePathname();
  const tasks = isOwner ? allowedTaskLabels(allowedTasks) : [];
  const [openedAt] = useState(pathname);
  const [losesInput] = useState(hasUnsavedChanges);
  useEffect(() => {
    if (pathname !== openedAt) onClose();
  }, [pathname, openedAt, onClose]);

  return (
    <Modal
      isOpen
      title={COPY.requiredDialogTitle}
      onClose={onClose}
      footer={
        <>
          <Button variant="cancel" onClick={onClose}>
            닫기
          </Button>
          {isOwner ? (
            <ButtonLink href={SUBPROCESSING_PATH} variant="submit">
              {COPY.bannerAction}
            </ButtonLink>
          ) : null}
        </>
      }
    >
      {isOwner ? (
        <div className="flex flex-col gap-3 text-caption text-ink-2">
          <p className="text-body text-ink">{COPY.requiredDialogBody}</p>
          {losesInput ? <p className="text-body text-ink">{COPY.leaveMayLose}</p> : null}
          {tasks.length > 0 ? (
            <>
              <p>{ALLOWED_TASKS_TITLE}</p>
              <AllowedTaskList labels={tasks} />
            </>
          ) : null}
        </div>
      ) : (
        <p className="text-body font-semibold text-ink">{COPY.ownerOnly}</p>
      )}
    </Modal>
  );
}
