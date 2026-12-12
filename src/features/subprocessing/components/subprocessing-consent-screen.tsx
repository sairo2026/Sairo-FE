"use client";

import { ApiError } from "@/shared/api/client";
import { toErrorScreenKind } from "@/shared/api/error-kind";
import { ErrorScreen } from "@/shared/components/feedback/error-screen";
import { PageSkeleton } from "@/shared/components/feedback/skeleton";
import { Card } from "@/shared/components/ui/card";
import { PageHeader } from "@/shared/components/ui/page-header";
import type { SubprocessingStatus } from "../api/subprocessing-consent.api";
import { isUnavailableError, useSubprocessingStatus } from "../hooks/subprocessing-queries";
import { useSeoulToday } from "../hooks/use-seoul-today";
import { SUBPROCESSING_COPY as COPY } from "../model/copy";
import { GraceNotice } from "./grace-notice";
import { RestrictionNotice } from "./restriction-notice";
import { SubprocessingConsentForm } from "./subprocessing-consent-form";
import { SubprocessingDocuments } from "./subprocessing-documents";
import { SubprocessingHistory } from "./subprocessing-history";
import { SubprocessingStatusCard } from "./subprocessing-status-card";

function OwnerBody({ status }: { status: SubprocessingStatus }) {
  const today = useSeoulToday();
  return (
    <>
      <GraceNotice status={status} today={today} />
      <SubprocessingStatusCard status={status} />
      <SubprocessingDocuments status={status} />
      <SubprocessingConsentForm status={status} />
      <SubprocessingHistory />
    </>
  );
}

/**
 * 사무소 대표가 재위탁 동의를 확인하고 동의·철회하는 화면.
 * 서버가 기능을 끄거나(enabled=false) 열어 주지 않으면(404·403) 없는 화면과 같은 안내만 보이고,
 * 확인이 끝나기 전에는 제목도 그리지 않는다. 대표가 아니면 서버가 제한 중이라고 알려 준 경우의 제한 안내와 "대표가 동의해야 합니다"만 보인다.
 */
export function SubprocessingConsentScreen() {
  const query = useSubprocessingStatus(true, { isFresh: true });
  const status = query.data;
  if (query.isPending) return <PageSkeleton />;
  if ((status !== undefined && !status.enabled) || isUnavailableError(query.error)) {
    return <ErrorScreen kind="not-found" />;
  }
  if (status === undefined) {
    return (
      <ErrorScreen
        kind={toErrorScreenKind(query.error)}
        traceId={query.error instanceof ApiError ? query.error.traceId : undefined}
        onRetry={() => void query.refetch()}
      />
    );
  }
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={COPY.title} description={COPY.description} />
      {status.canManage ? (
        <OwnerBody status={status} />
      ) : (
        <>
          <RestrictionNotice status={status} />
          <Card>
            <p className="text-body font-semibold text-ink">{COPY.ownerOnly}</p>
          </Card>
        </>
      )}
    </div>
  );
}
