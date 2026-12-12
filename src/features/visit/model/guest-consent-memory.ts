import type { GuestConsentStatus } from "@/lib/api/contracts/visit.schema";

export type PreferenceConsentCopy = { version: string; text: string };

/**
 * 링크 화면에서 마지막으로 본 기본 방문 선호 동의 문구. 선호 저장 화면은 링크 토큰 없이 인증 세션으로만 열려
 * 동의 상태를 직접 조회할 수 없으므로 같은 브라우저 탭의 메모리에만 둔다. 저장소에는 쓰지 않는다.
 * 서버가 동의 기능을 꺼 두었거나 문구를 내려 주지 않으면 비워 두며, 그때는 기존 요청 본문을 그대로 보낸다.
 */
let remembered: PreferenceConsentCopy | null = null;

export function rememberGuestConsentStatus(status: GuestConsentStatus): void {
  const purpose = status.enabled
    ? status.purposes.find((item) => item.purposeCode === "CUSTOMER_DEFAULT_VISIT_PREFERENCE")
    : undefined;
  remembered = purpose ? { version: purpose.copy.version, text: purpose.copy.text } : null;
}

export function getRememberedPreferenceCopy(): PreferenceConsentCopy | null {
  return remembered;
}

export function resetRememberedPreferenceCopy(): void {
  remembered = null;
}
