"use client";

import { EmptyState } from "@/shared/components/feedback/empty-state";
import { TextLink } from "@/shared/components/feedback/page-parts";
import { QueryGate } from "@/shared/components/feedback/query-gate";
import { Card } from "@/shared/components/ui/card";
import { PageHeader } from "@/shared/components/ui/page-header";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { useAuthStatus } from "../hooks/billing-queries";
import { isMissing } from "../model/labels";
import { RETURN_COPY, SUSPENSION_COPY } from "../model/legal-copy";
import { WebPurchaseOnly } from "@/shared/lib/native-app";
import { breakSentences } from "@/shared/lib/sentences";

export function formatRemaining(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3600);
  if (days > 0) return hours > 0 ? `${days}일 ${hours}시간` : `${days}일`;
  const minutes = Math.floor((seconds % 3600) / 60);
  return hours > 0 ? `${hours}시간 ${minutes}분` : `${minutes}분`;
}

export function AuthSuspensionScreen() {
  const query = useAuthStatus();
  const { context } = useOfficeAccess();
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="인증 중단과 재개"
        description="사무소 인증이 중단됐을 때 다시 인증받고 구독을 재개하는 방법입니다."
        actions={<TextLink href="/billing">구독 현황으로</TextLink>}
      />
      <QueryGate query={query} loadingLabel="인증 상태를 불러오는 중입니다.">
        {(status) =>
          status.authSuspended ? (
            <div className="flex flex-col gap-6">
              <Card title={SUSPENSION_COPY.title}>
                <p className="whitespace-pre-line text-body text-ink">
                  {breakSentences(SUSPENSION_COPY.body)}
                </p>
                <dl className="mt-4 grid grid-cols-1 gap-2 text-body sm:grid-cols-[160px_1fr]">
                  {status.suspendedAt ? (
                    <>
                      <dt className="font-semibold text-ink-2">중단 시각</dt>
                      <dd>{formatSeoulDateTime(status.suspendedAt)}</dd>
                    </>
                  ) : null}
                  {status.reauthDeadlineAt ? (
                    <>
                      <dt className="font-semibold text-ink-2">재인증 기한</dt>
                      <dd>{formatSeoulDateTime(status.reauthDeadlineAt)}</dd>
                    </>
                  ) : null}
                  {isMissing(status.trialRemainingSeconds) ? null : (
                    <>
                      <dt className="font-semibold text-ink-2">보존된 무료 기간</dt>
                      <dd>{formatRemaining(status.trialRemainingSeconds)}</dd>
                    </>
                  )}
                </dl>
              </Card>
              <Card title="재개 방법">
                <ol className="flex list-decimal flex-col gap-2 pl-5 text-body text-ink">
                  <li>
                    소명 자료를 <TextLink href="/support">고객지원</TextLink>으로 제출합니다.
                    운영자가 확인한 뒤 재개를 처리합니다.
                  </li>
                  <li>
                    {/* 앱에서는 새 구독을 신청할 수 없어 구매 절차를 안내하지 않는다. */}
                    <WebPurchaseOnly fallback="재개된 뒤 남은 무료 기간이 있으면 이어서 이용합니다. 이용 상태는 구독 현황에서 확인합니다.">
                      재개된 뒤 남은 무료 기간이 있으면 이어서 이용하고, 없으면 카드 등록과 구독
                      구매 동의로 다시 구매합니다.
                    </WebPurchaseOnly>
                  </li>
                  <li>
                    중단으로 환불 대상이 된 잔여 유료기간의 진행은{" "}
                    <TextLink href="/billing/refunds">환불 신청 내역</TextLink>에서 확인합니다.
                  </li>
                </ol>
                <div className="mt-3">
                  <TextLink href="/support">지원 문의</TextLink>
                </div>
              </Card>
            </div>
          ) : context.accessCondition === "AUTH_REVOKED" ? (
            // 인증이 회수돼도 구독은 중단되지 않을 수 있다. 이때 서버는 재인증 기한을 주지 않는다.
            <EmptyState
              title="사무소 인증이 회수되었습니다."
              description="회수 사유를 확인하고 소명 자료를 고객지원으로 제출해 주세요."
              action={
                <span className="flex flex-wrap justify-center gap-4">
                  <TextLink href="/office/verification">회수 사유 보기</TextLink>
                  <TextLink href="/support">고객지원 문의</TextLink>
                </span>
              }
            />
          ) : (
            <EmptyState title="인증 중단으로 멈춘 구독이 없습니다." />
          )
        }
      </QueryGate>
    </div>
  );
}

export function ReturnGuideScreen() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="자료 반환과 보관 안내"
        description="구독이 끝난 뒤 자료를 돌려받는 절차입니다."
        actions={<TextLink href="/billing">구독 현황으로</TextLink>}
      />
      <Card title={RETURN_COPY.title}>
        <p className="whitespace-pre-line text-body text-ink">{breakSentences(RETURN_COPY.body)}</p>
      </Card>
      <Card title={RETURN_COPY.reauthTitle}>
        <p className="whitespace-pre-line text-body text-ink">
          {breakSentences(RETURN_COPY.reauth)}
        </p>
      </Card>
      <Card title={RETURN_COPY.archiveTitle}>
        <p className="text-body text-ink">{RETURN_COPY.archive}</p>
      </Card>
      <Card title="장기 보관">
        <p className="text-body text-ink">
          장기 보관을 원하면 별도 보관계약이 필요합니다. 계약은 사이로 운영자가 체결한 뒤 보관권한을
          발급합니다.
        </p>
        <div className="mt-3">
          <TextLink href="/support">보관계약 문의</TextLink>
        </div>
      </Card>
    </div>
  );
}
