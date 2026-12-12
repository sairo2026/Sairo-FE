"use client";

import { ButtonLink } from "@/shared/components/ui/button";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { useSubprocessingStatus } from "../hooks/subprocessing-queries";
import { useSeoulToday } from "../hooks/use-seoul-today";
import { consentNeed, isRequiredWithdrawn } from "../model/consent-model";
import { SUBPROCESSING_COPY as COPY, SUBPROCESSING_PATH } from "../model/copy";
import { isRestricted } from "../model/restriction";
import { GraceNotice } from "./grace-notice";
import { RestrictionNotice } from "./restriction-notice";

/**
 * 홈의 재위탁 동의 안내. 서버가 기능을 꺼 두었거나 조회에 실패했거나(404·403 포함) 알릴 것이 없으면 아무것도 그리지 않는다.
 * 대표에게는 동의가 필요할 때, 서버가 제한 중이라고 알려 주면 그 사실과 함께 동의 화면 링크를 보인다.
 * 대표가 아닌 구성원에게는 제한 중일 때만 제한 안내와 "대표가 동의해야 합니다"를 보이고 동의 링크는 두지 않는다.
 */
export function SubprocessingBanner() {
  const { role } = useOfficeAccess();
  const query = useSubprocessingStatus(true);
  const today = useSeoulToday();
  const status = query.data;
  if (status === undefined || !status.enabled) return null;

  if (role !== "OWNER") {
    if (!isRestricted(status)) return null;
    return (
      <section
        aria-labelledby="subprocessing-banner-title"
        className="flex flex-col gap-3 rounded-card border border-primary bg-white px-6 py-5"
      >
        <h2 id="subprocessing-banner-title" className="text-h3 font-semibold text-ink">
          {COPY.bannerRequiredTitle}
        </h2>
        <RestrictionNotice status={status} />
        <p className="text-caption font-semibold text-ink">{COPY.ownerOnly}</p>
      </section>
    );
  }

  const need = consentNeed(status);
  if (need === null) return null;
  const isWithdrawn = isRequiredWithdrawn(status);
  const title = need === "REQUIRED" ? COPY.bannerRequiredTitle : COPY.bannerOptionalTitle;
  const body =
    need === "REQUIRED"
      ? isWithdrawn
        ? COPY.bannerWithdrawnBody
        : COPY.bannerRequiredBody
      : COPY.bannerOptionalBody;
  return (
    <section
      aria-labelledby="subprocessing-banner-title"
      className="flex flex-col gap-3 rounded-card border border-primary bg-white px-6 py-5"
    >
      <div className="flex flex-col gap-1">
        <h2 id="subprocessing-banner-title" className="text-h3 font-semibold text-ink">
          {title}
        </h2>
        <p className="text-caption text-ink-2">{body}</p>
      </div>
      {need === "REQUIRED" ? <GraceNotice status={status} today={today} /> : null}
      <RestrictionNotice status={status} />
      <div>
        <ButtonLink href={SUBPROCESSING_PATH} variant="outlined" size="sm">
          {COPY.bannerAction}
        </ButtonLink>
      </div>
    </section>
  );
}
