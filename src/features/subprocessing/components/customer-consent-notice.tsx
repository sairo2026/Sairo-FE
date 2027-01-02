"use client";

import { FormNotice } from "@/shared/components/feedback/form-frame";
import { ButtonLink } from "@/shared/components/ui/button";
import { useSubprocessingStatus } from "../hooks/subprocessing-queries";
import { SUBPROCESSING_COPY as COPY, SUBPROCESSING_PATH } from "../model/copy";
import { isRestricted } from "../model/restriction";

/**
 * 고객 등록 화면의 미리 알림. 필수 재위탁 동의가 없어 서버가 저장을 막는 사무소에만 보인다.
 * 저장을 눌러 막힌 뒤 동의 화면으로 가면 적던 내용이 사라지므로 적기 전에 알린다. 상태를 모르면 아무것도 그리지 않는다.
 */
export function CustomerConsentNotice() {
  const { data: status } = useSubprocessingStatus();
  if (!status || !isRestricted(status)) return null;
  if (!status.canManage) return <FormNotice>{COPY.ownerOnly}</FormNotice>;
  return (
    <div className="flex flex-col items-start gap-3">
      <FormNotice>
        {COPY.requiredDialogBody} {COPY.beforeCustomer}
      </FormNotice>
      <ButtonLink href={SUBPROCESSING_PATH} variant="outlined" size="sm">
        {COPY.bannerAction}
      </ButtonLink>
    </div>
  );
}
