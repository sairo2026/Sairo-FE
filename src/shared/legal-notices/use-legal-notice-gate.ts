import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ApiError } from "@/shared/api/api-error";
import {
  describeApiError,
  describeLegalNoticeRejection,
  isLegalNoticeItemMismatch,
} from "@/shared/lib/error-copy";
import { legalNoticeQueryKeys, resolveCatalogState, useLegalNoticeCatalog } from "./catalog";
import { toConfirmationInput } from "./confirmation-port";
import type { LegalNoticeConfirmationInput } from "./confirmation-port";
import { LEGAL_NOTICE_MODE, getLegalNoticeMode } from "./mode";
import type { LegalNoticeMode } from "./mode";
import type { LegalNotice } from "./notices";

export type LegalNoticeGateState = "loading" | "error" | "mismatch" | "ready";

export const LEGAL_NOTICE_LOAD_FAILURE_COPY =
  "안내 문구를 불러오지 못했습니다. 입력한 내용은 그대로 두었으니 다시 시도해 주세요.";
/**
 * 카탈로그를 받지 못한 이유를 안내한다. 이유별 문구(요청 한도·서버 오류 등)가 있으면 앞에 "안내 문구를 불러오지 못했습니다."를
 * 붙여 어떤 일이 실패했는지 먼저 알린다.
 */
function loadFailureCopy(error: unknown) {
  const specific = describeApiError(error, LEGAL_NOTICE_LOAD_FAILURE_COPY);
  return specific === LEGAL_NOTICE_LOAD_FAILURE_COPY
    ? specific
    : `안내 문구를 불러오지 못했습니다. ${specific}`;
}

export const LEGAL_NOTICE_MISMATCH_COPY =
  "안내 문구를 지금 확인할 수 없습니다. 입력한 내용은 그대로 두었으니 잠시 뒤에 다시 시도해 주세요.";

/**
 * 고지 하나를 확인해야 다음 단계로 갈 수 있는 화면의 상태.
 *
 * - 문구와 확인 값은 서버 카탈로그에서 받는다. 화면에 보이는 문구, 사용자가 확인한 문구, 서버로 돌려보내는
 *   항목 코드·버전·내용 해시가 모두 같은 카탈로그 항목이다. 클라이언트가 해시를 계산하거나 문구를 보내지 않는다.
 * - 카탈로그가 로딩 중이거나 실패했거나 DOCS 확정본과 같은 버전인데 문구가 다르면 확인 체크를 막는다
 *   (입력한 값은 그대로 둔다). 다시 시도 버튼으로 카탈로그를 다시 받는다.
 * - 확인 상태는 화면 안의 메모리에만 둔다(저장소·초안에 남기지 않는다). 확인은 (버전, 내용 해시)에 묶이므로
 *   카탈로그가 바뀌면 이전 확인은 자동으로 풀린다.
 * - 서버가 409 LEGAL_NOTICE_STALE로 답하면 `onSubmitError`가 확인을 풀고 카탈로그를 다시 받는다.
 * - 400으로 확인 값이 없다(legalNoticeConfirmation REQUIRED)고 하면 입력과 확인 체크를 그대로 두고 안내만 보인다.
 *   고지 항목 코드가 이 경로와 다르다(itemCode INVALID_VALUE)고 하면 확인을 풀고 카탈로그를 다시 받는다.
 * - SHOW_ONLY에서는 카탈로그를 부르지 않고 확인 없이 진행한다. 이때 요청에는 확인 값을 싣지 않으며,
 *   화면은 법적 확인 기록이 아니다.
 */
export function useLegalNoticeGate(notice: LegalNotice, modeOverride?: LegalNoticeMode) {
  const mode = modeOverride ?? getLegalNoticeMode();
  const showOnly = mode === LEGAL_NOTICE_MODE.SHOW_ONLY;
  const queryClient = useQueryClient();
  const catalog = useLegalNoticeCatalog({ enabled: !showOnly });
  const [confirmedKey, setConfirmedKey] = useState<string | null>(null);
  const [staleNotice, setStaleNotice] = useState(false);

  // 캐시에 이전 값이 있어도 재조회 중·실패 상태를 먼저 본다(fail closed).
  const resolved = resolveCatalogState(notice, catalog);
  const state: LegalNoticeGateState = showOnly ? "ready" : resolved.state;
  const ready = showOnly ? null : resolved.ready;
  const key = ready ? `${ready.item.version}:${ready.item.contentHash}` : null;
  const confirmed = key !== null && confirmedKey === key;
  const canProceed = showOnly || confirmed;
  const confirmation: LegalNoticeConfirmationInput | undefined =
    confirmed && ready ? toConfirmationInput(ready.item) : undefined;

  function setConfirmed(next: boolean) {
    if (next) setStaleNotice(false);
    setConfirmedKey(next ? key : null);
  }

  /**
   * 제출 직전에 부른다. 요청 본문에 실을 확인 값을 돌려준다(SHOW_ONLY는 undefined).
   * 확인되지 않은 상태에서 부르면 예외를 던져 요청이 나가지 않게 한다.
   */
  function requireConfirmation(): LegalNoticeConfirmationInput | undefined {
    if (showOnly) return undefined;
    if (!confirmation) throw new Error("legal notice not confirmed");
    return confirmation;
  }

  /**
   * 제출이 실패했을 때 부른다. 서버가 확인한 문구가 현행과 다르다고(409 LEGAL_NOTICE_STALE) 답했거나 고지 확인 값을
   * 거절했으면(400 legalNoticeConfirmation REQUIRED, itemCode INVALID_VALUE) 위 규칙대로 처리하고 true를 돌려준다.
   * 입력한 값은 건드리지 않는다.
   */
  function onSubmitError(error: unknown): boolean {
    if (error instanceof ApiError && error.code === "LEGAL_NOTICE_STALE") {
      setConfirmedKey(null);
      setStaleNotice(true);
      void queryClient.invalidateQueries({ queryKey: legalNoticeQueryKeys.catalog });
      return true;
    }
    // 항목 코드가 경로와 다르면 화면이 오래된 것이다. 문구가 바뀐 것은 아니므로 "문구가 바뀌었습니다" 안내는 켜지 않는다.
    if (isLegalNoticeItemMismatch(error)) {
      setConfirmedKey(null);
      void queryClient.invalidateQueries({ queryKey: legalNoticeQueryKeys.catalog });
      return true;
    }
    // 확인 값이 요청에 없다는 거절. 확인 체크는 건드리지 않고, 호출부가 안내 문구를 보이게 한다.
    return describeLegalNoticeRejection(error) !== undefined;
  }

  const displayNotice = ready ? ready.notice : notice;
  const failureCopy =
    state === "error"
      ? loadFailureCopy(catalog.error)
      : state === "mismatch"
        ? LEGAL_NOTICE_MISMATCH_COPY
        : null;

  return {
    mode,
    state,
    confirmed,
    canProceed,
    confirmation,
    requireConfirmation,
    onSubmitError,
    boxProps: {
      notice: displayNotice,
      mode,
      confirmed,
      onConfirmedChange: setConfirmed,
      state,
      failureCopy,
      staleNotice: staleNotice && state === "ready",
      onRetry: () => {
        setStaleNotice(false);
        void catalog.refetch();
      },
    },
  };
}
