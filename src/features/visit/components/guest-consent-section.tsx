"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { ReactNode } from "react";
import type {
  GuestConsentPurposeCode,
  GuestConsentPurposeState,
} from "@/lib/api/contracts/visit.schema";
import { ApiError } from "@/shared/api/client";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import { Checkbox } from "@/shared/components/ui/select-field";
import { unresolvedPlaceholders } from "@/shared/legal/placeholders";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { recordGuestConsent, withdrawGuestConsents } from "../api/guest-privacy.api";
import { logoutCustomerPortal } from "../api/follow.api";
import {
  findPurpose,
  resetPreferenceCaches,
  resetVerifiedSessionCaches,
  setGuestConsentStatus,
  useGuestConsentStatus,
} from "../hooks/guest-consent-queries";
import { GUEST_CONSENT_COPY as COPY } from "../model/legal-copy";

export const GUEST_CONSENT_SECTION_ID = "guest-consent";

const EMAIL: GuestConsentPurposeCode = "CUSTOMER_EMAIL_VERIFICATION";
const PREFERENCE: GuestConsentPurposeCode = "CUSTOMER_DEFAULT_VISIT_PREFERENCE";

function describeConsentError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === "NOTICE_VERSION_CHANGED") return COPY.errors.noticeChanged;
    if (error.code === "FEATURE_NOT_OPEN") return COPY.errors.notOpen;
    if (error.code === "PUBLIC_LINK_EXPIRED" || error.code === "PUBLIC_LINK_NOT_FOUND") {
      return COPY.errors.linkUnusable;
    }
    if (error.status === 429) return COPY.errors.rateLimited;
  }
  return COPY.errors.generic;
}

/** 마지막 기록이 동의면(버전이 바뀌어 다시 동의가 필요한 때도) 철회할 수 있다. */
function isWithdrawable(purpose: GuestConsentPurposeState): boolean {
  return purpose.state === "CONSENTED" || purpose.state === "RECONSENT_REQUIRED";
}

function PurposeBox({
  purpose,
  children,
}: {
  purpose: GuestConsentPurposeState;
  children: ReactNode;
}) {
  return (
    <li
      data-purpose={purpose.purposeCode}
      className="flex flex-col gap-2 rounded-control border border-line bg-white px-4 py-3"
    >
      {children}
    </li>
  );
}

function StateLine({ purpose }: { purpose: GuestConsentPurposeState }) {
  return (
    <p className="text-caption text-ink-2">
      <span className="font-semibold text-ink">{COPY.stateLabel[purpose.state]}</span>
      {purpose.recordedAt ? ` · ${COPY.recordedAt(formatSeoulDateTime(purpose.recordedAt))}` : ""}
    </p>
  );
}

/**
 * 링크 화면의 비회원 선택 동의. 서버가 준 문구와 안내 버전만 보여 주고 보낸다.
 * 서버가 기능을 끄면(enabled=false) 아무것도 그리지 않아 지금 화면과 같다.
 * 이메일 인증 동의는 여기서 동의·철회하고, 기본 방문 선호 동의는 인증 뒤 선호를 저장할 때 기록되므로 여기서는 철회만 한다.
 */
export function GuestConsentSection({
  token,
  requiredConsentActive = false,
}: {
  token: string;
  /** 링크에 필수 동의가 있으면 선택 동의 안내가 시간 입력·제출까지 자유롭다고 말하지 않는다. */
  requiredConsentActive?: boolean;
}) {
  const queryClient = useQueryClient();
  const status = useGuestConsentStatus(token);
  const [checkedFor, setCheckedFor] = useState<string | null>(null);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();

  const record = useMutation({
    mutationFn: recordGuestConsent,
    onSuccess: async (change) => {
      setGuestConsentStatus(queryClient, status.queryKey, change.status);
      setCheckedFor(null);
      setError(undefined);
      setNotice(undefined);
      // 서버가 동의 이벤트로 이전 인증 세션을 무효화하므로 인증된 화면 데이터를 비우고 다시 받는다.
      await resetVerifiedSessionCaches(queryClient);
    },
    onError: (caught) => {
      setCheckedFor(null);
      setNotice(undefined);
      setError(describeConsentError(caught));
      // 안내·문구 버전이 바뀌었거나 기능이 닫혔을 수 있으므로 서버 상태를 다시 받는다.
      void queryClient.invalidateQueries({ queryKey: status.queryKey });
    },
  });

  const withdraw = useMutation({
    mutationFn: withdrawGuestConsents,
    onSuccess: async (change, variables) => {
      setGuestConsentStatus(queryClient, status.queryKey, change.status);
      setError(undefined);
      let loggedOut = false;
      if (variables.purposeCodes.includes(EMAIL)) {
        // 서버는 철회 때 대기 중인 인증번호를 폐기하고 인증 세션을 무효화한다. 이 기기에서도 인증 해제를
        // 요청하고(실패해도 진행) 인증된 화면 데이터를 비워 서버에서 다시 받는다.
        loggedOut = await logoutCustomerPortal(token).then(
          () => true,
          () => false,
        );
        await resetVerifiedSessionCaches(queryClient);
      }
      if (variables.purposeCodes.includes(PREFERENCE)) {
        await resetPreferenceCaches(queryClient);
      }
      setNotice(
        variables.purposeCodes.includes(EMAIL)
          ? change.changed
            ? loggedOut
              ? COPY.emailWithdrawn
              : COPY.emailWithdrawnOnly
            : COPY.alreadyWithdrawn
          : change.changed
            ? COPY.preferenceWithdrawn
            : COPY.alreadyWithdrawn,
      );
    },
    onError: (caught) => {
      setNotice(undefined);
      setError(describeConsentError(caught));
      void queryClient.invalidateQueries({ queryKey: status.queryKey });
    },
  });

  const data = status.data;
  // 기능이 꺼졌거나 상태를 알 수 없으면(서버가 아직 이 기능을 모르는 경우 포함) 아무것도 그리지 않는다.
  // 방문 일정 응답은 동의와 무관하게 계속 쓸 수 있다.
  if (!data?.enabled) return null;

  const email = findPurpose(data, EMAIL);
  const preference = findPurpose(data, PREFERENCE);
  const busy = record.isPending || withdraw.isPending;
  // 보이는 문구가 바뀌면 이전 체크를 쓰지 않도록 문구까지 묶는다.
  const emailCheckId = email
    ? `${data.noticeVersion}|${email.copy.version}|${email.state}|${email.copy.text}`
    : null;
  // 마지막 조회가 실패했거나 문구·버전이 비었거나 채우지 않은 자리가 남았으면 동의를 받지 않는다. 철회는 막지 않는다.
  const isEmailCopyReady =
    email !== undefined &&
    !status.isError &&
    [data.noticeVersion, email.copy.version, email.copy.text].every((text) => text.trim()) &&
    unresolvedPlaceholders(email.copy.text).length === 0;
  const isEmailChecked = emailCheckId !== null && checkedFor === emailCheckId;
  const preferenceWithdrawable = preference !== undefined && isWithdrawable(preference);

  return (
    <section
      id={GUEST_CONSENT_SECTION_ID}
      aria-labelledby="guest-consent-title"
      className="flex flex-col gap-3 rounded-card-flat border border-line bg-white p-5"
    >
      <h2 id="guest-consent-title" className="text-body font-semibold text-ink">
        {COPY.title}
      </h2>
      <p className="text-caption text-ink-2">
        {requiredConsentActive ? COPY.optionalNoticeWithRequired : COPY.optionalNotice}
      </p>
      <ul className="flex flex-col gap-3" aria-label={COPY.title}>
        {email ? (
          <PurposeBox purpose={email}>
            {email.effective ? (
              <p className="text-caption text-ink">{email.copy.text}</p>
            ) : (
              <Checkbox
                label={email.copy.text}
                checked={isEmailChecked}
                disabled={busy || !isEmailCopyReady}
                onCheckedChange={(next) => setCheckedFor(next ? emailCheckId : null)}
                className="items-start"
              />
            )}
            {email.effective || isEmailCopyReady ? null : (
              <FormAlert>{COPY.errors.copyUnavailable}</FormAlert>
            )}
            <StateLine purpose={email} />
            <div className="flex flex-wrap gap-2">
              {email.effective ? null : (
                <Button
                  size="sm"
                  variant="outlined"
                  isLoading={record.isPending}
                  disabled={!isEmailChecked || !isEmailCopyReady || busy}
                  onClick={() =>
                    record.mutate({
                      token,
                      noticeVersion: data.noticeVersion,
                      copyVersion: email.copy.version,
                      purposeCodes: [EMAIL],
                    })
                  }
                >
                  {COPY.agree}
                </Button>
              )}
              {isWithdrawable(email) ? (
                <Button
                  size="sm"
                  variant="outlined"
                  isLoading={withdraw.isPending}
                  disabled={busy}
                  onClick={() => withdraw.mutate({ token, purposeCodes: [EMAIL] })}
                >
                  {COPY.withdraw}
                </Button>
              ) : null}
            </div>
          </PurposeBox>
        ) : null}
        {preference && preferenceWithdrawable ? (
          <PurposeBox purpose={preference}>
            <p className="text-caption text-ink">{preference.copy.text}</p>
            <StateLine purpose={preference} />
            <p className="text-caption text-ink-2">{COPY.preferenceOnlyNotice}</p>
            <div>
              <Button
                size="sm"
                variant="outlined"
                isLoading={withdraw.isPending}
                disabled={busy}
                onClick={() => withdraw.mutate({ token, purposeCodes: [PREFERENCE] })}
              >
                {COPY.withdraw}
              </Button>
            </div>
          </PurposeBox>
        ) : null}
      </ul>
      {error ? <FormAlert>{error}</FormAlert> : null}
      {notice ? <FormNotice>{notice}</FormNotice> : null}
    </section>
  );
}
