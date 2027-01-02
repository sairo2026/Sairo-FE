import { COPY } from "./messages";

const cardInfo = "토스 카드 등록창에서 입력한 카드 정보를 확인해 주세요.";
const rejected = "카드사가 카드 등록을 거절했습니다. 카드사에 문의해 주세요.";
const keyError = "카드 등록 서비스의 연결 설정을 확인해야 합니다. 사이로 고객지원에 문의해 주세요.";
const merchantError =
  "카드 등록 서비스의 계약 또는 상점 설정을 확인해야 합니다. 사이로 고객지원에 문의해 주세요.";
const unknown =
  "토스 카드 인증을 완료하지 못했습니다. 원인 확인을 위해 사이로 고객지원에 문의해 주세요.";

const messages = new Map([
  ["USER_CANCEL", COPY.regCanceled],
  ["PAY_PROCESS_CANCELED", COPY.regCanceled],
  ["INVALID_CARD", cardInfo],
  ["INVALID_CARD_NUMBER", cardInfo],
  ["INVALID_CARD_PASSWORD", cardInfo],
  ["INVALID_CARD_EXPIRATION", cardInfo],
  ["NOT_SUPPORTED_CARD_TYPE", "이 카드 유형은 자동결제에 등록할 수 없습니다."],
  ["REJECT_CARD_COMPANY", rejected],
  ["INVALID_REJECT_CARD", rejected],
  ["INVALID_CARD_IDENTITY", "입력한 본인 확인 정보와 카드 명의자 정보를 확인해 주세요."],
  ["EXCEED_MAX_AUTH_COUNT", "카드 인증 횟수를 초과했습니다. 카드사에 문의해 주세요."],
  ["UNAUTHORIZED_KEY", keyError],
  ["INVALID_CLIENT_KEY", keyError],
  ["NOT_SUPPORTED_METHOD", merchantError],
  ["NOT_FOUND_TERMINAL_ID", merchantError],
  ["PAY_PROCESS_ABORTED", unknown],
  [
    "FAILED_BILL_KEY_AUTH_CREATION",
    "카드 등록 인증 정보를 발급하지 못했습니다. 사이로 고객지원에 문의해 주세요.",
  ],
]);

export function isCardRegistrationCanceled(code: unknown) {
  return code === "USER_CANCEL" || code === "PAY_PROCESS_CANCELED";
}

export function allowedTossRegistrationCode(code: unknown): string | undefined {
  return typeof code === "string" && messages.has(code) ? code : undefined;
}

export function tossRegistrationError(code: unknown) {
  if (isCardRegistrationCanceled(code)) return COPY.regCanceled;
  const message = typeof code === "string" ? messages.get(code) : undefined;
  return message
    ? `${message} 이번 등록으로 결제된 금액은 없습니다. 오류 코드 ${code}`
    : `${unknown} 이번 등록으로 결제된 금액은 없습니다.`;
}
