"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import type {
  PurchaseConsentPreviewResponse,
  SubscriptionPurchaseConsentRequest,
} from "@/lib/api/contracts/billing.schema";
import { ApiError } from "@/shared/api/client";
import { useIdempotencyKeyHolder } from "@/shared/api/idempotency-key";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { DetailList, MutedNote, TextLink } from "@/shared/components/feedback/page-parts";
import { QueryGate } from "@/shared/components/feedback/query-gate";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { PageHeader } from "@/shared/components/ui/page-header";
import { Checkbox } from "@/shared/components/ui/select-field";
import { formatKrw, formatSeoulDate, formatSeoulDateTime } from "@/shared/lib/format";
import { submitPurchaseConsent } from "../api/billing.api";
import {
  billingKeys,
  firstBillingOf,
  hasStartedPaying,
  useConsentPreview,
  useOfficeName,
  useSubscription,
} from "../hooks/billing-queries";
import { serverSplitOf } from "../model/amount-breakdown";
import { MEMBER_BAND_LABEL } from "../model/labels";
import { cardLabel } from "../model/card-issuer";
import { CONSENT_COPY, consentSummaryLine } from "../model/legal-copy";
import { COPY, describeBillingError } from "../model/messages";
import { CommerceNotice } from "./commerce-notice";
import { ReadinessNextStep } from "./readiness-next-step";
import { OtherOfficeNotice, useIsOtherOffice } from "./subscription-office";

const REFETCH_CODES = ["CONSENT_TERMS_MISMATCH", "TERMS_VERSION_CHANGED"];

function consentRequest(
  preview: PurchaseConsentPreviewResponse,
): SubscriptionPurchaseConsentRequest {
  return {
    termsVersion: preview.termsVersion,
    plan: preview.plan,
    memberCount: preview.memberCount,
    priceVersion: preview.priceVersion,
    priceChangeNoticeId: preview.priceChangeNoticeId,
    totalAmountInclVat: preview.totalAmountInclVat,
    amountLimit: preview.amountLimit,
    periodStart: preview.periodStart,
    periodEnd: preview.periodEnd,
    nextChargeAt: preview.nextChargeAt,
    agreed: true,
  };
}

function consentErrorMessage(caught: unknown, serverMessages: Record<string, string>): string {
  if (caught instanceof ApiError) {
    const served = serverMessages[caught.code];
    if (served) return served;
    if (caught.code === "CONSENT_TERMS_MISMATCH") return CONSENT_COPY.errors.amountIncreased;
    if (caught.code === "TERMS_VERSION_CHANGED") return CONSENT_COPY.errors.termsChanged;
    if (caught.code === "PRICE_CHANGE_NOTICE_CLOSED") return CONSENT_COPY.errors.noticeClosed;
  }
  return describeBillingError(caught, "동의를 기록하지 못했습니다. 잠시 뒤에 다시 시도해 주세요.");
}

function CheckItemText({ text }: { text: string }) {
  const required = "[필수]";
  if (!text.startsWith(required)) return <span>{text}</span>;
  return (
    <span>
      <span className="font-semibold text-primary">{required}</span>
      {text.slice(required.length)}
    </span>
  );
}

function ConsentForm({
  preview,
  onStale,
  onRecorded,
}: {
  preview: PurchaseConsentPreviewResponse;
  onStale: (message: string) => void;
  onRecorded: () => void;
}) {
  const queryClient = useQueryClient();
  const { data: subscription } = useSubscription();
  const isOtherOffice = useIsOtherOffice(subscription);
  const officeName = useOfficeName();
  // 서버는 이미 지난 첫 결제 시각도 그대로 준다. 지난 시각을 예정으로 보이지 않는다.
  const current = isOtherOffice ? undefined : subscription;
  const status = current?.status;
  const firstBillingAt = firstBillingOf(preview.firstBillingScheduledAt, status);
  // 이용 중 구독의 미리보기는 지금 이용 기간이 끝난 뒤의 한 달이다. 그 한 달의 결제일은 시작일이고, nextChargeAt은 그다음 결제일이다.
  const isNextPeriod =
    status === "ACTIVE" &&
    !current?.cancellationEffectiveAt &&
    Boolean(current?.currentPeriodEnd) &&
    new Date(current?.currentPeriodEnd as string).getTime() ===
      new Date(preview.periodStart).getTime();
  const [autoCharge, setAutoCharge] = useState(false);
  const [cancelRefund, setCancelRefund] = useState(false);
  const [checkError, setCheckError] = useState<string>();
  const [error, setError] = useState<string>();
  const [done, setDone] = useState(false);
  const submitting = useRef(false);
  const intent = useIdempotencyKeyHolder();

  const mutation = useMutation({
    mutationFn: (body: SubscriptionPurchaseConsentRequest) =>
      submitPurchaseConsent(body, intent.keyFor(body)),
    onSuccess: async () => {
      intent.discard();
      await queryClient.invalidateQueries({ queryKey: billingKeys.subscription });
      setError(undefined);
      onRecorded();
      setDone(true);
    },
    onError: (caught) => {
      const message = consentErrorMessage(caught, preview.errorMessages);
      if (caught instanceof ApiError && REFETCH_CODES.includes(caught.code)) {
        intent.discard();
        setAutoCharge(false);
        setCancelRefund(false);
        onStale(message);
        return;
      }
      setError(message);
    },
    onSettled: () => {
      submitting.current = false;
    },
  });

  function submit() {
    if (submitting.current) return;
    setError(undefined);
    if (!autoCharge || !cancelRefund) {
      setCheckError(COPY.consentChecksMissing);
      return;
    }
    setCheckError(undefined);
    submitting.current = true;
    mutation.mutate(consentRequest(preview));
  }

  if (isOtherOffice) return <OtherOfficeNotice />;
  if (done) {
    return (
      <div className="flex flex-col gap-4">
        <FormNotice>
          구독 조건 확인이 기록됐습니다.{" "}
          {CONSENT_COPY.saved(firstBillingAt ? formatSeoulDate(firstBillingAt) : null)}
        </FormNotice>
        <ReadinessNextStep subscription={subscription} completed="consent" />
      </div>
    );
  }

  const card = subscription?.paymentMethod;
  // 구형 규칙(내림)의 분해다. 서버가 합계·기존 부가세와 맞는 분해를 줄 때만 공급가액 줄을 더하고 FE가 추정하지 않는다.
  const split = serverSplitOf(preview.totalAmountInclVat, preview.amountBreakdown, {
    vat: preview.vatAmount,
  });
  return (
    <div className="flex flex-col gap-6">
      <p className="text-body text-ink">{COPY.consentTop}</p>
      <Card title="구독 조건 요약">
        <p
          data-testid="consent-summary"
          className="mb-5 rounded-control bg-primary-soft px-4 py-3 text-body font-semibold text-ink"
        >
          {consentSummaryLine({
            officeName: officeName.data ?? null,
            memberCount: preview.memberCount,
            monthlyAmount: preview.totalAmountInclVat,
            firstBillingAt,
            cardIssuer: card?.cardIssuer ?? null,
            cardLast4: card?.cardLast4 ?? null,
            hasCard: !!card,
          })}
        </p>
        <DetailList
          items={[
            {
              label: "상품",
              value: `사이로 월 구독 (${MEMBER_BAND_LABEL[preview.plan] ?? preview.plan})`,
            },
            { label: "이용 인원", value: `${preview.memberCount}명` },
            {
              label: "월 금액",
              value: `${formatKrw(preview.totalAmountInclVat)} (부가세 ${formatKrw(preview.vatAmount)} 포함)`,
            },
            ...(split ? [{ label: "공급가액", value: formatKrw(split.supply) }] : []),
            { label: "동의 한도", value: formatKrw(preview.amountLimit) },
            {
              label: "이용 기간",
              value: `${formatSeoulDate(preview.periodStart)} ~ ${formatSeoulDate(preview.periodEnd)}`,
            },
            ...(hasStartedPaying(status) && !firstBillingAt
              ? []
              : [
                  {
                    label: "첫 결제",
                    value: firstBillingAt
                      ? formatSeoulDateTime(firstBillingAt)
                      : status === "PRE_PAYMENT" || status === "ENDED"
                        ? "구독·결제 화면에서 직접 결제할 때"
                        : "첫 결제 예정일 확인 필요",
                  },
                ]),
            ...(isNextPeriod
              ? [
                  { label: "다음 결제", value: formatSeoulDate(preview.periodStart) },
                  { label: "그다음 결제", value: formatSeoulDate(preview.nextChargeAt) },
                ]
              : [{ label: "다음 결제", value: formatSeoulDate(preview.nextChargeAt) }]),
            { label: "가격 버전", value: preview.priceVersion },
            {
              label: "결제수단",
              value: card ? cardLabel(card.cardIssuer, card.cardLast4) : "등록 전",
            },
            { label: "약관 버전", value: preview.termsVersion },
          ]}
        />
        {preview.priceChangeNoticeId ? (
          <MutedNote>
            가격 변경 안내에 대한 동의입니다. 새 가격 버전과 새 금액, 새 한도를 다시 확인해 주세요.
          </MutedNote>
        ) : null}
        <p className="mt-3 text-caption text-ink-2">{COPY.consentLimitNote}</p>
        <p className="mt-1 text-caption text-ink-2">{preview.cancellationTerms}</p>
        <p className="mt-1 text-caption text-ink-2">{preview.refundTerms}</p>
      </Card>
      <Card title="동의">
        <div className="flex flex-col gap-3">
          <Checkbox
            checked={autoCharge}
            disabled={mutation.isPending}
            onCheckedChange={setAutoCharge}
            label={<CheckItemText text={preview.checkItems[0] ?? ""} />}
            requirement="required"
          />
          <Checkbox
            checked={cancelRefund}
            disabled={mutation.isPending}
            onCheckedChange={setCancelRefund}
            label={<CheckItemText text={preview.checkItems[1] ?? ""} />}
            requirement="required"
          />
          <div className="flex flex-wrap gap-4">
            <TextLink href="/legal/refund-policy">{CONSENT_COPY.refundLink}</TextLink>
            <TextLink href="/legal/subscription-terms">{CONSENT_COPY.termsLink}</TextLink>
          </div>
        </div>
        {checkError ? <FormAlert>{checkError}</FormAlert> : null}
        {error ? <FormAlert>{error}</FormAlert> : null}
        <div className="mt-4">
          <Button isLoading={mutation.isPending} onClick={submit}>
            동의하고 확인 완료
          </Button>
        </div>
        <MutedNote>
          {CONSENT_COPY.saved(firstBillingAt ? formatSeoulDate(firstBillingAt) : null)}
        </MutedNote>
      </Card>
      <CommerceNotice />
    </div>
  );
}

export function ConsentScreen({ noticeId, plan }: { noticeId?: number; plan?: string }) {
  const query = useConsentPreview(plan, noticeId);
  // 구독을 읽어 이 사무소의 것인지 확인하기 전에는 동의 조건과 제출 단추를 보이지 않는다.
  const subscription = useSubscription();
  const [stale, setStale] = useState<string>();
  const forbidden = query.isError && query.error instanceof ApiError && query.error.status === 403;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="구독 구매 동의"
        description="결제 전에 금액과 기간, 자동갱신, 해지·환불 조건을 확인합니다."
      />
      {stale ? <FormAlert>{stale}</FormAlert> : null}
      {forbidden ? (
        <Card title="지금은 구매 동의를 진행할 수 없습니다">
          <p className="text-body text-ink">
            이미 구독 중이거나 결제 준비가 끝나지 않았거나 이 작업을 할 수 있는 권한이 없는 경우에
            이 화면이 닫혀 있습니다. 구독 현황에서 현재 상태와 다음 단계를 확인해 주세요.
          </p>
          <div className="mt-4">
            <TextLink href="/billing">구독 현황 보기</TextLink>
          </div>
        </Card>
      ) : (
        <QueryGate query={subscription} loadingLabel="구독 조건을 불러오는 중입니다.">
          {() => (
            <QueryGate query={query} loadingLabel="구독 조건을 불러오는 중입니다.">
              {(preview) => (
                <ConsentForm
                  key={JSON.stringify([
                    consentRequest(preview),
                    preview.checkItems,
                    preview.cancellationTerms,
                    preview.refundTerms,
                  ])}
                  preview={preview}
                  onRecorded={() => setStale(undefined)}
                  onStale={(message) => {
                    setStale(message);
                    void query.refetch();
                  }}
                />
              )}
            </QueryGate>
          )}
        </QueryGate>
      )}
    </div>
  );
}
