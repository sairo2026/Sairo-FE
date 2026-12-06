"use client";

import {
  isOfficeAdmissionOpen,
  useLaunchAvailability,
} from "@/shared/components/feedback/launch-availability";
import type { PublicLaunchOffer } from "@/lib/api/contracts/billing.schema";
import { usePublicPromotionPolicy } from "../hooks/billing-queries";

const dateFormatter = new Intl.DateTimeFormat("ko-KR", {
  dateStyle: "long",
  timeZone: "Asia/Seoul",
});

export function LaunchPromotionPreview({
  policy,
}: {
  policy?: NonNullable<PublicLaunchOffer["plannedGeneralPromotion"]>;
}) {
  // The enclosing availability gate owns retries when this notice is mounted in its error state.
  const availability = useLaunchAvailability({ retryOnMount: false });
  const admissionOpen = isOfficeAdmissionOpen(availability);
  // 진행 중이거나 예정인 정책만 문구와 정원을 보여 준다. 일시 중지·종료 상태의 숫자는 오해를 부른다.
  const summary = usePublicPromotionPolicy().data;
  const shown =
    summary && (summary.status === "ACTIVE" || summary.status === "SCHEDULED") ? summary : null;
  const title = shown?.title?.trim() || null;
  const description = shown?.description?.trim() || null;
  const remaining = typeof shown?.remainingCapacity === "number" ? shown.remainingCapacity : null;

  return (
    <section
      aria-label="출시 프로모션 안내"
      className="rounded-card-flat bg-status-progress-bg px-5 py-4"
    >
      <p className="text-body font-bold text-ink">
        {title ??
          (policy ? `사이로 정식 출시 기념 혜택${admissionOpen ? "" : " 예정"}` : "출시 혜택 안내")}
      </p>
      {description ? (
        <p className="mt-1 whitespace-pre-line break-keep text-caption text-ink-2">{description}</p>
      ) : null}
      {remaining !== null ? (
        <p className="mt-2 break-keep text-caption font-semibold text-ink">
          {`현재 남은 혜택 정원은 ${remaining}곳입니다.`}
        </p>
      ) : null}
      {policy ? (
        <>
          <p className="mt-1 break-keep text-caption text-ink-2">
            {`${dateFormatter.format(new Date(policy.joinedFrom))}부터 ${dateFormatter.format(new Date(policy.joinedThrough))}까지 가입한 신규 사무소에 가입일로부터 ${policy.freeCalendarMonths}개월 무료 혜택을 ${admissionOpen ? "제공합니다." : "제공할 예정입니다."}`}
          </p>
          <p className="mt-2 break-keep text-caption text-ink-2">
            가입 대상 마감일 이후 일반 신규 가입에는 정상 요금이{" "}
            {admissionOpen ? "적용됩니다." : "적용될 예정입니다."}
          </p>
          <p className="mt-2 break-keep text-caption text-ink-2">
            실제 적용 여부와 무료 종료일은 사무소 등록 후 구독 화면에서 확인할 수 있습니다.
          </p>
        </>
      ) : shown ? null : (
        <p className="mt-1 break-keep text-caption text-ink-2">
          출시 혜택의 상세 조건은 공개되는 대로 안내합니다.
        </p>
      )}
    </section>
  );
}
