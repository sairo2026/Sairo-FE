"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { FormNotice } from "@/shared/components/feedback/form-frame";
import { Button, ButtonLink } from "@/shared/components/ui/button";
import { ConfirmDialog } from "@/shared/components/ui/modal";
import { useSubprocessingStatus } from "../hooks/subprocessing-queries";
import { SUBPROCESSING_COPY as COPY, SUBPROCESSING_PATH } from "../model/copy";
import { isRestricted } from "../model/restriction";

/**
 * 고객 등록 화면의 미리 알림. 필수 재위탁 동의가 없어 서버가 저장을 막는 사무소에만 보인다.
 * 저장을 눌러 막힌 뒤 동의 화면으로 가면 적던 내용이 사라지므로 적기 전에 알리고, 이미 적었으면 옮기기 전에 확인한다. 상태를 모르면 아무것도 그리지 않는다.
 */
export function CustomerConsentNotice({ isDirty }: { isDirty: boolean }) {
  const router = useRouter();
  const [isLeaving, setIsLeaving] = useState(false);
  // 대표가 다른 기기에서 방금 동의했을 수 있어 화면을 열 때마다 다시 확인하고, 다시 확인하지 못하면 이전 상태로 단정하지 않는다.
  const { data: status, isError } = useSubprocessingStatus(true, { isFresh: true });
  // 기준 문서가 아직 게시되지 않았으면 동의할 수 없으므로 동의하라고 하지 않는다. 저장하면 기존 403 안내가 뜬다.
  if (isError || !status || !status.open || !isRestricted(status)) return null;
  if (!status.canManage) return <FormNotice>{COPY.ownerOnly}</FormNotice>;
  return (
    <div className="flex flex-col items-start gap-3">
      <FormNotice>
        {COPY.requiredDialogBody} {COPY.beforeCustomer}
      </FormNotice>
      {isDirty ? (
        <Button variant="outlined" size="sm" onClick={() => setIsLeaving(true)}>
          {COPY.bannerAction}
        </Button>
      ) : (
        <ButtonLink href={SUBPROCESSING_PATH} variant="outlined" size="sm">
          {COPY.bannerAction}
        </ButtonLink>
      )}
      <ConfirmDialog
        isOpen={isLeaving}
        title={COPY.leaveTitle}
        message={COPY.leaveBody}
        confirmLabel={COPY.bannerAction}
        cancelLabel={COPY.leaveStay}
        onConfirm={() => router.push(SUBPROCESSING_PATH)}
        onCancel={() => setIsLeaving(false)}
      />
    </div>
  );
}
