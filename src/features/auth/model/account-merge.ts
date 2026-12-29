import { ApiError } from "@/shared/api/client";

export const ACCOUNT_MERGE_COPY = {
  title: "쓰지 않은 계정을 닫고 합치기",
  message:
    "이 로그인 방식으로 만든 다른 계정이 있습니다. 사무소 참여나 신청에 쓴 적이 없는 계정입니다. 그 계정을 닫고 지금 계정에 이 로그인 방식을 연결할까요? 닫은 계정은 되돌릴 수 없습니다.",
  confirm: "계정을 닫고 합치기",
  cancel: "합치지 않기",
};

/** 서버가 합칠 수 있다고 알려 준 경우만 참이다. 합칠 수 없는 계정이면 같은 409라도 이 표시가 없다. */
export function canMergeUnusedAccount(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status === 409 &&
    (error.fieldErrors ?? []).some(
      (item) => item.field === "mergeUnusedAccount" && item.code === "REQUIRED",
    )
  );
}

const CONSENT_KEY = "sairo-kakao-merge-consent";
const CONSENT_TTL_MS = 10 * 60 * 1000;

/** 카카오 인증 코드는 한 번만 쓸 수 있어 동의한 뒤 인증을 다시 시작한다. 그동안 누가 동의했는지 이 탭에만 잠시 둔다. */
export function rememberKakaoMergeConsent(userId: number): void {
  try {
    window.sessionStorage.setItem(CONSENT_KEY, JSON.stringify({ userId, at: Date.now() }));
  } catch {
    // 저장하지 못하면 카카오 인증 뒤에 다시 묻는다.
  }
}

/** 한 번 읽으면 지운다. 10분이 지났거나 읽을 수 없으면 동의하지 않은 것으로 본다. */
export function takeKakaoMergeConsent(): number | null {
  try {
    const raw = window.sessionStorage.getItem(CONSENT_KEY);
    window.sessionStorage.removeItem(CONSENT_KEY);
    if (raw === null) return null;
    const saved = JSON.parse(raw) as { userId?: unknown; at?: unknown };
    if (typeof saved.userId !== "number" || typeof saved.at !== "number") return null;
    return Date.now() - saved.at <= CONSENT_TTL_MS ? saved.userId : null;
  } catch {
    return null;
  }
}
