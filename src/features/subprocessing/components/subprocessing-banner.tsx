"use client";

import { ButtonLink } from "@/shared/components/ui/button";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { useSubprocessingStatus } from "../hooks/subprocessing-queries";
import { useSeoulToday } from "../hooks/use-seoul-today";
import { consentNeed, isRequiredWithdrawn } from "../model/consent-model";
import { SUBPROCESSING_COPY as COPY, SUBPROCESSING_PATH } from "../model/copy";
import { GraceNotice } from "./grace-notice";

/**
 * 대표가 홈에서 보는 재위탁 동의 안내. 서버가 기능을 꺼 두었거나 조회에 실패했거나(404·403 포함)
 * 동의가 모두 유효하면 아무것도 그리지 않는다.
 */
export function SubprocessingBanner() {
  const { role } = useOfficeAccess();
  const query = useSubprocessingStatus(role === "OWNER");
  const today = useSeoulToday();
  const status = query.data;
  const need = consentNeed(status);
  if (status === undefined || need === null) return null;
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
      <div>
        <ButtonLink href={SUBPROCESSING_PATH} variant="outlined" size="sm">
          {COPY.bannerAction}
        </ButtonLink>
      </div>
    </section>
  );
}
