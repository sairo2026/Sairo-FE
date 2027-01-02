import { ApiError } from "@/shared/api/client";
import type { GeneralFirstPaid } from "../api/flat-rate-contract.api";

export interface FirstPaidGuide {
  title: string;
  body: string;
  /** 지금 이어서 할 일. 대표가 스스로 할 수 있는 일이 없으면 없다. */
  link?: { href: string; label: string };
  /** 서버 상태가 바뀌면 이어갈 수 있는 경우에만 다시 확인 단추를 보인다. */
  canRecheck?: boolean;
}

const NOT_CHARGED = "이 단계에서 새로 결제되는 금액은 없습니다.";
const SUPPORT = { href: "/support", label: "고객지원에 문의하기" };

/**
 * 정상 요금 첫 결제에서 서버가 알려 준 단계별 안내. 개방·마감 여부는 화면 시계나 공개 설정으로 짐작하지 않고 이 값만 따른다.
 * null은 다른 카드가 이미 안내하는 상태라 여기서 거듭 말하지 않는다는 뜻이다.
 */
const GUIDES: Record<string, FirstPaidGuide | null> = {
  QUOTE_REQUIRED: {
    title: "요금제를 골라 주세요",
    body: "정상 요금으로 이용을 시작할 수 있습니다. 요금제를 골라 견적을 확인하고 수락하면 다음 단계로 이어집니다. 견적을 수락해도 결제되지 않습니다.",
    link: { href: "/billing/plans", label: "요금제 고르기" },
  },
  CONTRACT_REQUIRED: {
    title: "계약 내용을 확인해 주세요",
    body: "수락한 견적으로 계약 내용을 확인할 차례입니다. 확정해도 결제되지 않습니다.",
    link: { href: "/billing/plans", label: "계약 내용 확인하기" },
  },
  CARD_REQUIRED: {
    title: "결제할 카드를 등록해 주세요",
    body: "계약 내용을 확정했습니다. 결제에 쓸 카드를 등록하면 결제 동의로 이어집니다. 카드를 등록해도 결제되지 않습니다.",
    link: { href: "/billing/card", label: "카드 등록하기" },
  },
  CONSENT_REQUIRED: {
    title: "결제 동의가 필요합니다",
    body: "구독·결제 화면의 유료로 이어가기에서 금액과 문구를 확인하고 동의해 주세요. 동의해도 결제되지 않습니다.",
    link: { href: "/billing", label: "결제 동의하러 가기" },
    canRecheck: true,
  },
  PAY: {
    title: "첫 결제를 할 수 있습니다",
    body: "구독·결제 화면의 지금 결제를 직접 눌러 승인하면 이용이 시작됩니다. 누르기 전에는 결제되지 않습니다.",
    link: { href: "/billing", label: "결제하러 가기" },
    canRecheck: true,
  },
  PAYMENT_VERIFYING: null,
  PROMOTION_CONTRACT_ACTIVE: null,
  OTHER_BENEFIT: null,
  ALREADY_PAID: null,
  PROMOTION_AVAILABLE: {
    title: "출시 프로모션을 먼저 확인해 주세요",
    body: "할인된 첫 결제 금액으로 시작할 수 있는 출시 프로모션을 신청할 수 있습니다. 정상 요금 계약을 확정하면 이 할인을 받을 수 없습니다.",
    link: { href: "/billing", label: "출시 프로모션 확인하기" },
    canRecheck: true,
  },
  OFFICE_NOT_OPENED: {
    title: "아직 결제를 시작할 수 없습니다",
    body: `이 사무소는 아직 확인 중이라 결제를 시작하기 전입니다. ${NOT_CHARGED} 확인이 끝나면 이 화면에서 적용되는 혜택과 금액을 보고 이어서 진행할 수 있습니다.`,
    link: { href: "/support", label: "결제 시작 시점 문의하기" },
    canRecheck: true,
  },
  BASIS_NOT_PUBLISHED: {
    title: "요금표를 준비하고 있습니다",
    body: `지금 적용할 요금표와 약관이 아직 게시되지 않아 계약과 결제를 시작할 수 없습니다. ${NOT_CHARGED} 게시되면 이 화면에서 이어서 진행할 수 있습니다.`,
    link: SUPPORT,
    canRecheck: true,
  },
  REGISTRATION_NOT_VERIFIED: {
    title: "사무소 등록 확인이 필요합니다",
    body: `중개사무소 등록 정보 확인이 끝나지 않아 결제를 시작할 수 없습니다. ${NOT_CHARGED} 고객지원으로 문의해 주시면 확인해 드리겠습니다.`,
    link: SUPPORT,
    canRecheck: true,
  },
  ELIGIBILITY_UNDER_REVIEW: {
    title: "이용 자격을 확인하고 있습니다",
    body: `사무소의 혜택과 이용 자격을 확인하는 중이라 결제를 시작할 수 없습니다. ${NOT_CHARGED} 확인이 끝나면 이 화면에서 이어서 진행할 수 있습니다.`,
    link: SUPPORT,
    canRecheck: true,
  },
  PREVIOUS_PURCHASE_RECORD: {
    title: "이전 구매 기록 확인이 필요합니다",
    body: "이전에 구매에 동의했거나 청구된 기록이 있어 이 화면에서 새로 시작할 수 없습니다. 고객지원에서 기록을 확인한 뒤 안내해 드리겠습니다.",
    link: SUPPORT,
  },
  SUBSCRIPTION_NOT_ELIGIBLE: {
    title: "지금 구독 상태로는 시작할 수 없습니다",
    body: "현재 구독 상태에서는 정상 요금 첫 결제를 새로 시작할 수 없습니다. 고객지원으로 문의해 주세요.",
    link: SUPPORT,
  },
};

const UNKNOWN: FirstPaidGuide = {
  title: "결제 진행 상태를 확인해 주세요",
  body: "지금은 이 화면에서 결제를 이어갈 수 없습니다. 고객지원으로 문의해 주세요.",
  link: SUPPORT,
  canRecheck: true,
};

function guideOf(key: string): FirstPaidGuide | null {
  return Object.hasOwn(GUIDES, key) ? (GUIDES[key] ?? null) : UNKNOWN;
}

/** 서버가 이 값을 주지 않는 동안(이전 서버)에는 null이며, 화면은 기존 안내를 그대로 쓴다. */
export function describeGeneralFirstPaid(
  value: GeneralFirstPaid | null | undefined,
): FirstPaidGuide | null {
  if (!value) return null;
  return guideOf(value.reason ?? (value.firstPaymentReady ? "PAY" : "UNKNOWN"));
}

/** 동의와 첫 결제는 구독 화면의 유료로 이어가기 카드에서만 할 수 있다. 그 카드가 없으면 이 단계의 안내도 보이지 않아야 한다. */
export function needsPaidConversion(value: GeneralFirstPaid | null | undefined): boolean {
  return value?.reason === "CONSENT_REQUIRED" || value?.firstPaymentReady === true;
}

/** 견적·계약·동의 거절 본문의 이유를 같은 안내로 바꾼다. 이유가 없는 거절(만료 견적 등)은 null이다. */
export function firstPaidRefusalCopy(error: unknown): string | null {
  if (!(error instanceof ApiError)) return null;
  if (error.code !== "FEATURE_NOT_OPEN" && error.code !== "INVALID_TRANSITION") return null;
  const { reason } = error.details;
  return reason ? (guideOf(reason)?.body ?? null) : null;
}
