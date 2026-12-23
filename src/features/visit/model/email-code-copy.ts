import { ApiError } from "@/shared/api/client";

/**
 * 비회원 고객 이메일 인증번호 안내 문구. 서버가 준 값만 숫자로 쓴다(유효시간, 대기 초, 남은 횟수).
 * 서버 값이 없으면 숫자를 지어내지 않고 숫자 없는 문장으로 안내한다.
 * 오류 문구는 서버 오류 코드로 가른다. 번호 불일치·5회 초과·이미 사용은 서버가 아직 한 코드(TOKEN_INVALID)로 주므로 한 문구로 안내한다.
 */
export const EMAIL_CODE_COPY = {
  send: "인증번호 받기",
  resend: "인증번호 다시 받기",
  resendWaiting: (seconds: number) => `${String(seconds)}초 뒤 다시 받기`,
  validFor: (expiresInSeconds: number) =>
    `인증번호는 ${formatMinutes(expiresInSeconds)} 동안 사용할 수 있습니다.`,
  remainingSends: (count: number) => `1시간 안에 ${String(count)}번 더 받을 수 있습니다.`,
  invalid:
    "번호가 다르거나 이미 사용·폐기되었을 수 있습니다. 번호를 다시 확인하거나 새 번호를 받아 주세요.",
  expired: "인증번호의 유효시간이 지났습니다. 새 번호를 받아 주세요.",
  rateLimited: (retryAfterSeconds?: number) =>
    retryAfterSeconds && retryAfterSeconds > 0
      ? `요청이 너무 많습니다. ${formatWait(retryAfterSeconds)} 뒤에 다시 시도해 주세요.`
      : "요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.",
  verifyGeneric: "인증번호를 확인하지 못했습니다. 잠시 후 다시 시도하거나 사무소에 문의해 주세요.",
} as const;

/** 유효시간은 실제보다 길게 말하지 않도록 내림한다. 대기 시간(formatWait)은 올림한다. */
function formatMinutes(seconds: number): string {
  if (seconds < 60) return `${String(Math.max(1, Math.floor(seconds)))}초`;
  return `${String(Math.floor(seconds / 60))}분`;
}

function formatWait(seconds: number): string {
  if (seconds < 60) return `${String(Math.ceil(seconds))}초`;
  return `${String(Math.ceil(seconds / 60))}분`;
}

/** 인증번호를 확인하지 못했을 때 보여 줄 문구. */
export function describeEmailCodeVerifyError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === "TOKEN_EXPIRED") return EMAIL_CODE_COPY.expired;
    if (error.code === "TOKEN_INVALID") return EMAIL_CODE_COPY.invalid;
    if (error.code === "RATE_LIMITED" || error.status === 429) {
      return EMAIL_CODE_COPY.rateLimited(error.retryAfterSeconds);
    }
  }
  return EMAIL_CODE_COPY.verifyGeneric;
}
