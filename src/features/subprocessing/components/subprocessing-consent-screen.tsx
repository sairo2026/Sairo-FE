"use client";

import { toErrorScreenKind } from "@/shared/api/error-kind";
import { ErrorScreen } from "@/shared/components/feedback/error-screen";
import { PageSkeleton } from "@/shared/components/feedback/skeleton";
import { Card } from "@/shared/components/ui/card";
import { PageHeader } from "@/shared/components/ui/page-header";
import { SubprocessingSummary } from "@/shared/legal/subprocessing-summary";
import type { RequiredConsentEffect } from "@/shared/legal/subprocessing-summary";
import { useLegalCompanyInfo } from "@/shared/legal/use-legal-values";
import type { SubprocessingStatus } from "../api/subprocessing-consent.api";
import { isUnavailableError, useSubprocessingStatus } from "../hooks/subprocessing-queries";
import { SUBPROCESSING_COPY as COPY } from "../model/copy";
import { isRequiredEffective, notOpenState } from "../model/consent-model";
import { isRestricted } from "../model/restriction";
import { NotOpenNotice } from "./not-open-notice";
import { SubprocessingConsentForm } from "./subprocessing-consent-form";
import { SubprocessingDocuments } from "./subprocessing-documents";
import { SubprocessingHistory } from "./subprocessing-history";
import { SubprocessingStatusCard } from "./subprocessing-status-card";

/** 요약에 적을 필수 동의 안내. 서버가 제한 여부를 주지 않았거나 이미 동의했으면 문서가 정한 내용만 전한다. */
function requiredConsentEffect(status: SubprocessingStatus): RequiredConsentEffect {
  if (status.restricted === false) return isRequiredEffective(status) ? "DOCUMENT" : "NOT_BLOCKED";
  return isRestricted(status) ? "BLOCKED" : "DOCUMENT";
}

function OwnerBody({
  status,
  isRefreshing,
}: {
  status: SubprocessingStatus;
  isRefreshing: boolean;
}) {
  const company = useLegalCompanyInfo(undefined, true);
  // 조회가 끝나기 전과 실패 후에는 캐시에 남은 상호로 원문이나 동의 문구를 확정하지 않는다.
  const businessName =
    company.isSuccess && !company.isFetching && !company.isPlaceholderData && !company.isPaused
      ? company.data.businessName
      : undefined;
  return (
    <>
      <SubprocessingSummary requiredEffect={requiredConsentEffect(status)} />
      <SubprocessingStatusCard status={status} />
      <SubprocessingDocuments status={status} businessName={businessName} />
      <SubprocessingConsentForm
        status={status}
        businessName={businessName}
        isRefreshing={isRefreshing}
        isCompanyLoading={company.isFetching}
        onReloadCompany={() => void company.refetch()}
      />
      <SubprocessingHistory />
    </>
  );
}

/**
 * 사무소 대표가 재위탁 동의를 확인하고 동의·철회하는 화면.
 * 서버가 기능을 끄거나(enabled=false) 열어 주지 않으면(404·403) 없는 화면과 같은 안내만 보이고,
 * 확인이 끝나기 전에는 제목도 그리지 않는다. 대표가 아니면 대표가 동의했는지만 보이고 동의 수단은 없다.
 * 마지막 조회가 실패했으면 앞서 받아 둔 상태가 있어도 쓰지 않는다. 이미 바뀐 동의 상태나 문서를 현재 값처럼 보이지 않게 한다.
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
  if (status === undefined || query.isError) {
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
        <OwnerBody status={status} isRefreshing={query.isFetching} />
      ) : (
        <Card>
          <p className="text-body font-semibold text-ink">
            {isRequiredEffective(status) ? COPY.staffConsented : COPY.ownerOnly}
          </p>
        </Card>
      )}
    </div>
  );
}
