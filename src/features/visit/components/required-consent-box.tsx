"use client";

import type { ReactNode } from "react";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import { Checkbox } from "@/shared/components/ui/select-field";
import type { RequiredConsent } from "../hooks/required-consent";
import { GUEST_LINK_CONSENT_DOCUMENT_PATH } from "../model/guest-link-consent";
import { REQUIRED_CONSENT_COPY as COPY } from "../model/legal-copy";

/**
 * 링크 첫 화면 안내(고지) 아래에 두는 필수 동의. 문구는 서버가 준 원문을 FE 게시 원문과 대조한 뒤에만 보여 주며
 * 미리 체크하지 않는다. 서버가 필수 동의를 받지 않으면(absent) 아무것도 그리지 않는다.
 */
export function RequiredConsentBox({
  consent,
  rightsAction,
  rightsFallback,
}: {
  consent: RequiredConsent;
  /** 이 화면의 실제 접수 단추(내 정보 요청하기). 있으면 열람·정정·삭제 안내 한 줄과 함께 보여 준다. */
  rightsAction?: ReactNode;
  /**
   * 접수 단추가 없는 화면의 대체 경로(사무소 전화 링크). 단추가 아니므로 "이 화면의 「내 정보 요청하기」"
   * 문장 대신 전화 요청 문장과 이 링크를 보여 준다. rightsAction이 있으면 쓰지 않는다.
   * null이면 대체 경로도 없는 화면이라 안내 문장을 숨긴다(없는 접수 경로를 안내하지 않는다).
   * 생략(undefined)하면 일괄 저장·모달처럼 다른 화면 아래의 접수 단추를 가리키는 문장을 보여 준다.
   */
  rightsFallback?: ReactNode | null;
}) {
  const reason = consent.blockReason;
  if (consent.phase === "absent" && reason !== "failed" && !consent.demanded) {
    // 구 서버(동의 없음)는 박스가 없다. 재조회 중에만 잠깐 막힐 뿐이라 안내는 필요 없다.
    return null;
  }
  const view = consent.view;
  const retryButton = (
    <Button type="button" variant="cancel" size="sm" onClick={consent.retry} className="w-fit">
      {COPY.retry}
    </Button>
  );
  return (
    <section
      aria-label={COPY.title}
      className="flex flex-col gap-3 rounded-card-flat border border-line bg-white p-5"
    >
      <h2 className="text-body font-semibold text-ink">{COPY.title}</h2>
      {consent.phase === "absent" ? (
        <>
          <FormAlert>{reason === "failed" ? COPY.loadFailed : COPY.demandedMissing}</FormAlert>
          {retryButton}
        </>
      ) : view?.ok ? (
        <>
          <Checkbox
            label={view.checkText}
            checked={consent.checked}
            disabled={!consent.fresh}
            onCheckedChange={consent.setChecked}
            className="items-start"
          />
          <dl className="flex flex-col gap-1 text-caption text-ink-2">
            {view.items.map((item) => (
              <div key={item.code} className="flex gap-2">
                <dt className="shrink-0 font-semibold text-ink">{item.label}</dt>
                <dd>{item.text}</dd>
              </div>
            ))}
          </dl>
          <a
            href={GUEST_LINK_CONSENT_DOCUMENT_PATH[consent.audience]}
            target="_blank"
            rel="noreferrer"
            className="w-fit rounded-sm text-caption font-semibold text-primary underline clickable-link focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            {COPY.viewFull}
            <span className="sr-only"> (새 탭)</span>
          </a>
          {consent.checked ? null : <p className="text-caption text-ink-2">{COPY.needCheck}</p>}
          {reason === "failed" ? (
            <>
              <FormAlert>{COPY.loadFailed}</FormAlert>
              {retryButton}
            </>
          ) : null}
        </>
      ) : (
        <>
          <FormAlert>
            {view && !view.ok && view.reason === "UNRESOLVED"
              ? COPY.blockedUnresolved
              : COPY.blockedMismatch}
          </FormAlert>
          {retryButton}
        </>
      )}
      {consent.notice ? <FormAlert>{consent.notice}</FormAlert> : null}
      {rightsAction ? (
        <p className="text-caption text-ink-2">
          {COPY.rightsGuide} {rightsAction}
        </p>
      ) : rightsFallback ? (
        <p className="text-caption text-ink-2">
          {COPY.rightsGuidePhone} {rightsFallback}
        </p>
      ) : rightsFallback === null ? null : (
        <p className="text-caption text-ink-2">{COPY.rightsGuideElsewhere}</p>
      )}
    </section>
  );
}
