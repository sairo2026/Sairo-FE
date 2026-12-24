import type { LegalNoticePath } from "./notices";

/**
 * 서버에 법적 고지 확인 기록(경로·항목·문구 버전·계정·시각)을 저장하는 연동 지점.
 *
 * 현재는 미연결(no-op)이다. 서버의 확인 기록 API가 배포되기 전이라 아무것도 저장하지 않고,
 * 저장했다는 결과도 돌려주지 않는다(recorded: false). 호출하는 쪽은 이 결과를 성공 표시나 "확인 완료"
 * 근거로 쓰면 안 된다. 확인 시각은 서버가 찍으므로 클라이언트에서 만들지 않는다.
 *
 * API가 연결되면 이 함수 한 곳만 바꾼다. 저장하지 못하면 예외를 던져 호출한 작업(가입·등록·요청·수락·승인)이
 * 진행되지 않게 한다. 요청 본문이나 OpenAPI 계약에 확인 필드를 추가하는 일은 이 PR의 범위가 아니다.
 */
export type LegalNoticeConfirmationInput = {
  path: LegalNoticePath;
  itemCode: string;
  version: string;
};

export type LegalNoticeConfirmationResult = { recorded: false; reason: "NOT_CONNECTED" };

export async function recordLegalNoticeConfirmation(
  input: LegalNoticeConfirmationInput,
): Promise<LegalNoticeConfirmationResult> {
  void input;
  return { recorded: false, reason: "NOT_CONNECTED" };
}
