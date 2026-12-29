"use client";

import { toErrorScreenKind } from "@/shared/api/error-kind";
import { ErrorScreen } from "@/shared/components/feedback/error-screen";
import { PageSkeleton } from "@/shared/components/feedback/skeleton";
import { Card } from "@/shared/components/ui/card";
import { PageHeader } from "@/shared/components/ui/page-header";
import { useLegalCompanyInfo } from "@/shared/legal/use-legal-values";
import type { SubprocessingStatus } from "../api/subprocessing-consent.api";
import { isUnavailableError, useSubprocessingStatus } from "../hooks/subprocessing-queries";
import { SUBPROCESSING_COPY as COPY } from "../model/copy";
import { notOpenState } from "../model/consent-model";
import { NotOpenNotice } from "./not-open-notice";
import { SubprocessingConsentForm } from "./subprocessing-consent-form";
import { SubprocessingDocuments } from "./subprocessing-documents";
import { SubprocessingHistory } from "./subprocessing-history";
import { SubprocessingStatusCard } from "./subprocessing-status-card";

function OwnerBody({ status }: { status: SubprocessingStatus }) {
  const company = useLegalCompanyInfo();
  return (
    <>
      <SubprocessingStatusCard status={status} />
      <SubprocessingDocuments status={status} businessName={company.data?.businessName} />
      <SubprocessingConsentForm status={status} />
      <SubprocessingHistory />
    </>
  );
}

/**
 * 사무소 대표가 재위탁 동의를 확인하고 동의·철회하는 화면.
 * 서버가 기능을 끄거나(enabled=false) 열어 주지 않으면(404·403) 없는 화면과 같은 안내만 보이고,
 * 확인이 끝나기 전에는 제목도 그리지 않는다. 대표가 아니면 "대표가 동의해야 합니다"만 보인다.
 */
export function SubprocessingConsentScreen() {
  const query = useSubprocessingStatus(true, { isFresh: true });
  const status = query.data;
  if (query.isPending) return <PageSkeleton />;
  const notOpen = notOpenState(status);
  if (
    (status !== undefined && !status.enabled && notOpen === null) ||
    isUnavailableError(query.error)
  ) {
    return <ErrorScreen kind="not-found" />;
  }
  if (status === undefined) {
    return (
      <ErrorScreen
        kind={toErrorScreenKind(query.error)}
        error={query.error}

        onRetry={() => void query.refetch()}
      />
    );
  }
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={COPY.title} description={COPY.description} />
      {notOpen !== null && status ? (
        <NotOpenNotice state={notOpen} status={status} />
      ) : status.canManage ? (
        <OwnerBody status={status} />
      ) : (
        <Card>
          <p className="text-body font-semibold text-ink">{COPY.ownerOnly}</p>
        </Card>
      )}
    </div>
  );
}
