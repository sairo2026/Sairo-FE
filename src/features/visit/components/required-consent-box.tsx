"use client";

import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import { Checkbox } from "@/shared/components/ui/select-field";
import { formatSeoulDateTime } from "@/shared/lib/format";
import type { RequiredConsent } from "../hooks/required-consent-queries";
import { REQUIRED_CONSENT_COPY as COPY } from "../model/legal-copy";

/**
 * 링크 첫 화면 안내(고지) 아래에 두는 필수 동의. 문구는 서버가 준 copy 그대로 보여 주고 미리 체크하지 않는다.
 * 서버가 필수 동의를 받지 않으면(absent) 아무것도 그리지 않는다.
 */
export function RequiredConsentBox({
  consent,
  inlineError,
}: {
  consent: RequiredConsent;
  /** 제출 응답이 동의 문제로 거절된 경우 등 화면이 알려 줄 오류 문구. */
  inlineError?: string;
}) {
  if (consent.phase === "absent") return null;
  if (consent.phase === "loading") {
    return (
      <p className="text-caption text-ink-2" role="status">
        동의 안내를 불러오는 중입니다.
      </p>
    );
  }
  if (consent.phase === "failed" || !consent.view.offered) {
    return (
      <section
        aria-label={COPY.title}
        className="flex flex-col gap-2 rounded-card-flat border border-line bg-white p-5"
      >
        <FormAlert>{COPY.loadFailed}</FormAlert>
        <div>
          <Button size="sm" variant="outlined" onClick={consent.retry}>
            {COPY.retry}
          </Button>
        </div>
      </section>
    );
  }
  const { view } = consent;
  const effective = view.effective;
  return (
    <section
      aria-label={COPY.title}
      data-purpose={view.purposeCode}
      className="flex flex-col gap-3 rounded-card-flat border border-line bg-white p-5"
    >
      <h2 className="text-body font-semibold text-ink">{COPY.title}</h2>
      {effective ? (
        <>
          <p className="whitespace-pre-line text-caption text-ink">{view.copy.text}</p>
          <p className="text-caption font-semibold text-ink">
            {COPY.consentedState(view.recordedAt ? formatSeoulDateTime(view.recordedAt) : null)}
          </p>
          {consent.canWithdraw ? (
            <div>
              <Button
                size="sm"
                variant="outlined"
                isLoading={consent.isWithdrawing}
                onClick={consent.withdraw}
              >
                {COPY.withdraw}
              </Button>
            </div>
          ) : null}
          {consent.withdrawFailed ? <FormAlert>{COPY.withdrawFailed}</FormAlert> : null}
        </>
      ) : (
        <>
          {view.state === "RECONSENT_REQUIRED" ? (
            <FormNotice>{COPY.reconsentRequired}</FormNotice>
          ) : null}
          <Checkbox
            label={<span className="whitespace-pre-line">{view.copy.text}</span>}
            checked={consent.checked}
            onCheckedChange={consent.setChecked}
            className="items-start"
          />
          {consent.checked ? null : <p className="text-caption text-ink-2">{COPY.needCheck}</p>}
        </>
      )}
      {inlineError ? <FormAlert>{inlineError}</FormAlert> : null}
    </section>
  );
}
