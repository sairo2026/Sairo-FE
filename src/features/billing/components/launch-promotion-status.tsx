"use client";

import { DetailList, MutedNote } from "@/shared/components/feedback/page-parts";
import { Card } from "@/shared/components/ui/card";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { useLaunchPromotion } from "../hooks/billing-queries";

export function LaunchPromotionStatus() {
  const query = useLaunchPromotion();
  const promotion = query.data;
  const eligibility = promotion?.eligibility;
  if (!query.isSuccess || !promotion || !eligibility) return null;

  const { status, offer, freeMonths, joinedAt, eligibleStartsAt, eligibleEndsAt } = eligibility;
  if (status === "INELIGIBLE") {
    return (
      <Card title="출시 기념 혜택" tone="flat" className="p-6">
        <MutedNote>이번 출시 혜택 대상이 아닙니다. 기존에 부여된 무료 기간은 유지됩니다.</MutedNote>
      </Card>
    );
  }
  if (offer === "NONE") return null;

  const offerName = offer === "GENERAL" ? "일반 출시 혜택" : "별도 약정 혜택";
  return (
    <Card title="출시 기념 혜택" tone="flat" className="p-6">
      <p className="mb-4 text-body text-ink">
        {status === "AWAITING_AVAILABILITY"
          ? "혜택 대상입니다. 이용이 가능해지면 무료 이용 기간을 확인할 수 있습니다."
          : "혜택 기간을 확인했습니다. 현재 구독에 적용된 종료일은 아래에서 확인할 수 있습니다."}
      </p>
      <DetailList
        items={[
          { label: "혜택", value: `${offerName} · ${freeMonths}개월 무료` },
          { label: "사무소 가입일", value: joinedAt ? formatSeoulDateTime(joinedAt) : null },
          {
            label: "확인된 혜택 기간",
            value:
              status === "PERIOD_CALCULATED" && eligibleStartsAt && eligibleEndsAt
                ? `${formatSeoulDateTime(eligibleStartsAt)} ~ ${formatSeoulDateTime(eligibleEndsAt)}`
                : "이용 가능일 확인 후 안내",
          },
          {
            label: "현재 구독의 무료 종료일",
            value: promotion.currentTrialEndsAt
              ? formatSeoulDateTime(promotion.currentTrialEndsAt)
              : "확인된 무료 구독 없음",
          },
        ]}
      />
    </Card>
  );
}
