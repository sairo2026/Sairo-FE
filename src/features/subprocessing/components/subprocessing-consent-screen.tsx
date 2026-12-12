"use client";

import { ApiError } from "@/shared/api/client";
import { toErrorScreenKind } from "@/shared/api/error-kind";
import { ErrorScreen } from "@/shared/components/feedback/error-screen";
import { PageSkeleton } from "@/shared/components/feedback/skeleton";
import { TextLink } from "@/shared/components/feedback/page-parts";
import { Card } from "@/shared/components/ui/card";
import { PageHeader } from "@/shared/components/ui/page-header";
import { WORK_HOME_PATH } from "@/shared/lib/app-paths";
import type { SubprocessingStatus } from "../api/subprocessing-consent.api";
import { isUnavailableError, useSubprocessingStatus } from "../hooks/subprocessing-queries";
import { useSeoulToday } from "../hooks/use-seoul-today";
import { SUBPROCESSING_COPY as COPY } from "../model/copy";
import { GraceNotice } from "./grace-notice";
import { SubprocessingConsentForm } from "./subprocessing-consent-form";
import { SubprocessingDocuments } from "./subprocessing-documents";
import { SubprocessingHistory } from "./subprocessing-history";
import { SubprocessingStatusCard } from "./subprocessing-status-card";

function Unavailable() {
  return (
    <Card>
      <div className="flex flex-col gap-3">
        <h2 className="text-h3 font-semibold text-ink">{COPY.unavailableTitle}</h2>
        <p className="text-caption text-ink-2">{COPY.unavailableBody}</p>
        <div>
          <TextLink href={WORK_HOME_PATH}>{COPY.backHome}</TextLink>
        </div>
      </div>
    </Card>
  );
}

function Body({ status }: { status: SubprocessingStatus }) {
  const today = useSeoulToday();
  return (
    <>
      <GraceNotice status={status} today={today} />
      <SubprocessingStatusCard status={status} />
      <SubprocessingDocuments status={status} />
      {status.canManage ? (
        <SubprocessingConsentForm status={status} />
      ) : (
        <Card>
          <p className="text-body font-semibold text-ink">{COPY.ownerOnly}</p>
        </Card>
      )}
      {status.canManage ? <SubprocessingHistory /> : null}
    </>
  );
}

/** 사무소 대표가 재위탁 동의를 확인하고 동의·철회하는 화면. 서버가 기능을 끄거나 열어 주지 않으면 안내만 보인다. */
export function SubprocessingConsentScreen() {
  const query = useSubprocessingStatus(true, { isFresh: true });
  const status = query.data;
  const isHidden = (status !== undefined && !status.enabled) || isUnavailableError(query.error);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={COPY.title} description={COPY.description} />
      {query.isPending ? (
        <PageSkeleton label="재위탁 동의 상태를 불러오는 중입니다." />
      ) : isHidden ? (
        <Unavailable />
      ) : status === undefined ? (
        <ErrorScreen
          kind={toErrorScreenKind(query.error)}
          traceId={query.error instanceof ApiError ? query.error.traceId : undefined}
          onRetry={() => void query.refetch()}
        />
      ) : (
        <Body status={status} />
      )}
    </div>
  );
}
