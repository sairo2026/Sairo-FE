"use client";

import type { SeatCapacity } from "../api/seat-plan.api";
import { useSeatCapacity, useSeatPlanPreview } from "../hooks/billing-queries";
import { PLAN_LABEL } from "../model/labels";
import { useLaunchPaidPromotion } from "./launch-paid-promotion-card";
import { DetailList, TextLink } from "@/shared/components/feedback/page-parts";
import { Card } from "@/shared/components/ui/card";
import { formatKrw, formatSeoulDate } from "@/shared/lib/format";
import { isApiStatus } from "@/shared/lib/api-messages";

export function seatsRequireAdjustment(capacity: SeatCapacity | undefined) {
  return (
    capacity?.contractStatus === "EXPIRED" ||
    (capacity?.contractStatus === "ACTIVE" && capacity.remainingSeats === 0)
  );
}

export function UserSeatCapacity() {
  const query = useSeatCapacity();
  // 출시 유료 프로모션 계약은 좌석 약정과 별개로 서버가 정원을 정한다. 계약이 있으면 그 정원을 보인다.
  const promotion = useLaunchPaidPromotion(null);
  if (query.isError) {
    if (isApiStatus(query.error, 404)) return null;
    return (
      <p role="status" className="text-caption text-ink-2">
        사용자 정원을 확인하지 못했습니다.{" "}
        <button
          type="button"
          onClick={() => void query.refetch()}
          className="font-semibold text-primary clickable-link"
        >
          다시 확인
        </button>
      </p>
    );
  }
  const data = query.data;
  if (!data) return null;
  if (data.contractStatus === "LEGACY") {
    const found = promotion.data?.contract;
    const contract = found && !found.withdrawnAt && found.memberLimit > 0 ? found : null;
    return (
      <Card title="서비스 이용 인원" tone="flat">
        <p className="text-body">현재 이용 중인 사용자 {data.occupiedSeats}명</p>
        {contract ? (
          <p className="mt-2 text-caption text-ink-2">
            출시 프로모션 {contract.planName} · 전체 사용자 최대 {contract.memberLimit}명
          </p>
        ) : (
          <p className="mt-2 text-caption text-ink-2">
            정액제 사용자 정원 계약은 아직 적용되지 않았습니다.
          </p>
        )}
      </Card>
    );
  }
  return (
    <Card title="서비스 사용자 정원" tone="flat">
      <DetailList
        layout="stacked"
        items={[
          {
            label: "적용 요금제",
            value: data.planCode ? (PLAN_LABEL[data.planCode] ?? "별도 계약") : null,
          },
          { label: "이용 중", value: `${data.occupiedSeats}명` },
          { label: "최대 정원", value: data.memberLimit === null ? null : `${data.memberLimit}명` },
          // 계약이 끝나면 자리가 남아 있어도 사용자를 더 활성화할 수 없어 숫자를 보이지 않는다.
          ...(data.contractStatus === "EXPIRED"
            ? []
            : [
                {
                  label: "남은 정원",
                  value: data.remainingSeats === null ? null : `${data.remainingSeats}명`,
                },
              ]),
        ]}
      />
      <p className="mt-4 text-caption text-ink-2">
        대표와 직원을 포함해 사무소에서 이용하는 전체 사용자 수를 셉니다.
      </p>
      {seatsRequireAdjustment(data) ? (
        <p className="mt-3 text-caption text-ink-2">
          {data.contractStatus === "EXPIRED"
            ? `사용자 정원 계약${data.expiresAt ? `이 ${formatSeoulDate(data.expiresAt)}에` : "이"} 끝나 신규 사용자를 활성화할 수 없습니다.`
            : "남은 정원이 없어 새 사용자를 승인하거나 정지된 사용자를 다시 활성화할 수 없습니다."}{" "}
          <TextLink href="/support/new">정원 변경 문의</TextLink>
        </p>
      ) : null}
    </Card>
  );
}

export function SeatPlanPreview() {
  const preview = process.env.NEXT_PUBLIC_SEAT_PLAN_PREVIEW === "true";
  const query = useSeatPlanPreview(preview);
  if (!preview || !query.data?.length) return null;
  return (
    <Card title="사용자 정원 요금제 사전 확인" tone="flat">
      <p className="mb-3 text-caption text-ink-2">
        확정된 시행 조건과 함께 별도로 안내합니다. 현재 적용 가격과 청구에는 영향이 없습니다.
      </p>
      <ul className="divide-y divide-line">
        {query.data.map((offer) => (
          <li key={offer.code} className="grid gap-1 py-3 sm:grid-cols-2">
            <span className="font-semibold">{offer.displayName}</span>
            <span className="text-ink-2">
              {offer.memberLimit !== null && offer.monthlyAmountWon !== null
                ? `전체 사용자 최대 ${offer.memberLimit}명 · 월 ${formatKrw(offer.monthlyAmountWon)}`
                : "본사와 별도 협의"}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}
