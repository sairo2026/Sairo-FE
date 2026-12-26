/**
 * 법적 고지 화면의 동작 방식.
 *
 * - CONFIRM_REQUIRED(기본): 고지를 보여 주고 체크로 확인해야 다음 단계로 간다. 서버에 확인 기록을 저장하는
 *   API가 연결된 뒤에만 운영에 적용한다.
 * - SHOW_ONLY(폴백): 고지만 보여 주고 체크 없이 진행한다. 이 모드의 화면은 법적 확인 기록이 아니다.
 *   서버에 확인이 남지 않으므로 "확인했다"는 표시·기록·주장을 하지 않는다. 운영 적용 여부는 DOCS가 판단한다.
 *
 * 값은 빌드 때 NEXT_PUBLIC_LEGAL_NOTICE_MODE로 정한다. "SHOW_ONLY"가 아닌 모든 값(비어 있거나 오타 포함)은
 * CONFIRM_REQUIRED로 읽는다(안전한 쪽으로 닫힘).
 */
export const LEGAL_NOTICE_MODE = {
  CONFIRM_REQUIRED: "CONFIRM_REQUIRED",
  SHOW_ONLY: "SHOW_ONLY",
} as const;

export type LegalNoticeMode = (typeof LEGAL_NOTICE_MODE)[keyof typeof LEGAL_NOTICE_MODE];

/**
 * 호출 시점에 읽는다(모듈 로드 시 상수로 굳히지 않는다). NEXT_PUBLIC_ 변수는 리터럴 접근만 빌드 때 치환된다.
 */
export function getLegalNoticeMode(): LegalNoticeMode {
  return process.env.NEXT_PUBLIC_LEGAL_NOTICE_MODE === LEGAL_NOTICE_MODE.SHOW_ONLY
    ? LEGAL_NOTICE_MODE.SHOW_ONLY
    : LEGAL_NOTICE_MODE.CONFIRM_REQUIRED;
}
