"use client";

import { SeatPlanPreview, UserSeatCapacity } from "./user-seat-capacity";
import { CardRegistrationNotice } from "./card-registration-notice";
import { FlatRateContractCard } from "./flat-rate-contract-card";
import { FlatRateQuoteCard } from "./flat-rate-quote-card";
import { GeneralFirstPaidGuide } from "./general-first-paid-guide";
import { useLaunchPaidPromotion } from "./launch-paid-promotion-card";
import { useState } from "react";
import type { BillingPlanListResponse } from "@/lib/api/contracts/billing.schema";
import { MutedNote, StatusBadge, TextLink } from "@/shared/components/feedback/page-parts";
import { QueryGate } from "@/shared/components/feedback/query-gate";
import { PageSkeleton } from "@/shared/components/feedback/skeleton";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { PageHeader } from "@/shared/components/ui/page-header";
import { TextField } from "@/shared/components/ui/text-field";
import { formatKrw } from "@/shared/lib/format";
import { OtherOfficeNotice, useIsOtherOffice } from "./subscription-office";
import { useAcceptedQuoteId } from "../hooks/use-accepted-quote";
import { useFlatRateContract } from "../hooks/use-flat-rate-contract";
import { describeGeneralFirstPaid } from "../model/general-first-paid";
import { useBillingPlans, useSubscription } from "../hooks/billing-queries";
import { serverSplitOf, splitText } from "../model/amount-breakdown";
import { PLAN_LABEL, isMissing } from "../model/labels";
import { COPY } from "../model/messages";
import { estimateMonthly } from "../model/pricing";

function rangeText(minMembers: number, maxMembers: number | null | undefined) {
  if (isMissing(maxMembers)) return `${minMembers}인 이상`;
  return minMembers === maxMembers ? `${minMembers}인` : `${minMembers}~${maxMembers}인`;
}

function LegacyPlansView({ data }: { data: BillingPlanListResponse }) {
  const [input, setInput] = useState(String(data.memberCount));
  const members = Number(input);
  const estimate = estimateMonthly(data.plans, members);
  const current = estimateMonthly(data.plans, data.memberCount);
  // 현재 인원 기준 금액과 같은 서버 예상 금액에 실린 분해(구형 규칙, 내림)만 보인다. FE가 추정하지 않는다.
  const currentSplit =
    current === null
      ? null
      : (data.plans
          .map((plan) =>
            plan.estimatedAmount === current
              ? serverSplitOf(current, plan.estimatedAmountBreakdown)
              : null,
          )
          .find((split) => split !== null) ?? null);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-3">
        <StatusBadge
          tone={data.priceKind === "START_CUSTOMER" ? "teal" : "blue"}
          label={data.priceKind === "START_CUSTOMER" ? "시작 고객 가격" : "기존 계약 가격"}
        />
        <span className="text-caption text-ink-2">적용 가격 버전 {data.priceVersion}</span>
      </div>
      <div className="flex flex-col gap-1">
        <h2 className="text-h3 font-semibold text-ink">기존 계약 요금 기준</h2>
        <p className="text-caption text-ink-2">{COPY.pricingVatNotice}</p>
      </div>
      {data.plans
        .filter((plan) => plan.tiers.length > 0)
        .map((plan) => (
          <Card key={plan.planCode} title={`${PLAN_LABEL[plan.planCode] ?? plan.planCode} 요금제`}>
            <ul className="flex flex-col divide-y divide-line">
              {plan.tiers.map((tier) => (
                <li
                  key={tier.minMembers}
                  className="flex flex-wrap justify-between gap-2 py-3 text-body"
                >
                  <span className="font-semibold">
                    {rangeText(tier.minMembers, tier.maxMembers)}
                  </span>
                  <span className="text-ink-2">
                    {tier.perSeatPrice
                      ? `월 ${formatKrw(tier.basePrice)}(${tier.includedMembers}명 포함), 추가 1명당 ${formatKrw(tier.perSeatPrice)}`
                      : `월 ${formatKrw(tier.basePrice)}`}{" "}
                    (부가세 포함)
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        ))}
      <Card title="기존 계약 예상 금액">
        <p className="mb-3 text-body text-ink">
          현재 과금 인원 {data.memberCount}명 기준{" "}
          {current === null ? "미확인" : formatKrw(current)}(부가세 포함)
        </p>
        {currentSplit ? (
          <p className="mb-3 text-caption text-ink-2">{splitText(currentSplit)}</p>
        ) : null}
        <TextField
          label="인원 수로 계산해 보기"
          kind="number"
          inputMode="numeric"
          value={input}
          onValueChange={(next) => setInput(next.replace(/\D/g, ""))}
        />
        <p className="mt-3 text-body font-semibold text-primary" aria-live="polite">
          {estimate === null
            ? "1명 이상의 인원을 입력해 주세요."
            : `${members}명: ${formatKrw(estimate)} / 월`}
        </p>
        <MutedNote>요금제는 연 결제 없이 월 선불 자동결제입니다.</MutedNote>
      </Card>
    </div>
  );
}

function LegacyPlans() {
  const query = useBillingPlans();
  return (
    <QueryGate query={query} loadingLabel="기존 계약 요금표를 불러오는 중입니다.">
      {(data) => (data.legacyPurchaseAvailable === false ? null : <LegacyPlansView data={data} />)}
    </QueryGate>
  );
}

/**
 * 출시 프로모션을 신청할 수 있는 사무소가 여기서 정상 요금 계약을 먼저 확정하면 할인 자격을 잃는다.
 * 신청할 수 있는 동안에는 정액 견적·계약 대신 신청 화면으로 보낸다.
 */
function PlanContract() {
  const quoteId = useAcceptedQuoteId();
  const promotion = useLaunchPaidPromotion(null, true, true);
  const canPromote = promotion.data?.enabled === true && promotion.data.state === "ELIGIBLE";
  const contract = useFlatRateContract(quoteId, promotion.data !== undefined && !canPromote);
  if (promotion.isPending) return null;
  // 한 번 확인한 뒤의 주기 조회 실패로 작성 중인 내용을 지우지 않는다. 계약은 확정 직전에 자격을 다시 확인한다.
  if (promotion.isLoadingError) {
    // 새 계약은 막되 이미 확정한 계약 기록은 계속 볼 수 있게 한다.
    return (
      <>
        <Card title="출시 프로모션 확인">
          <p role="alert" className="mb-3 text-caption text-ink-2">
            출시 프로모션 신청 가능 여부를 확인하지 못했습니다. 할인 자격을 잃지 않도록 확인한 뒤에
            요금제 계약을 보여 드립니다.
          </p>
          <Button
            variant="outlined"
            size="sm"
            isLoading={promotion.isFetching}
            onClick={() => void promotion.refetch()}
          >
            다시 확인
          </Button>
        </Card>
        <FlatRateContractCard recordOnly />
      </>
    );
  }
  if (canPromote) {
    return (
      <Card title="출시 프로모션을 신청할 수 있습니다">
        <p className="mb-3 text-body text-ink">
          할인된 첫 결제 금액으로 시작하려면 구독·결제 화면에서 출시 프로모션을 신청해 주세요.
        </p>
        <TextLink href="/billing">구독·결제에서 신청하기</TextLink>
      </Card>
    );
  }
  const guide = describeGeneralFirstPaid(contract.data?.generalFirstPaid);
  return (
    <>
      {/* 계약을 확정한 뒤의 재조회가 실패해도 다음 단계를 다시 확인할 수 있게 한다. */}
      {contract.isError ? (
        <Card title="계약 진행 상태 확인">
          <p role="alert" className="mb-3 text-caption text-ink-2">
            계약 진행 상태를 불러오지 못했습니다. 다시 확인해 주세요.
          </p>
          <Button
            variant="outlined"
            size="sm"
            isLoading={contract.isFetching}
            onClick={() => void contract.refetch()}
          >
            다시 확인
          </Button>
        </Card>
      ) : null}
      {guide && !contract.isError ? (
        <GeneralFirstPaidGuide
          guide={guide}
          currentPath="/billing/plans"
          isRefreshing={contract.isFetching}
          onRecheck={() => {
            void contract.refetch();
            void promotion.refetch();
          }}
        />
      ) : null}
      <FlatRateQuoteCard
        hasOfficeStatus={Boolean(contract.data?.generalFirstPaid)}
        isStatusKnown={contract.isSuccess}
      />
      {/* 다른 견적을 수락하면 새로 시작해, 이전 견적으로 확인 중이던 확정을 보내지 않는다. */}
      <FlatRateContractCard key={quoteId ?? "none"} quoteId={quoteId} />
    </>
  );
}

export function BillingPlansScreen() {
  const subscription = useSubscription();
  const isOtherOffice = useIsOtherOffice(subscription.data);
  const legacyOpen =
    subscription.isSuccess && subscription.data.readiness.legacyPurchaseConsentAvailable === true;

  const header = (
    <PageHeader
      title="요금제 안내"
      description="사무소 단위 월 구독 요금과 현재 인원 기준 예상 금액입니다."
      actions={<TextLink href="/billing">구독 현황으로</TextLink>}
    />
  );
  // 구독이 다른 사무소 것이면 함께 읽은 계약과 인원도 그 사무소 것일 수 있다.
  if (isOtherOffice) {
    return (
      <div className="flex flex-col gap-6">
        {header}
        <OtherOfficeNotice />
      </div>
    );
  }
  // 구독을 처음 읽는 동안에는 어느 사무소의 자료인지 아직 모른다. 한 번 연 뒤에는 입력하던 내용이 지워지지 않게 다시 가리지 않는다.
  if (subscription.isLoading && !subscription.isFetched) {
    return (
      <div className="flex flex-col gap-6">
        {header}
        <PageSkeleton label="요금제 안내를 불러오는 중입니다." />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {header}
      <UserSeatCapacity />
      <PlanContract />
      <SeatPlanPreview />
      {legacyOpen ? <LegacyPlans /> : null}
      <Card title="결제 준비">
        <p className="mb-3 text-body text-ink">
          {legacyOpen
            ? "카드 등록과 구독 구매 동의를 마치면 결제 준비가 끝납니다. 두 단계 모두 그 자리에서 결제되지 않습니다."
            : "유료 이용 동의가 필요하면 구독 화면에서 안내합니다. 카드 등록이나 동의만으로 그 자리에서 결제되지 않습니다."}
        </p>
        <CardRegistrationNotice />
        <div className="flex flex-wrap gap-4">
          <TextLink href="/billing/card">카드 등록하기</TextLink>
          {legacyOpen ? (
            <TextLink href="/billing/consent">구독 구매 동의하기</TextLink>
          ) : (
            <TextLink href="/billing">구독 화면에서 확인하기</TextLink>
          )}
        </div>
      </Card>
    </div>
  );
}
