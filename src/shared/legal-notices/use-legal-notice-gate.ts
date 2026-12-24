import { useState } from "react";
import { recordLegalNoticeConfirmation } from "./confirmation-port";
import { LEGAL_NOTICE_MODE, getLegalNoticeMode } from "./mode";
import type { LegalNoticeMode } from "./mode";
import type { LegalNotice } from "./notices";

/**
 * 고지 하나를 확인해야 다음 단계로 갈 수 있는 화면의 상태.
 *
 * - 확인 상태는 화면 안의 메모리에만 둔다(저장소·초안에 남기지 않는다). 서버 기록과 혼동되지 않게 하기 위해서다.
 * - 확인은 고지 문구 버전에 묶인다. 다른 버전의 확인은 이 고지의 확인으로 세지 않는다.
 * - SHOW_ONLY에서는 확인 없이 진행할 수 있고 확인 기록 포트도 부르지 않는다.
 */
export function useLegalNoticeGate(notice: LegalNotice, modeOverride?: LegalNoticeMode) {
  const mode = modeOverride ?? getLegalNoticeMode();
  const [confirmedVersion, setConfirmedVersion] = useState<string | null>(null);
  const confirmed = confirmedVersion === notice.version;
  const canProceed = mode === LEGAL_NOTICE_MODE.SHOW_ONLY || confirmed;

  function setConfirmed(next: boolean) {
    setConfirmedVersion(next ? notice.version : null);
  }

  /**
   * 확인이 필요한 모드에서 진행 직전에 부른다. 현재 포트는 미연결이라 서버에는 아무것도 남지 않는다.
   * 확인되지 않은 상태에서 부르면 기록하지 않고 예외를 던진다.
   */
  async function recordConfirmation() {
    if (mode === LEGAL_NOTICE_MODE.SHOW_ONLY) return;
    if (!confirmed) throw new Error("legal notice not confirmed");
    await recordLegalNoticeConfirmation(notice);
  }

  return {
    mode,
    confirmed,
    canProceed,
    recordConfirmation,
    boxProps: { notice, mode, confirmed, onConfirmedChange: setConfirmed },
  };
}
