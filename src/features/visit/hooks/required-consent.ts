"use client";

import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { buildConsentView, privacyConsentFields } from "../model/guest-link-consent";
import type {
  ConsentVariables,
  ConsentView,
  GuestLinkConsent,
  GuestLinkConsentAudience,
} from "../model/guest-link-consent";

export type RequiredConsent = {
  audience: GuestLinkConsentAudience;
  /** absent: 서버가 필수 동의를 받지 않는다(구 서버). blocked: 문구 대조 실패라 제출할 수 없다. */
  phase: "absent" | "ready" | "blocked";
  view: ConsentView | null;
  checked: boolean;
  setChecked: (checked: boolean) => void;
  /** absent이면 항상 true, ready면 체크했을 때만 true, blocked면 항상 false. */
  canSubmit: boolean;
  /** 동의가 필요한 저장·제출 본문에만 합친다. absent·미체크면 빈 객체다. */
  submitFields: ReturnType<typeof privacyConsentFields>;
  /** 서버가 동의 문구 버전 변경(409 CONSENT_VERSION_CHANGED)으로 거절했을 때 화면이 최신 문구를 다시 받는 동작. */
  onVersionChanged?: () => void;
};

/**
 * 링크 응답의 `privacyNotice.consent`로 필수 동의 상태를 만든다. 서버가 문구 버전을 올리면(copyVersion이 바뀌면)
 * 체크는 자동으로 풀린다. 동의는 저장하지 않고 필수 동의를 받는 저장·제출마다 체크해야 한다.
 */
export function useRequiredConsent(
  audience: GuestLinkConsentAudience,
  consent: GuestLinkConsent | null | undefined,
  variables?: ConsentVariables,
): RequiredConsent {
  const officeName = variables?.officeName;
  const officeContactPhone = variables?.officeContactPhone;
  const view = useMemo<ConsentView | null>(
    () =>
      consent ? buildConsentView(audience, consent, { officeName, officeContactPhone }) : null,
    [audience, consent, officeName, officeContactPhone],
  );
  const [checkedFor, setCheckedFor] = useState<string | null>(null);
  const versionKey = consent ? `${consent.copyVersion}|${consent.contentHash}` : null;
  const checked = versionKey !== null && checkedFor === versionKey && view?.ok === true;
  const setChecked = useCallback(
    (next: boolean) => setCheckedFor(next ? versionKey : null),
    [versionKey],
  );
  const phase: RequiredConsent["phase"] = !consent ? "absent" : view?.ok ? "ready" : "blocked";
  const canSubmit = phase === "absent" || (phase === "ready" && checked);
  return {
    audience,
    phase,
    view,
    checked,
    setChecked,
    canSubmit,
    submitFields: canSubmit ? privacyConsentFields(view) : {},
  };
}

/** 승인자 화면 안의 저장·선택 단추가 같은 동의 상태를 쓰게 한다. 값이 없으면(대리 입력 등) 동의로 막지 않는다. */
export const RequiredConsentContext = createContext<RequiredConsent | null>(null);

export function useRequiredConsentGate(): RequiredConsent | null {
  return useContext(RequiredConsentContext);
}
