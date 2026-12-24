"use client";

import { DetailList } from "@/shared/components/feedback/page-parts";
import { Card } from "@/shared/components/ui/card";
import { formatKrw, formatSeoulDateTime } from "@/shared/lib/format";
import { useLaunchPromotion } from "../hooks/billing-queries";
import { PLAN_LABEL } from "../model/labels";

const GRANT_STATUS = new Map([
  ["ACTIVE", "이용 중"],
  ["SUSPENDED", "일시 중단"],
  ["RECONCILIATION_REQUIRED", "확인 필요"],
  ["CONVERSION_PENDING", "전환 대기"],
  ["CANCELLED", "취소"],
  ["REVOKED", "회수"],
  ["ENDED", "종료"],
]);

/**
 * @param hideGeneralBenefit 출시 프로모션 카드가 신청·진행 단계를 안내하는 화면에서 옛 일반 혜택 안내(대상 아님, 아직 기간이 확정되지 않은 일반 N개월 무료)를 숨긴다.
 *   발급된 무료 이용권, 별도 약정 혜택, 확정된 혜택 기간, 실제로 적용된 무료 구독 종료일은 계속 보인다.
 */
export function LaunchPromotionStatus({
  hideGeneralBenefit = false,
}: {
  hideGeneralBenefit?: boolean;
}) {
  const query = useLaunchPromotion();
  const promotion = query.data;
  const eligibility = promotion?.eligibility;
  if (!query.isSuccess || !promotion) return null;

  const trial = promotion.application?.issuedTrial;
  if (trial) {
    return (
      <Card title="출시 무료 이용권" tone="panel">
        <DetailList
          layout="stacked"
          items={[
            { label: "발급 상태", value: GRANT_STATUS.get(trial.status) ?? "상태 확인 필요" },
            { label: "요금제", value: PLAN_LABEL[trial.planCode] },
            { label: "전체 사용자 정원", value: `${trial.memberLimit}명` },
            { label: "정상 월 이용료", value: formatKrw(trial.monthlyAmountWon) },
            { label: "시작 시각", value: formatSeoulDateTime(trial.startsAt) },
            { label: "종료 시각", value: formatSeoulDateTime(trial.endsAt), emphasis: true },
          ]}
        />
      </Card>
    );
  }

  if (!eligibility) return null;

  const { status, offer, freeMonths, joinedAt, eligibleStartsAt, eligibleEndsAt } = eligibility;
  if (hideGeneralBenefit && status === "INELIGIBLE") return null;
  if (
    hideGeneralBenefit &&
    offer === "GENERAL" &&
    status !== "PERIOD_CALCULATED" &&
    !promotion.currentTrialEndsAt
  ) {
    return null;
  }
  if (status === "INELIGIBLE") {
    return (
      <Card
        title="출시 기념 혜택"
        description="이번 출시 혜택 대상이 아니며 기존에 부여된 무료 기간은 유지됩니다."
        tone="panel"
      />
    );
  }
  if (offer === "NONE") return null;

  const offerName = offer === "GENERAL" ? "일반 출시 혜택" : "별도 약정 혜택";
  return (
    <Card
      title="출시 기념 혜택"
      description={
        status === "AWAITING_AVAILABILITY"
          ? "혜택 대상입니다. 이용이 가능해지면 무료 이용 기간을 확인할 수 있습니다."
          : "혜택 기간과 현재 구독에 적용된 종료일을 확인할 수 있습니다."
      }
      tone="panel"
    >
      <DetailList
        layout="stacked"
        items={[
          { label: "혜택", value: `${offerName} · ${freeMonths}개월 무료`, emphasis: true },
          { label: "사무소 가입일", value: joinedAt ? formatSeoulDateTime(joinedAt) : null },
          {
            label: "확인된 혜택 기간",
            value:
              status === "PERIOD_CALCULATED" && eligibleStartsAt && eligibleEndsAt
                ? `${formatSeoulDateTime(eligibleStartsAt)} ~ ${formatSeoulDateTime(eligibleEndsAt)}`
                : "이용 가능일 확인 후 안내",
            emphasis: status === "PERIOD_CALCULATED",
          },
          {
            label: "현재 구독의 무료 종료일",
            value: promotion.currentTrialEndsAt
              ? formatSeoulDateTime(promotion.currentTrialEndsAt)
              : "확인된 무료 구독 없음",
            emphasis: Boolean(promotion.currentTrialEndsAt),
          },
        ]}
      />
    </Card>
  );
}
