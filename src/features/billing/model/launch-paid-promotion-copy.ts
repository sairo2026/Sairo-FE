import { ApiError } from "@/shared/api/client";
import { describeBillingError } from "./messages";

/**
 * 출시 유료 프로모션을 지금 이어갈 수 없는 이유(서버 unavailableReason)별 안내.
 * 금액·개월·날짜는 담지 않는다. 숫자는 항상 서버 응답에서 꺼내 보인다.
 */
export const PROMOTION_UNAVAILABLE_COPY: Record<string, string> = {
  FEATURE_OFF: "출시 프로모션 신청이 아직 열리지 않았습니다. 열리면 이 화면에서 안내합니다.",
  NOT_SCHEDULED: "지금 진행 중인 출시 프로모션이 없습니다.",
  NOT_OPEN_YET: "출시 프로모션 신청 기간 전입니다. 신청 기간이 시작되면 신청할 수 있습니다.",
  APPLICATION_CLOSED: "출시 프로모션 신청 기간이 끝났습니다.",
  CAPACITY_REACHED: "출시 프로모션 정원이 모두 찼습니다.",
  PAUSED: "출시 프로모션 신청이 잠시 중지되었습니다. 다시 열리면 이 화면에서 안내합니다.",
  ENDED: "출시 프로모션이 종료되었습니다.",
  REGISTRATION_NOT_VERIFIED:
    "사무소 인증이 끝나야 출시 프로모션을 신청할 수 있습니다. 인증 심사 결과를 먼저 확인해 주세요.",
  ALREADY_CLAIMED: "이 사무소는 이미 출시 프로모션을 신청했거나 이용했습니다.",
  SPECIAL_TARGET:
    "별도로 안내받은 혜택 대상 사무소라 이번 출시 프로모션 대상이 아닙니다. 기존에 안내받은 혜택은 그대로 유지됩니다.",
  OTHER_BENEFIT:
    "이미 다른 혜택을 이용 중이라 이번 출시 프로모션 대상이 아닙니다. 이용 중인 혜택은 그대로 유지되고 자동으로 유료 전환되지 않습니다.",
  SUBSCRIPTION_NOT_ELIGIBLE:
    "현재 구독 상태에서는 출시 프로모션을 신청하거나 이어갈 수 없습니다. 이용 중인 구독은 그대로 유지됩니다.",
  FIRST_PAYMENT_CLOSED:
    "첫 결제 기한이 지나 출시 프로모션으로 시작할 수 없습니다. 이용을 시작하려면 구독 현황의 안내를 따라 주세요.",
  CLOSED_BY_REFUND:
    "첫 결제 금액을 전액 환불해 출시 프로모션 구독이 종료되었습니다. 정상 요금은 청구되지 않습니다. 자료는 반환 기간 안에 내려받을 수 있습니다.",
  WITHDRAWN:
    "출시 프로모션 신청을 철회했습니다. 결제된 금액은 없으며, 같은 사무소는 이 프로모션을 다시 신청할 수 없습니다.",
};

/** 신청할 수 있던 화면을 열어 둔 사이 신청 기간이 끝났을 때의 안내. 결제에 관한 말은 청구 기록이 없는 결제 전 사무소에만 한다. */
export function applicationJustClosedCopy(hasNoCharge: boolean): string {
  const closed = "출시 프로모션 신청 기간이 끝나 신청이 확정되지 않았습니다.";
  return hasNoCharge
    ? `${closed} 결제된 금액은 없습니다. 정상 요금으로 이용하려면 금액과 계약 내용을 따로 확인하고 동의해야 하며, 그 전에는 결제되지 않습니다.`
    : closed;
}

export function promotionUnavailableCopy(
  reason: string | null | undefined,
  hasContract = false,
): string {
  if (hasContract && reason === "FEATURE_OFF") {
    return "출시 프로모션 진행이 잠시 멈췄습니다. 신청 내용은 그대로 남아 있고 결제는 진행되지 않습니다. 다시 열리면 이 화면에서 이어서 진행할 수 있습니다.";
  }
  return (
    (reason ? PROMOTION_UNAVAILABLE_COPY[reason] : undefined) ??
    "지금은 출시 프로모션을 이용할 수 없습니다."
  );
}

/** 요금제를 골랐는데 계약 문구를 받을 수 없을 때(서버 offerUnavailableReason)의 안내. */
export function offerUnavailableCopy(reason: string | null | undefined): string {
  if (reason === "PLAN_NOT_ELIGIBLE") return "이 요금제는 이번 출시 프로모션 대상이 아닙니다.";
  if (reason === "OFFICE_SEAT_LIMIT_EXCEEDED") {
    return "현재 사무소 이용 인원이 이 요금제의 정원을 넘습니다. 더 큰 요금제를 고르거나 인원을 정리해 주세요.";
  }
  if (reason === "FEATURE_NOT_OPEN") {
    return "지금은 이 요금제로 신청할 수 없습니다. 잠시 뒤 다시 확인해 주세요.";
  }
  return "지금은 이 요금제로 신청할 수 없습니다. 다른 요금제를 고르거나 잠시 뒤 다시 확인해 주세요.";
}

/** 화면에 보인 조건이 최신과 달라졌을 수 있는 거절이다. 최신 내용을 다시 읽어 처음부터 확인하게 한다. */
export const PROMOTION_STALE_CODES = [
  "CONSENT_TERMS_MISMATCH",
  "INVALID_TRANSITION",
  "RESOURCE_NOT_FOUND",
  "FEATURE_NOT_OPEN",
  "OFFICE_SEAT_LIMIT_EXCEEDED",
  "PAYMENT_METHOD_REQUIRED",
  "PAYMENT_VERIFYING",
];

export function isStalePromotionError(error: unknown): boolean {
  return error instanceof ApiError && PROMOTION_STALE_CODES.includes(error.code);
}

type PromotionAction = "contract" | "consent" | "withdraw" | "payment";

const ACTION_FAILED: Record<Exclude<PromotionAction, "payment">, string> = {
  contract: "신청을 확정하지 못했습니다. 잠시 뒤에 다시 시도해 주세요.",
  consent: "동의를 기록하지 못했습니다. 잠시 뒤에 다시 시도해 주세요.",
  withdraw: "신청을 철회하지 못했습니다. 잠시 뒤에 다시 시도해 주세요.",
};

/** 결제 여부를 알 수 없을 때(연결 끊김·시간 초과·서버 오류·모르는 응답) 쓰는 첫 결제 안내. '결제된 금액은 없습니다'라고 말하지 않는다. */
export const PAYMENT_RESULT_UNKNOWN_COPY =
  "결제 결과를 확인하고 있습니다. 잠시 뒤 상태를 다시 확인해 주세요.";

/** 결과를 모르는 결제 때문에 결제 단추를 잠갔을 때의 안내. 청구서가 실패로 보여도 뒤늦게 승인될 수 있어 잠금을 풀지 않는다. */
export const PAYMENT_LOCKED_COPY =
  "중복 결제를 막기 위해 결과가 확정될 때까지 이 화면에서 다시 결제할 수 없습니다. 결제 내역에 실패로 보이더라도 뒤늦게 승인될 수 있습니다. 상태가 그대로이면 고객지원으로 문의해 주세요.";

/** 결제는 끝났고 구독 반영만 남았을 때 신청을 철회하려는 대표에게 보이는 안내. */
export const WITHDRAW_WHILE_PAID_COPY =
  "방금 결제한 금액이 구독에 아직 반영되지 않았습니다. 철회하기 전에 결제 내역을 확인해 주세요. 오래 걸리면 고객지원으로 문의해 주세요.";

/** 결과를 모르는 결제가 있을 때 신청을 철회하려는 대표에게 보이는 안내. */
export const WITHDRAW_WHILE_UNRESOLVED_COPY =
  "진행 중인 결제의 결과를 확인하고 있습니다. 철회한 뒤에도 그 결제가 승인될 수 있습니다. 철회한 뒤 결제 내역을 확인하고, 결제됐으면 고객지원으로 문의해 주세요.";

/**
 * 첫 결제가 PAYMENT_VERIFYING으로 거절됐을 때의 안내. 정말 확인 중일 때와, 결과를 단정할 수 없는 채 닫힌 앞선 시도가 있을 때에
 * 같은 코드가 온다. 닫힌 시도는 저절로 풀리지 않을 수 있고 운영자가 결제사 결과를 확인해야 하므로, 풀리는 시각이나 알림을 약속하지 않는다.
 */
export const FIRST_PAYMENT_UNSETTLED_COPY =
  "직전 결제가 처리됐는지 아직 확정되지 않아 중복 결제를 막고 있습니다. 결제 상태를 다시 확인해 주시고, 그대로이면 고객지원으로 문의해 주세요.";

/** 서버가 요청을 거절했다고 확정한 응답인지. 408(시간 초과)은 결제 여부를 알 수 없으므로 제외한다. */
export function isPaymentResultUnknown(error: unknown): boolean {
  return !(
    error instanceof ApiError &&
    error.status >= 400 &&
    error.status < 500 &&
    error.status !== 408
  );
}

// 서버가 결제사를 부르기 전에만 보내는 코드. INVALID_TRANSITION처럼 결제가 끝난 뒤에도 나오는 코드는 넣지 않는다.
const REFUSED_BEFORE_CHARGE = new Set([
  "PAYMENT_METHOD_REQUIRED",
  "FEATURE_NOT_OPEN",
  "QUOTE_SUPERSEDED",
  "CONSENT_TERMS_MISMATCH",
  "BILLING_AMOUNT_UNSUPPORTED",
  "UNAUTHENTICATED",
  "FORBIDDEN",
  "RECONSENT_REQUIRED",
]);

/** 서버가 이번 결제 요청을 결제사에 보내지 않았다고 알린 503인지. 코드가 없는 503(프록시·배포 중)은 결과를 모르는 것으로 둔다. */
export function isPaymentNotSent(error: unknown): boolean {
  return (
    error instanceof ApiError && error.status === 503 && error.code === "PAYMENT_SYSTEM_UNAVAILABLE"
  );
}

export const PAYMENT_NOT_SENT_COPY =
  "결제 시스템에 연결하지 못해 결제를 보내지 않았습니다. 이번 요청으로 결제된 금액은 없습니다. 잠시 뒤에 다시 시도해 주세요.";

/** 이번 요청은 보내지 않았지만 앞선 결제가 남았을 수 있을 때. 다시 결제하라고 권하지 않는다. */
export const PAYMENT_NOT_SENT_CHECK_COPY =
  "이번 결제 요청은 보내지 않았습니다. 앞선 결제가 처리됐을 수 있으니 구독 상태와 결제 내역을 먼저 확인해 주세요.";

/** 이번 요청이 결제사에 가지 않은 것이 확실한 거절인지. 앞선 결제의 결과까지 알려 주지는 않는다. */
export function isRefusedBeforeCharge(error: unknown): boolean {
  return (
    !isPaymentResultUnknown(error) &&
    error instanceof ApiError &&
    REFUSED_BEFORE_CHARGE.has(error.code)
  );
}

/** 서버 오류코드별 안내. 모르는 코드는 기존 결제 오류 문구 규칙을 따른다. */
export function promotionErrorCopy(error: unknown, action: PromotionAction): string {
  const code = error instanceof ApiError ? error.code : undefined;
  switch (code) {
    case "FEATURE_NOT_OPEN":
      return action === "payment"
        ? "지금은 출시 프로모션 첫 결제를 진행할 수 없습니다. 이번 요청으로 결제된 금액은 없습니다. 최신 상태를 다시 불러왔습니다."
        : "출시 프로모션 신청이 지금 열려 있지 않습니다. 최신 상태를 다시 불러왔습니다.";
    case "CONSENT_TERMS_MISMATCH":
      return "화면에 보인 조건이 최신 조건과 달라 처리하지 못했습니다. 최신 조건을 다시 불러왔으니 내용을 확인한 뒤 다시 진행해 주세요.";
    case "INVALID_TRANSITION":
      return action === "payment"
        ? "지금은 첫 결제를 진행할 수 없는 상태입니다. 이미 결제됐을 수 있으니 구독 현황과 청구 내역을 확인해 주세요."
        : "현재 상태에서는 이 단계를 진행할 수 없습니다. 최신 상태를 다시 불러왔습니다.";
    case "OFFICE_SEAT_LIMIT_EXCEEDED":
      return "현재 사무소 이용 인원이 선택한 요금제의 정원을 넘어 처리하지 못했습니다. 인원을 정리하거나 다른 요금제를 골라 주세요.";
    case "PAYMENT_METHOD_REQUIRED":
      if (action === "payment") {
        return "결제에 쓸 카드나 그 카드로 한 결제 동의가 확인되지 않았습니다. 이번 요청으로 결제된 금액은 없습니다. 동의한 뒤 카드를 바꿨다면 다시 동의하고, 카드가 없다면 먼저 등록해 주세요.";
      }
      return "사용할 수 있는 카드가 확인되지 않았습니다. 이번 요청으로 결제된 금액은 없습니다. 카드를 등록하거나 교체한 뒤 다시 진행해 주세요.";
    case "VERIFIED_EMAIL_REQUIRED":
      return "결제 안내를 받을 인증된 이메일이 필요합니다. 설정에서 이메일을 인증한 뒤 다시 진행해 주세요.";
    case "EMAIL_DELIVERY_UNAVAILABLE":
      return action === "payment"
        ? "결제 안내 이메일을 보내지 못했습니다. 결제 상태를 먼저 확인해 주세요."
        : "지금은 안내 이메일을 보낼 수 없습니다. 잠시 뒤 다시 확인해 주세요.";
    case "PAYMENT_FAILED":
      return "카드사에서 결제를 승인하지 않았습니다. 결제된 금액은 없습니다. 카드 한도·유효기간을 확인한 뒤 다시 시도하거나 다른 카드로 교체해 주세요.";
    case "PAYMENT_VERIFYING":
      if (action === "payment") return FIRST_PAYMENT_UNSETTLED_COPY;
      return "직전 결제 결과를 결제사에 확인하고 있습니다. 중복 결제를 막기 위해 지금은 처리할 수 없습니다. 확인이 끝나면 상태가 바뀝니다.";
    case "BILLING_AMOUNT_UNSUPPORTED":
      return "결제사가 처리할 수 없는 금액이라 결제를 진행하지 못했습니다. 이번 요청으로 결제된 금액은 없습니다. 고객지원으로 문의해 주세요.";
    case "RESOURCE_NOT_FOUND":
      return "신청 내역을 찾지 못했습니다. 최신 상태를 다시 불러왔습니다.";
    case "FORBIDDEN":
      return "출시 프로모션 신청과 결제는 사무소 대표만 할 수 있습니다.";
    default:
      if (action === "payment") {
        // 거절이 확정된 응답만 기존 오류 문구를 쓰고, 나머지는 결제 여부를 단정하지 않는다.
        return isPaymentResultUnknown(error)
          ? PAYMENT_RESULT_UNKNOWN_COPY
          : describeBillingError(error, PAYMENT_RESULT_UNKNOWN_COPY);
      }
      return describeBillingError(error, ACTION_FAILED[action]);
  }
}
