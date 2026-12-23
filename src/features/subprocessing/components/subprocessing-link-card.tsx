"use client";

import { MutedNote, TextLink } from "@/shared/components/feedback/page-parts";
import { Card } from "@/shared/components/ui/card";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { useSubprocessingStatus } from "../hooks/subprocessing-queries";
import { isFeatureVisible } from "../model/consent-model";
import { SUBPROCESSING_COPY as COPY, SUBPROCESSING_PATH } from "../model/copy";

/** 사무소 정보 화면의 상시 진입 링크. 서버가 기능을 열어 둔 대표에게만 보이고, 아니면 아무것도 그리지 않는다. */
export function SubprocessingLinkCard() {
  const { role } = useOfficeAccess();
  const query = useSubprocessingStatus(role === "OWNER");
  if (!isFeatureVisible(query.data) || !query.data.canManage) return null;
  return (
    <Card title={COPY.linkCardTitle}>
      <div className="flex flex-col gap-0.5">
        <TextLink href={SUBPROCESSING_PATH}>{COPY.title}</TextLink>
        <MutedNote>{COPY.linkCardDescription}</MutedNote>
      </div>
    </Card>
  );
}
