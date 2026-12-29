import type { PublicLaunchPaidPromotion } from "@/lib/api/contracts/billing.schema";
import { Badge } from "@/shared/components/ui/badge";
import type { BadgeTone } from "@/shared/components/ui/badge";
import { formatKrw } from "@/shared/lib/format";
import { resolveAmountSplit, splitText } from "../model/amount-breakdown";

const longDate = new Intl.DateTimeFormat("ko-KR", { dateStyle: "long", timeZone: "Asia/Seoul" });

/** 서버 시각을 서울 날짜로 보인다. 읽을 수 없는 값은 빈 문자열로 둔다. */
export function promotionDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? longDate.format(new Date(ms)) : "";
}

/** 신청 마감은 "미만" 시각이라 마지막으로 신청할 수 있는 날은 그 직전 날짜다. */
export function promotionLastDay(exclusiveEnd: string | null | undefined): string {
  if (!exclusiveEnd) return "";
  const ms = Date.parse(exclusiveEnd);
  return Number.isFinite(ms) ? longDate.format(new Date(ms - 1)) : "";
}

const longDateTime = new Intl.DateTimeFormat("ko-KR", {
  dateStyle: "long",
  timeStyle: "short",
  timeZone: "Asia/Seoul",
});
const DAY_MS = 86_400_000;
const SEOUL_OFFSET_MS = 9 * 3_600_000;

/**
 * "미만"으로 끝나는 시각을 보인다. 서울 자정에 끝나면 이용할 수 있는 마지막 날짜로 충분하지만,
 * 첫 결제 승인 시각을 기준으로 정한 기간은 낮에 끝나므로 날짜만 쓰면 하루 어긋난다. 그때는 시각까지 쓴다.
 */
export function promotionEnd(exclusiveEnd: string | null | undefined): string {
  const ms = Date.parse(exclusiveEnd ?? "");
  if (!Number.isFinite(ms)) return "";
  return (ms + SEOUL_OFFSET_MS) % DAY_MS === 0
    ? promotionLastDay(exclusiveEnd)
    : longDateTime.format(new Date(ms));
}

/** 이어지는 두 기간의 끝과 시작이 같은 날짜로 겹쳐 보이지 않게 한다. */
export function promotionPeriod(
  start: string | null | undefined,
  exclusiveEnd: string | null | undefined,
): string {
  const startMs = Date.parse(start ?? "");
  const endMs = Date.parse(exclusiveEnd ?? "");
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return "";
  return (endMs + SEOUL_OFFSET_MS) % DAY_MS === 0
    ? `${promotionDate(start)} ~ ${promotionLastDay(exclusiveEnd)}`
    : `${longDateTime.format(new Date(startMs))}부터 ${longDateTime.format(new Date(endMs))} 전까지`;
}

/** 정원이 찼으면 요약이 혜택 문장과 결제 안내를 숨긴다. */
export function isPaidPromotionFull(promotion: PublicLaunchPaidPromotion): boolean {
  return promotion.status === "FULL" || promotion.remainingCapacity === 0;
}

function statusBadge(
  promotion: PublicLaunchPaidPromotion,
  limitedIntroduction: boolean,
  admissionClosed: boolean,
): { tone: BadgeTone; label: string } {
  if (promotion.status === "FULL") return { tone: "gray", label: "정원 마감" };
  if (promotion.status === "SCHEDULED") return { tone: "amber", label: "신청 예정" };
  // 정책은 진행 중이어도 서버가 접수를 열지 않았으면 신청할 수 있는 것처럼 보이지 않는다.
  // 신규 사무소 접수가 닫힌 화면에서는 정책이 열려 있어도 이 화면에서 신청할 수 있는 것처럼 보이지 않는다.
  if (promotion.applicationOpen && !admissionClosed) return { tone: "blue", label: "신청 가능" };
  return limitedIntroduction
    ? { tone: "amber", label: "초기 도입 사무소 대상" }
    : { tone: "amber", label: "접수 준비 중" };
}

function headline(promotion: PublicLaunchPaidPromotion): string {
  const discount = `첫 결제 ${promotion.firstPaymentDiscountPercent}% 할인`;
  return promotion.freeMonthsAfterFirstPayment > 0
    ? `${discount}, 이어서 ${promotion.freeMonthsAfterFirstPayment}개월 무료`
    : discount;
}

function nextStep(
  promotion: PublicLaunchPaidPromotion,
  limitedIntroduction: boolean,
  admissionClosed: boolean,
): string {
  if (promotion.status === "SCHEDULED") {
    return "신청 기간이 시작되면 사무소 인증을 마친 대표가 구독·결제 화면에서 신청할 수 있습니다.";
  }
  const open = promotion.applicationOpen && !admissionClosed;
  if (!open && limitedIntroduction) {
    return "지금은 초기 도입 사무소를 대상으로 승인 후 이용할 수 있습니다. 승인된 사무소의 대표가 구독·결제 화면에서 신청하며, 일반 신청은 열리면 이 화면에서 안내합니다.";
  }
  if (!open && promotion.applicationOpen) {
    return "지금은 신청 접수를 안내하지 않습니다. 접수가 열리면 이 화면에서 안내합니다.";
  }
  if (!open) {
    return "신청 접수를 준비하고 있습니다. 접수가 열리면 구독·결제 화면에서 신청할 수 있습니다.";
  }
  return "사무소 인증을 마친 대표가 구독·결제 화면에서 요금제를 고르고 신청합니다.";
}

/**
 * 공개 화면의 출시 유료 프로모션 요약. 금액·할인율·개월·기간은 모두 서버 응답에서 꺼내 보이고 화면이 숫자를 만들지 않는다.
 * 정원이 찼으면 혜택을 약속하는 금액과 문장을 숨긴다.
 */
export function PaidPromotionSummary({
  promotion,
  limitedIntroduction = false,
  admissionClosed = false,
}: {
  promotion: PublicLaunchPaidPromotion;
  limitedIntroduction?: boolean;
  /** 신규 사무소 접수가 닫힌 화면. 정책이 열려 있어도 '신청 가능'을 보이지 않는다. */
  admissionClosed?: boolean;
}) {
  const badge = statusBadge(promotion, limitedIntroduction, admissionClosed);
  const title = promotion.title?.trim() || "사이로 출시 프로모션";
  const description = promotion.description?.trim() || null;
  const full = isPaidPromotionFull(promotion);
  const lastDay = promotionLastDay(promotion.applicationEndsAt);
  const startDay = promotionDate(promotion.applicationStartsAt);
  const deadline = promotionEnd(promotion.firstPaymentDeadlineAt);

  return (
    <div className="flex flex-col gap-3 break-keep">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-body font-bold text-ink">{title}</p>
        <Badge tone={badge.tone}>{badge.label}</Badge>
      </div>
      {full ? (
        <p className="text-caption font-semibold text-ink">출시 프로모션 정원이 모두 찼습니다.</p>
      ) : (
        <>
          <p className="text-body font-semibold text-primary">{headline(promotion)}</p>
          {description ? (
            <p className="whitespace-pre-line text-caption text-ink-2">{description}</p>
          ) : null}
          {promotion.plans.length > 0 ? (
            <ul aria-label="출시 프로모션 요금제별 금액" className="grid gap-2 sm:grid-cols-3">
              {promotion.plans.map((plan) => {
                // 첫 결제 금액과 정상 월 금액을 각자의 서버 분해로 나눈다. 서버 분해가 없거나 어긋나면 승인된 금액 대비 값을, 표에 없으면 합계만 보인다.
                const firstSplit = resolveAmountSplit(
                  plan.firstPaymentAmountWon,
                  plan.firstPaymentBreakdown,
                );
                const monthlySplit = resolveAmountSplit(
                  plan.monthlyAmountWon,
                  plan.amountBreakdown,
                );
                return (
                  <li key={plan.planCode} className="rounded-xl bg-white px-4 py-3">
                    <p className="text-caption font-semibold text-ink">{plan.displayName}</p>
                    <p className="mt-1 text-body font-bold text-ink">
                      첫 달 {formatKrw(plan.firstPaymentAmountWon)}
                    </p>
                    {firstSplit ? (
                      <p className="text-caption text-ink-2">{splitText(firstSplit)}</p>
                    ) : null}
                    <p className="text-caption text-ink-2">
                      정상 월 {formatKrw(plan.monthlyAmountWon)}에서{" "}
                      {formatKrw(plan.discountAmountWon)} 할인
                    </p>
                    {plan.freeMonths > 0 ? (
                      <p className="text-caption text-ink-2">
                        이후 {plan.freeMonths}개월 {formatKrw(0)}
                      </p>
                    ) : null}
                    <p className="text-caption text-ink-2">
                      그다음 달부터 월 {formatKrw(plan.monthlyAmountWon)}
                      {monthlySplit ? ` (${splitText(monthlySplit)})` : ""}
                    </p>
                  </li>
                );
              })}
            </ul>
          ) : null}
          <p className="text-caption text-ink-2">
            금액은 부가세 포함입니다. 별도 가입비는 없습니다.
          </p>
        </>
      )}
      <dl className="grid gap-1 text-caption text-ink-2 sm:grid-cols-[auto_1fr] sm:gap-x-3">
        {startDay && lastDay ? (
          <>
            <dt className="font-semibold text-ink">신청 기간</dt>
            <dd>
              {startDay}부터 {lastDay}까지
            </dd>
          </>
        ) : null}
        {deadline && !full ? (
          <>
            <dt className="font-semibold text-ink">첫 결제 기한</dt>
            <dd>{deadline}</dd>
          </>
        ) : null}
        {typeof promotion.remainingCapacity === "number" && !full ? (
          <>
            <dt className="font-semibold text-ink">남은 정원</dt>
            <dd>{promotion.remainingCapacity}곳</dd>
          </>
        ) : null}
      </dl>
      {full ? null : (
        <>
          <p className="text-caption text-ink-2">
            {nextStep(promotion, limitedIntroduction, admissionClosed)}
          </p>
          <ul className="flex list-disc flex-col gap-1 pl-5 text-caption text-ink-2">
            <li>
              첫 결제는 대표가 구독 화면에서 금액을 확인하고 직접 승인해야 진행됩니다. 신청이나
              동의만으로는 결제되지 않습니다.
            </li>
            <li>
              무료 기간에는 청구되지 않습니다. 무료 기간 뒤 정상 요금 자동결제가 시작되기 전에 별도
              전환 동의가 필요합니다.
            </li>
            <li>첫 결제 전에는 신청을 철회할 수 있고, 해지와 환불은 환불정책을 따릅니다.</li>
            <li>직원은 대표의 초대로 함께 이용하며 결제는 대표가 합니다.</li>
            <li>
              다른 혜택을 이용 중인 사무소는 대상이 아닐 수 있고, 이용 중인 혜택이 자동으로 유료로
              바뀌지 않습니다.
            </li>
          </ul>
        </>
      )}
    </div>
  );
}
