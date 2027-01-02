"use client";

import { CardRegistrationNotice } from "./card-registration-notice";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { ErrorScreen } from "@/shared/components/feedback/error-screen";
import { FlowFrame } from "@/shared/components/feedback/page-parts";
import { PageSkeleton } from "@/shared/components/feedback/skeleton";
import { Button } from "@/shared/components/ui/button";
import { formatSeoulDate } from "@/shared/lib/format";
import { firstBillingOf, hasStartedPaying, useSubscription } from "../hooks/billing-queries";
import { COPY } from "../model/messages";
import { useIsOtherOffice } from "./subscription-office";

export const CARD_GUIDE_SKIP_KEY = "sairo.billing.card-guide.skipped";

function readSkipped(): boolean {
  try {
    return window.sessionStorage.getItem(CARD_GUIDE_SKIP_KEY) === "1";
  } catch {
    return false;
  }
}

function writeSkipped() {
  try {
    window.sessionStorage.setItem(CARD_GUIDE_SKIP_KEY, "1");
  } catch {
    return;
  }
}

const SKIP_STATUSES = ["ENDED", "SUSPENDED"];

/** 로그인 직후 대표에게 카드 등록을 한 번 안내한다. 카드 등록은 결제 준비이며 청구가 아니다. */
export function CardGuideScreen() {
  const router = useRouter();
  const query = useSubscription();
  const isOtherOffice = useIsOtherOffice(query.data);
  const subscription = isOtherOffice ? undefined : query.data;
  const shouldSkip =
    subscription !== undefined &&
    (subscription.readiness.hasBillingKey || SKIP_STATUSES.includes(subscription.status));

  useEffect(() => {
    if (query.isError || shouldSkip || readSkipped()) router.replace("/home");
  }, [query.isError, shouldSkip, router]);

  if (query.isPending) return <PageSkeleton label="구독 상태를 확인하는 중입니다." />;
  if (query.isError) return <ErrorScreen kind="server" onRetry={() => void query.refetch()} />;
  if (shouldSkip) return <PageSkeleton label="이동하는 중입니다." />;

  const firstBillingAt = subscription?.cancellationEffectiveAt
    ? null
    : firstBillingOf(subscription?.firstBillingScheduledAt, subscription?.status);
  const date = firstBillingAt ? formatSeoulDate(firstBillingAt) : null;
  return (
    <FlowFrame
      title="카드 등록"
      description={
        date
          ? COPY.regTopWithDate(date)
          : hasStartedPaying(subscription?.status)
            ? COPY.regTopStarted
            : COPY.regTop
      }
      width="md"
    >
      <p className="text-body text-ink-2">
        카드 등록은 결제 준비이며 청구가 아닙니다. 구독 구매 동의는 별도로 진행합니다.
      </p>
      <CardRegistrationNotice />
      <div className="mt-6 flex flex-wrap gap-3">
        <Button onClick={() => router.push("/billing/card")}>카드 등록하기</Button>
        <Button
          variant="ghost"
          onClick={() => {
            writeSkipped();
            router.replace("/home");
          }}
        >
          나중에 하기
        </Button>
      </div>
    </FlowFrame>
  );
}
