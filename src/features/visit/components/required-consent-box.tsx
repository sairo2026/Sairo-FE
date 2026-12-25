"use client";

import { FormAlert } from "@/shared/components/feedback/form-frame";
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
  notice,
}: {
  consent: RequiredConsent;
  /** 제출 응답이 동의 문구 변경으로 거절된 뒤 화면이 알려 줄 문구. */
  notice?: string;
}) {
  if (consent.phase === "absent") return null;
  const view = consent.view;
  return (
    <section
      aria-label={COPY.title}
      className="flex flex-col gap-3 rounded-card-flat border border-line bg-white p-5"
    >
      <h2 className="text-body font-semibold text-ink">{COPY.title}</h2>
      {view?.ok ? (
        <>
          <Checkbox
            label={view.checkText}
            checked={consent.checked}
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
        </>
      ) : (
        <FormAlert>
          {view && !view.ok && view.reason === "UNRESOLVED"
            ? COPY.blockedUnresolved
            : COPY.blockedMismatch}
        </FormAlert>
      )}
      {notice ? <FormAlert>{notice}</FormAlert> : null}
    </section>
  );
}
