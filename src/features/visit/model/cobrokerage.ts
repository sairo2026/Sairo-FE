import type { BadgeTone } from "@/shared/components/ui/badge";
import { isWriteOutcomeUnknown, withWriteReference } from "@/shared/lib/write-outcome";
import { describeVisitError, isApiCode, isApiStatus } from "./messages";

export const OFFER_STATE: Record<string, { label: string; tone: BadgeTone }> = {
  PENDING: { label: "답을 기다림", tone: "amber" },
  ACCEPTED: { label: "공동중개 중", tone: "green" },
  DECLINED: { label: "거절됨", tone: "gray" },
  CANCELLED: { label: "제안 취소", tone: "gray" },
  EXPIRED: { label: "답할 기간 지남", tone: "gray" },
  ENDED: { label: "끝남", tone: "gray" },
};

export const SHARE_ITEM_OPTIONS = [
  { value: "PRICE", label: "거래 금액" },
  { value: "ADDRESS_DETAIL", label: "상세주소" },
];

export const OFFER_EVENT_LABEL: Record<string, string> = {
  OFFERED: "제안함",
  ACCEPTED: "수락함",
  DECLINED: "거절함",
  CANCELLED: "제안을 취소함",
  WITHDRAWN: "공동중개를 끝냄",
  EXPIRED: "답할 기간이 지남",
};
export const OFFER_SIDE_LABEL: Record<string, string> = {
  OWNER: "우리 사무소",
  GRANTEE: "상대 사무소",
  SYSTEM: "자동 처리",
};

/** 계약이나 보수 약정으로 읽히지 않게 제안하는 곳과 답하는 곳에 함께 보인다. */
export const OFFER_LIMIT_COPY =
  "제안을 수락해도 방문 신청 권한과 고른 매물 정보만 공유됩니다. 공동중개 계약이나 중개보수 약정은 따로 정해 주세요.";

export function shareItemsText(shareItems: string[]): string {
  const labels = SHARE_ITEM_OPTIONS.filter((item) => shareItems.includes(item.value)).map(
    (item) => item.label,
  );
  return labels.length === 0 ? "추가로 공유하는 정보 없음" : `공유 ${labels.join(", ")}`;
}

/** 답하기·취소·끝내기는 다시 보내도 결과가 같다. 결과를 모르면 최신 목록을 보고 다시 누르게 한다. */
export function describeOfferError(error: unknown, fallback: string): string {
  if (isWriteOutcomeUnknown(error)) {
    return withWriteReference(
      "처리되었는지 확인하지 못했습니다. 목록의 최신 상태를 확인하고, 바뀌지 않았다면 다시 눌러 주세요.",
      error,
    );
  }
  if (isApiCode(error, "INVALID_TRANSITION")) {
    return "지금은 처리할 수 없습니다. 이미 답했거나 기간이 지났는지, 매물과 출입승인을 아직 쓸 수 있는지 확인해 주세요.";
  }
  if (isApiCode(error, "APPLY_GRANT_DUPLICATE_ACTIVE")) {
    return "이 사무소에는 이미 답을 기다리는 제안이나 유효한 신청 허용이 있습니다.";
  }
  if (isApiCode(error, "FEATURE_NOT_OPEN")) {
    return "지금은 공동중개를 제안할 수 없습니다. 화면을 새로 고쳐 주세요.";
  }
  if (isApiStatus(error, 404)) return "이 제안을 더 볼 수 없습니다. 목록을 새로 고쳐 주세요.";
  return describeVisitError(error, fallback);
}
