"use client";

import {
  isOfficeAdmissionOpen,
  useLaunchAvailability,
} from "@/shared/components/feedback/launch-availability";
import type { PublicLaunchOffer } from "@/lib/api/contracts/billing.schema";

const dateFormatter = new Intl.DateTimeFormat("ko-KR", {
  dateStyle: "long",
  timeZone: "Asia/Seoul",
});

export function LaunchPromotionPreview({
  policy,
}: {
  policy?: NonNullable<PublicLaunchOffer["plannedGeneralPromotion"]>;
}) {
  const availability = useLaunchAvailability();
  const admissionOpen = isOfficeAdmissionOpen(availability);

  return (
    <section
      aria-label="출시 프로모션 안내"
      className="rounded-card-flat border border-primary-line bg-primary-soft px-5 py-4 sm:px-6"
    >
      <p className="text-body font-semibold text-ink">
        사이로 정식 출시 기념 혜택{admissionOpen && policy ? "" : " 예정"}
      </p>
      {policy ? (
        <>
          <p className="mt-2 break-keep text-body text-ink-2">
            {`${dateFormatter.format(new Date(policy.joinedFrom))}부터 ${dateFormatter.format(new Date(policy.joinedThrough))}까지 가입한 신규 사무소는 가입일로부터 ${policy.freeCalendarMonths}개월 무료 혜택 대상입니다.`}
          </p>
          <p className="mt-2 break-keep text-caption text-ink-2">
            가입 대상 마감일 이후 일반 신규 가입에는 정상 요금이 적용됩니다.
          </p>
        </>
      ) : (
        <>
          <p className="mt-2 break-keep text-body text-ink-2">
            2026년 12월 7일부터 2027년 3월 31일까지 가입한 신규 사무소에 가입일로부터 3개월 무료
            이용을 제공할 예정입니다.
          </p>
          <p className="mt-2 break-keep text-caption text-ink-2">
            2027년 4월 1일 이후 일반 신규 가입에는 정상 요금이 적용될 예정입니다.
          </p>
        </>
      )}
      <p className="mt-2 break-keep text-caption text-ink-2">
        {admissionOpen
          ? "실제 적용 여부와 무료 종료일은 사무소 구독 화면에서 확인할 수 있습니다."
          : "접수 일정과 실제 적용 여부는 가입 안내에서 확인할 수 있습니다."}
      </p>
    </section>
  );
}
