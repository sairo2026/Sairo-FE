"use client";

import { useState } from "react";
import { Button } from "@/shared/components/ui/button";
import { Modal } from "@/shared/components/ui/modal";
import { recordLegalNoticeConfirmation } from "./confirmation-port";
import { LEGAL_NOTICE_MODE, getLegalNoticeMode } from "./mode";
import type { LegalNoticeMode } from "./mode";
import { ROLE_CHANGE_NOTICE } from "./notices";

/**
 * ⑥ 기존 이용자에게 다음 로그인 때 한 번 보이는 "계정 역할 변경 안내" 대화상자.
 *
 * 구조(컴포넌트와 확인 기록 포트)만 있고 어느 화면에도 연결하지 않았다. 이 고지를 이미 확인한 계정인지
 * 알려 주는 서버 판정 값이 아직 없어서 노출 조건을 정할 수 없기 때문이다. 판정 값이 생기면 화면 쪽에서
 * `isOpen`을 그 값으로 정하고 `onConfirmed`에서 닫는다. 확인 버튼 하나로 받으며 체크박스는 없다.
 * 확인이 서버에 남지 않는 상태(포트 미연결, SHOW_ONLY)에서도 안내를 닫을 수는 있지만 "확인 기록이 저장되었다"고
 * 표시하지 않는다.
 */
export function RoleChangeNoticeDialog({
  isOpen,
  onConfirmed,
  modeOverride,
}: {
  isOpen: boolean;
  onConfirmed: () => void;
  modeOverride?: LegalNoticeMode;
}) {
  const mode = modeOverride ?? getLegalNoticeMode();
  const [isPending, setIsPending] = useState(false);
  const [failed, setFailed] = useState(false);

  async function confirm() {
    setFailed(false);
    setIsPending(true);
    try {
      if (mode === LEGAL_NOTICE_MODE.CONFIRM_REQUIRED) {
        await recordLegalNoticeConfirmation(ROLE_CHANGE_NOTICE);
      }
      onConfirmed();
    } catch {
      setFailed(true);
    } finally {
      setIsPending(false);
    }
  }

  return (
    <Modal
      isOpen={isOpen}
      title={ROLE_CHANGE_NOTICE.title}
      size="notice"
      // 이 안내는 확인 버튼으로만 닫는다. ESC로 닫으면 확인한 것처럼 보일 수 있다.
      onClose={() => undefined}
      footer={
        <Button isLoading={isPending} onClick={() => void confirm()}>
          확인
        </Button>
      }
    >
      <div className="flex flex-col gap-3">
        <p>{ROLE_CHANGE_NOTICE.body}</p>
        {failed ? (
          <p role="alert" className="text-caption text-danger">
            확인을 처리하지 못했습니다. 잠시 뒤에 다시 시도해 주세요.
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
