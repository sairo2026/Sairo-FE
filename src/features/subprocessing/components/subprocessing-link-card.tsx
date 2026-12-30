"use client";

import { MutedNote, TextLink } from "@/shared/components/feedback/page-parts";
import { Card } from "@/shared/components/ui/card";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { isUnavailableError, useSubprocessingStatus } from "../hooks/subprocessing-queries";
import { isFeatureVisible } from "../model/consent-model";
import { SUBPROCESSING_COPY as COPY, SUBPROCESSING_PATH } from "../model/copy";

/**
 * 사무소 정보 화면의 상시 진입 링크. 서버가 기능을 열어 둔 대표에게만 보이고, 아니면 아무것도 그리지 않는다.
 * 일시적인 조회 실패로 철회하러 가는 길이 사라지지 않도록, 404·403이 아닌 실패에는 링크를 남긴다.
 */
export function SubprocessingLinkCard() {
  const { role } = useOfficeAccess();
  const query = useSubprocessingStatus(role === "OWNER");
  const isUnknown = role === "OWNER" && query.isError && !isUnavailableError(query.error);
  if (!isUnknown && (query.isError || !isFeatureVisible(query.data) || !query.data.canManage)) {
    return null;
  }
  return (
    <Card title={COPY.linkCardTitle}>
      <div className="flex flex-col gap-0.5">
        <TextLink href={SUBPROCESSING_PATH}>{COPY.title}</TextLink>
        <MutedNote>{isUnknown ? COPY.statusUnknown : COPY.linkCardDescription}</MutedNote>
      </div>
    </Card>
  );
}
