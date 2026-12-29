"use client";

import {
  isOfficeAdmissionOpen,
  useLaunchAvailability,
} from "@/shared/components/feedback/launch-availability";
import type {
  PublicLaunchOffer,
  PublicLaunchPaidPromotion,
} from "@/lib/api/contracts/billing.schema";
import { usePublicPromotionPolicy } from "../hooks/billing-queries";
import { PaidPromotionSummary } from "./paid-promotion-summary";

const dateFormatter = new Intl.DateTimeFormat("ko-KR", {
  dateStyle: "long",
  timeZone: "Asia/Seoul",
});

export function LaunchPromotionPreview({
  officeAdmission,
  entryClosed = false,
  policy,
  paidPromotion,
  limitedIntroduction = false,
}: {
  officeAdmission?: boolean;
  /** 가입·사무소 접수가 닫혀 있거나 확인하지 못한 화면에서 쓴다. 이 화면에서는 신청할 수 있다는 표시를 하지 않는다. */
  entryClosed?: boolean;
  policy?: NonNullable<PublicLaunchOffer["plannedGeneralPromotion"]>;
  /** 공개 요금 응답에 실린 출시 유료 프로모션. 없으면 공개 정책 요약에 실린 값을 쓴다. */
  paidPromotion?: PublicLaunchPaidPromotion | null;
  /** 전체 개방 전 승인된 사무소만 이용하는 초기 도입 상태. 일반 신청이 닫혀 있을 때 안내 문구를 바꾼다. */
  limitedIntroduction?: boolean;
}) {
  // The enclosing availability gate owns retries when this notice is mounted in its error state.
  const availability = useLaunchAvailability({
    enabled: officeAdmission === undefined,
    retryOnMount: false,
  });
  const admissionOpen = officeAdmission ?? isOfficeAdmissionOpen(availability);
  // 진행 중이거나 예정인 정책만 문구와 정원을 보여 준다. 일시 중지·종료 상태의 숫자는 오해를 부른다.
  const summary = usePublicPromotionPolicy().data;
  const shown =
    summary && (summary.status === "ACTIVE" || summary.status === "SCHEDULED") ? summary : null;
  const title = shown?.title?.trim() || null;
  const description = shown?.description?.trim() || null;
  const remaining = typeof shown?.remainingCapacity === "number" ? shown.remainingCapacity : null;
  // 정원이 모두 찼으면 서버는 새 가입에 혜택을 주지 않으므로 혜택을 약속하는 문구를 보이지 않는다.
  const full = remaining === 0;
  // 출시 유료 프로모션은 서버가 노출할 때(예정·진행·정원 마감)만 키가 온다. 키가 없으면 아래 기존 안내로 돌아간다.
  const paid = paidPromotion ?? summary?.launchPaidPromotion ?? null;

  if (paid) {
    return (
      <section
        aria-label="출시 프로모션 안내"
        className="rounded-card-flat bg-status-progress-bg px-5 py-4"
      >
        <PaidPromotionSummary
          promotion={paid}
          limitedIntroduction={limitedIntroduction}
          admissionClosed={entryClosed}
        />
      </section>
    );
  }

  return (
    <section
      aria-label="출시 프로모션 안내"
      className="rounded-card-flat bg-status-progress-bg px-5 py-4"
    >
      <p className="text-body font-bold text-ink">
        {title ??
          (policy ? `사이로 정식 출시 기념 혜택${admissionOpen ? "" : " 예정"}` : "출시 혜택 안내")}
      </p>
      {description && !full ? (
        <p className="mt-1 whitespace-pre-line break-keep text-caption text-ink-2">{description}</p>
      ) : null}
      {remaining !== null ? (
        <p className="mt-2 break-keep text-caption font-semibold text-ink">
          {full ? "혜택 정원이 모두 찼습니다." : `현재 남은 혜택 정원은 ${remaining}곳입니다.`}
        </p>
      ) : null}
      {policy && !full ? (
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
          지금 신청할 수 있는 혜택이 있으면 여기에 표시합니다.
        </p>
      )}
    </section>
  );
}
