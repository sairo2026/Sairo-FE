import { ApiError } from "@/shared/api/client";
import { describeApiError } from "@/shared/lib/error-copy";

const pricingVatSummary = "표시된 금액은 부가가치세를 포함한 월 이용료입니다.";
const pricingChargeNotice =
  "실제 청구 금액은 청구일의 이용 인원과 요금표 기준으로 계산되며, 결제 전 화면에서 다시 확인하실 수 있습니다.";

export const NEXT_CHARGE_CHECKING =
  "결제일이 지났거나 결제 결과를 확인하고 있습니다. 구독 상태와 결제 내역을 확인해 주세요.";

/** 결제일과 금액을 보인 뒤에 덧붙인다. PC 시각이 빠를 수 있어 결제일이 지났다고 단정하지 않는다. */
export const NEXT_CHARGE_DUE =
  "결제일이 됐다면 결제를 처리하는 중일 수 있습니다. 해지를 예약했다면 결제 없이 종료를 처리하는 중일 수 있습니다. 결제 내역도 함께 확인해 주세요.";

export const FREE_RENEWAL_DUE = "무료 갱신 시각이 됐다면 갱신을 처리하는 중일 수 있습니다.";

export const AUTO_RETRY_DUE =
  "이 시각이 지났다면 곧 재시도하거나 이미 처리하는 중일 수 있습니다. 카드나 구매 동의가 유효하지 않으면 재시도되지 않을 수 있으니 결제 내역과 함께 확인해 주세요.";

export const COPY = {
  pricingTitle: "사무소 단위 월 구독 요금",
  pricingVatSummary,
  pricingChargeNotice,
  pricingVatNotice: `${pricingVatSummary} ${pricingChargeNotice}`,
  pricingRefundSummary:
    "사이로는 월 선불 자동결제 구독 서비스이며 무료 체험 기간에는 결제가 발생하지 않습니다. 해지를 예약하면 이미 결제한 이용기간이 끝날 때까지 이용할 수 있고 다음 결제부터 청구되지 않으며, 이미 결제한 기간은 환불하지 않습니다. 사무소를 지금 바로 종료하거나 사무소 인증이 중단된 경우에는 남은 이용기간을 일할 계산하여 환불합니다. 사이로의 서비스 장애로 이용하지 못한 경우에는 회사가 장애의 영향을 확인해 정한 금액을 환불하며 이미 결제한 금액을 넘지 않습니다. 결제 오류나 중복 결제는 전액 환불합니다.",
  pricingRefundLink: "환불정책 전문 보기",
  /** 출시 프로모션 요약이 '첫 결제는 대표가 승인해야 진행'을 이미 알릴 때 쓰는 안내. 카드 등록 고지는 남긴다. */
  pricingEntryNoteShort:
    "가입과 사무소 등록에는 카드가 필요하지 않습니다. 카드 등록이나 동의만으로는 결제되지 않습니다.",
  pricingEntryNote:
    "가입과 사무소 등록에는 카드가 필요하지 않습니다. 카드 등록이나 동의만으로는 결제되지 않고, 첫 결제는 대표가 구독 화면에서 금액을 확인하고 직접 승인해야 진행됩니다.",
  pricingLoadError:
    "현재 적용 중인 요금표를 불러오지 못했습니다. 결제는 진행되지 않았습니다. 잠시 후 다시 시도해 주세요.",
  regTop:
    "결제수단을 등록해도 지금 결제되지 않습니다. 결제가 시작되기 전에 금액과 결제일을 안내하고 동의를 받습니다.",
  regTopStarted:
    "결제수단을 등록해도 지금 결제되지 않습니다. 다음 결제일과 다시 동의가 필요한지는 구독·결제 화면에서 확인해 주세요.",
  regTopWithDate: (date: string) =>
    `결제수단을 등록해도 지금 결제되지 않습니다. 첫 결제 예정일은 ${date}이며, 결제 전에 금액과 조건을 다시 안내하고 동의를 받습니다.`,
  regCanceled: "카드 등록이 완료되지 않았습니다. 다시 시도하려면 '카드 등록'을 눌러 주세요.",
  regPreparing: "카드 등록 기능을 준비하고 있습니다. 등록이 가능해지면 알려 드립니다.",
  trialLine: (date: string) =>
    `무료 이용 중 · 무료 종료 예정 ${date} · 무료 기간 중에는 결제되지 않습니다.`,
  consentTop:
    "카드 등록과 별도로 구독 조건 확인이 필요합니다. 요금, 결제 주기, 첫 결제 예정일, 해지·환불 기준을 확인해 주세요.",
  consentLimitNote:
    "이용 인원이 늘어 결제 금액이 동의하신 금액보다 커지면 자동으로 결제하지 않고 다시 동의를 요청합니다.",
  consentChecksMissing: "두 필수 항목에 모두 동의해야 구독 조건 확인을 마칠 수 있습니다.",
  consentNoCharge: "동의만으로는 결제되지 않습니다.",
  cancelConfirm: (date: string) =>
    `해지를 예약하면 ${date}에 구독이 끝나고 그 뒤로는 결제되지 않습니다. 그 전까지는 지금처럼 이용하실 수 있고, 종료 후 30일 동안 자료 조회와 내보내기가 가능합니다. 종료 전까지 언제든 해지 예약을 취소할 수 있습니다. 해지를 처리할 때 이용 기간이 이미 끝났으면 예약되지 않고 바로 종료됩니다.`,
  // PC 시각으로는 이용 기간이 지났지만 서버가 어떻게 처리할지 화면이 정할 수 없을 때.
  cancelEitherConfirm: (date: string) =>
    `이 구독의 이용 기간은 ${date}까지입니다. 이미 끝났으면 해지하는 즉시 구독이 종료되고 아직 결제되지 않은 청구서는 취소 처리되며, 해지 예약 취소로 되돌릴 수 없습니다. 아직 끝나지 않았으면 그때 종료되도록 해지가 예약됩니다. 종료 후 30일 동안 자료 조회와 내보내기가 가능합니다.`,
  cancelImmediateConfirm:
    "해지하면 구독이 지금 바로 종료됩니다. 아직 결제되지 않은 청구서는 취소 처리되고, 종료 후 30일 동안 자료 조회와 내보내기가 가능합니다. 종료된 구독은 해지 예약 취소로 되돌릴 수 없습니다.",
  cancelWhileVerifying:
    "진행 중인 결제의 결과를 확인하고 있습니다. 해지한 뒤에도 그 결제가 승인될 수 있습니다. 해지한 뒤 결제 내역을 확인하고, 결제됐으면 고객지원으로 문의해 주세요.",
  cancelWhilePaid:
    "방금 결제한 금액이 구독에 아직 반영되지 않았습니다. 해지하기 전에 결제 내역을 확인해 주세요. 오래 걸리면 고객지원으로 문의해 주세요.",
  cancelImmediateDone: "구독이 종료됐습니다. 종료 후 30일 동안 자료 조회와 내보내기가 가능합니다.",
  cancelReservedInstead: (date: string) =>
    `구독 상태가 바뀌어 바로 종료되지 않고 해지가 예약됐습니다. 종료 예정 ${date}. 그 사이 결제가 있었는지 결제 내역을 확인해 주세요.`,
  paidNotReflected:
    "결제 완료 기록이 확인됐습니다. 이 화면의 구독에는 아직 반영되지 않았을 수 있으니 다시 결제하지 말고 결제 내역을 확인해 주세요.",
  // 서버가 해지 응답에 주는 시각은 지난 이용 종료일일 수 있어, 구독을 다시 읽기 전에는 종료 방식과 시각을 말하지 않는다.
  cancelChecking: "해지 요청이 처리됐습니다. 구독 현황을 다시 확인하고 있습니다.",
  cancelUnconfirmed:
    "해지 요청은 처리됐지만 언제 종료되는지는 아직 확인하지 못했습니다. 위의 결제 예정 정보는 해지 전 내용일 수 있으니 구독 현황을 다시 확인해 주세요.",
  cancelNotReserved:
    "새로 읽은 구독에는 해지 예약이 없습니다. 다른 곳에서 예약을 취소했거나, 이용 기간이 끝나 종료를 처리하는 중일 수 있습니다. 잠시 뒤 구독 현황을 다시 확인하고, 그래도 해지되지 않았으면 해지를 다시 눌러 주세요.",
  cancelOutcomeUnknown:
    "해지 요청의 결과를 확인하지 못했습니다. 해지가 처리됐을 수 있으니 구독 현황에서 해지 예약이나 종료 여부를 먼저 확인해 주세요.",
  withdrawOutcomeUnknown:
    "해지 예약 취소의 결과를 확인하지 못했습니다. 취소됐을 수 있으니 구독 현황에서 예약이 남아 있는지 먼저 확인해 주세요.",
  cancelTermsChanged:
    "확인하는 사이 이용 기간이나 구독 상태가 바뀌어 해지하지 않았습니다. 해지를 다시 눌러 언제 종료되는지 확인해 주세요.",
  cancelDone: (date: string) =>
    `해지가 예약됐습니다. 종료 예정 ${date}. 다음 결제는 진행되지 않습니다.`,
  // 서버는 해지가 예약된 동안 다음 결제일을 주지 않는다. 날짜를 몰라도 자동결제가 다시 이어질 수 있다는 것은 알린다.
  cancelWithdrawConfirm: (date: string | null, amount: string | null) =>
    date
      ? `해지 예약을 취소하면 구독이 계속되고 ${date}에${amount ? ` 월 이용료 ${amount}(부가가치세 포함)이` : ""} 결제됩니다. 해지 예약을 취소하시겠습니까?`
      : "해지 예약만 취소합니다. 이후 이용 기간은 결제 동의와 구독 조건에 따라 정해지며, 자동결제가 다시 진행될 수 있습니다. 해지 예약을 취소하시겠습니까?",
  // 정상 요금 전환 동의가 없어 곧 끝날 구독도 다음 결제일이 비어 있다. 이용이 계속된다거나 자동결제가 없다고 단정하지 않는다.
  noScheduledCharge:
    "현재 확인된 다음 결제일이 없습니다. 자동결제 여부와 이용이 언제까지인지는 구독 상태와 결제 동의 내역을 확인해 주세요. 확인되지 않으면 고객지원으로 문의해 주세요.",
  cancelWithdrawDone: "해지 예약이 취소됐습니다.",
  cancelWithdrawUnconfirmed:
    "해지 예약이 취소됐습니다. 이 화면의 예약 안내는 취소하기 전 내용입니다. 구독 현황을 다시 불러와 다음 결제일을 확인해 주세요.",
  cancelledNote: (date: string) =>
    `해지가 예약되어 ${date}에 구독이 끝납니다. 다음 결제는 진행되지 않습니다.`,
  refundTop:
    "환불받을 청구서와 사유를 선택해 주세요. 카드 취소 결과가 반영되기까지 영업일 기준 며칠이 더 걸릴 수 있습니다.",
  refundUnavailable:
    "환불 가능한 금액이 없어 환불을 신청할 수 없습니다. 이미 환불됐거나 접수된 환불이 있는지 환불 내역에서 확인해 주세요.",
  refundFree: "무료 이용 기간은 금액으로 환불되지 않습니다.",
  refundReceived:
    "환불 신청이 접수되었습니다. 접수일로부터 3영업일 안에 검토 결과를 알려 드립니다.",
  refundReviewTiming: "접수일로부터 3영업일 안에 검토 결과를 알려 드립니다.",
  refundLegalTiming:
    "환급 대상에 해당하는 경우 적용되는 법정 기한에 맞춰 결제하신 수단으로 환급합니다.",
  refundLegalReceived:
    "법령에 따른 청약철회·환불 요청을 접수했습니다. 환급 대상에 해당하는 경우 적용되는 법정 기한에 맞춰 환급합니다.",
  refundExisting: "이미 접수된 환불 신청이 있어 기존 신청 상태를 보여드립니다.",
  refundVerifying:
    "환불 처리 결과를 결제사에 확인하고 있습니다. 같은 요청을 다시 하지 않으셔도 됩니다.",
  refundCompleted: "환불이 완료됐습니다. 카드 명세서에는 승인 취소로 표시될 수 있습니다.",
  refundRejected: (reason: string) =>
    `환불 요청이 승인되지 않았습니다. 사유: ${reason}. 이 결정에 이의가 있으시면 고객지원으로 문의해 주세요.`,
  ownerOnly: "결제는 사무소 대표만 할 수 있습니다. 대표에게 결제수단 확인을 요청해 주세요.",
  payConfirm: (amount: string | null, card: string | null) =>
    `${card ? `${card}로 ` : ""}${amount ? `${amount}(부가가치세 포함)을 ` : ""}지금 결제합니다. 승인되면 구독이 시작되고 결제 내역에서 확인하실 수 있습니다. 계속하시겠습니까?`,
  payDone: "결제가 완료됐습니다.",
  payVerifying:
    "결제사에 결제 결과를 확인하고 있습니다. 같은 결제를 다시 요청하지 않으셔도 되며 확인이 끝나면 이 화면의 상태가 바뀝니다. 오래 걸리면 고객지원으로 문의해 주세요.",
  payAccepted: "결제 요청을 접수했습니다. 결제 결과는 구독 현황과 결제 내역에서 확인해 주세요.",
  payBlockedVerifying:
    "직전 결제 결과를 결제사에 확인하고 있어 지금은 다시 결제할 수 없습니다. 확인이 끝나면 상태가 바뀝니다. 오래 걸리면 고객지원으로 문의해 주세요.",
  payProcessing: "결제 처리 중입니다. 창을 닫거나 다시 누르지 말아 주세요.",
  stepUpDone: "본인 확인이 다시 필요합니다. 확인 후 이어서 진행해 주세요.",
  stepUpAlt: "이 작업에는 본인 확인이 다시 필요합니다. 확인 후 이어서 진행해 주세요.",
} as const;

/**
 * 결제 요청 응답을 안내 문구로 바꾼다. 결제가 끝났다는 확인(PAID)일 때만 완료로 안내하고
 * 처리 중이거나 결제사 확인 중이면 확인 중으로 안내한다. 결과 값이 없는 응답은 구독 상태로 판단한다.
 */
export function describePaymentResult(
  result: { status?: string; paymentStatus?: string | null } | null | undefined,
  isCheckingNow: boolean,
): string {
  if (result?.paymentStatus === "PAID") return COPY.payDone;
  if (result?.paymentStatus === "PROCESSING" || result?.paymentStatus === "VERIFYING") {
    return COPY.payVerifying;
  }
  if (isCheckingNow) return COPY.payVerifying;
  return result?.status === "ACTIVE" ? COPY.payDone : COPY.payAccepted;
}

export const ERROR_BY_CODE: Record<string, string> = {
  CARD_ISSUER_NOT_SUPPORTED: "이 카드사는 아직 사용할 수 없습니다. 다른 카드를 등록해 주세요.",
  BILLING_KEY_ISSUE_FAILED:
    "카드사에서 결제수단 등록을 승인하지 않았습니다. 이번 등록으로 결제된 금액은 없습니다. 다른 카드로 다시 시도하거나 카드사에 문의해 주세요.",
  PAYMENT_SYSTEM_UNAVAILABLE:
    "지금 결제 시스템이 응답하지 못하고 있습니다. 카드 등록이나 결제가 처리되었는지는 아직 확인되지 않았으니, 다시 요청하기 전에 카드와 결제 상태를 먼저 확인해 주세요.",
  PAYMENT_FAILED:
    "카드사에서 결제를 승인하지 않았습니다. 다시 결제하기 전에 결제 내역을 확인해 주세요. 카드 한도·유효기간을 확인하거나 다른 카드를 등록해 주세요.",
  PAYMENT_METHOD_REQUIRED:
    "결제하려면 결제수단 등록과 결제 조건 동의가 먼저 필요합니다. 동의를 마쳤는데도 같은 안내가 나오면 카드를 다시 등록해 주세요.",
  INVALID_TRANSITION:
    "현재 구독 상태에서는 이 작업을 진행할 수 없습니다. 구독 현황을 확인해 주세요.",
  PAYMENT_VERIFYING:
    "직전 결제 결과를 확인하고 있습니다. 중복 결제를 막기 위해 지금은 다시 결제할 수 없습니다. 오래 걸리면 고객지원으로 문의해 주세요.",
  QUOTE_SUPERSEDED:
    "결제 조건이 바뀌어 결제가 진행되지 않았습니다. 최신 금액과 조건을 확인해 주세요.",
  CANCELLATION_ALREADY_EFFECTIVE:
    "해지 시각이 지나 해지 예약을 취소할 수 없습니다. 구독 현황에서 종료 시각과 이용 상태를 확인해 주세요.",
  CONSENT_TERMS_MISMATCH:
    "인원이 늘어 결제 금액이 동의한 금액보다 커졌습니다. 새 금액으로 다시 동의해 주세요.",
  TERMS_VERSION_CHANGED:
    "결제 조건 안내가 새로 바뀌었습니다. 새 조건을 확인하고 다시 동의해 주세요.",
  PRICE_CHANGE_NOTICE_CLOSED: "응답 기한이 지났거나 이미 처리된 가격 변경 안내입니다.",
  TAX_RECIPIENT_INVALID: "세금계산서 수신 정보 형식을 확인해 주세요.",
  PRICE_SCHEDULE_NOT_PUBLISHED: "현재 적용 중인 요금표가 없습니다. 결제는 진행되지 않았습니다.",
  RETURN_GRANT_INVALID: "반환 권한이 만료되었습니다. 고객지원으로 문의해 주세요.",
  ARCHIVE_GRANT_INVALID: "보관권한이 만료됐거나 종료됐습니다. 고객지원으로 문의해 주세요.",
  STEP_UP_ACCOUNT_MISMATCH:
    "인증한 카카오 계정이 권한자와 다릅니다. 처음 인증한 계정으로 다시 확인해 주세요.",
  INVALID_CREDENTIALS: "이메일 또는 비밀번호가 맞지 않습니다.",
  EXPORT_EXPIRED: "내보내기 파일이 만료됐습니다. 다시 내보내기를 요청해 주세요.",
  RESOURCE_NOT_FOUND: "대상을 찾을 수 없습니다. 목록에서 다시 선택해 주세요.",
  STEP_UP_REQUIRED: "본인 확인이 필요합니다. 확인 후 이어서 진행해 주세요.",
};

const UNKNOWN_SUBSCRIPTION =
  "어느 구독인지 확인하지 못해 요청을 보내지 않았습니다. 구독 상태를 다시 불러왔으니 확인한 뒤 다시 진행해 주세요.";

const OTHER_SUBSCRIPTION =
  "이 화면을 연 뒤 다른 사무소로 로그인했거나 구독이 바뀌어 처리하지 않았습니다. 아래 사무소와 구독 상태를 확인한 뒤 다시 진행해 주세요.";

/** 구독 번호를 몰라 요청을 보내지 않았다. */
export class UnknownSubscriptionError extends Error {}

/** 해지·해지 취소·카드 해제가 대상이 맞지 않아 아무것도 바꾸지 않았을 때의 안내. 다른 오류면 undefined. */
export function describeWrongSubscription(error: unknown): string | undefined {
  if (error instanceof UnknownSubscriptionError) return UNKNOWN_SUBSCRIPTION;
  return error instanceof ApiError && error.status === 409 && error.code === "VERSION_CONFLICT"
    ? OTHER_SUBSCRIPTION
    : undefined;
}

export function describeBillingError(error: unknown, fallback: string): string {
  return describeApiError(error, fallback, ERROR_BY_CODE);
}

/** 서버가 알려 준 카드 등록 제한 사유. 모르는 사유는 이유를 지어내지 않는다. */
export function cardRegistrationClosedCopy(reason: string | null | undefined): string {
  if (reason === "FEATURE_NOT_OPEN") return "지금은 이 사무소의 카드 등록이 열려 있지 않습니다.";
  if (reason === "PAYMENT_SYSTEM_UNAVAILABLE") {
    return "지금은 결제 시스템을 이용할 수 없습니다. 잠시 뒤 구독 현황에서 다시 시도해 주세요.";
  }
  return "지금은 카드를 등록할 수 없습니다. 구독 현황을 확인해 주세요.";
}
