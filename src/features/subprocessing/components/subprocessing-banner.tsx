"use client";

import { Button, ButtonLink } from "@/shared/components/ui/button";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { isUnavailableError, useSubprocessingStatus } from "../hooks/subprocessing-queries";
import { consentNeed, isRequiredWithdrawn, notOpenState } from "../model/consent-model";
import { SUBPROCESSING_COPY as COPY, SUBPROCESSING_PATH } from "../model/copy";
import { isRestricted } from "../model/restriction";
import { NotOpenNotice } from "./not-open-notice";
import { RestrictionNotice } from "./restriction-notice";

/**
 * 홈의 재위탁 동의 안내. 서버가 기능을 꺼 두었거나 열어 주지 않거나(404·403) 알릴 것이 없으면 아무것도 그리지 않는다.
 * 그 밖의 이유로 조회에 실패하면 대표에게는 확인하지 못했다고 알린다. 배너가 없는 것이 "동의했음"으로 읽히지 않게 한다.
 * 대표에게는 동의가 필요할 때, 서버가 제한 중이라고 알려 주면 그 사실과 함께 동의 화면 링크를 보인다.
 * 대표가 아닌 구성원에게는 서버가 제한 중이라고 알려 줄 때만 "대표가 동의해야 합니다"만 보이고 그 밖의 안내와 동의 링크는 두지 않는다.
 */
export function SubprocessingBanner() {
  const { role } = useOfficeAccess();
  const query = useSubprocessingStatus(true);
  const status = query.data;
  if (query.isError) {
    if (role !== "OWNER" || isUnavailableError(query.error)) return null;
    return (
      <section
        aria-label="재위탁 동의 안내"
        className="flex flex-col items-start gap-3 rounded-card border border-line bg-white px-6 py-5"
      >
        <p role="status" className="text-body text-ink">
          {COPY.statusUnknown}
        </p>
        <Button
          variant="outlined"
          size="sm"
          isLoading={query.isFetching}
          onClick={() => void query.refetch()}
        >
          {COPY.statusRecheck}
        </Button>
      </section>
    );
  }
  if (status === undefined) return null;

  // 기능이 꺼져 있거나 시행 대기 중인데 서버가 제한 중이라고 알리면(출시 직후 모든 사무소가 해당) 홈 배너는 대표에게만 보인다.
  // 구성원이 제한된 저장을 시도하면 기존 403 안내가 뜨고, 동의 화면에서는 구성원도 같은 안내를 볼 수 있다. 동의 버튼은 없다.
  const notOpen = notOpenState(status);
  if (notOpen !== null) {
    if (!status.canManage) return null;
    return (
      <section aria-label="재위탁 동의 안내">
        <NotOpenNotice state={notOpen} status={status} />
      </section>
    );
  }
  if (!status.enabled) return null;

  if (role !== "OWNER") {
    // 동의가 가능한 상태에서 대표가 아닌 구성원에게는 제한 사유·허용 업무를 보이지 않고 "대표가 동의해야 합니다"만 알린다.
    if (!isRestricted(status)) return null;
    return (
      <section
        aria-label="재위탁 동의 안내"
        className="rounded-card border border-primary bg-white px-6 py-5"
      >
        <p className="text-body font-semibold text-ink">{COPY.ownerOnly}</p>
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
      <RestrictionNotice status={status} />
      <div>
        <ButtonLink href={SUBPROCESSING_PATH} variant="outlined" size="sm">
          {COPY.bannerAction}
        </ButtonLink>
      </div>
    </section>
  );
}
