"use client";

import type { ApproverAccess } from "../api/guest-link.api";
import Link from "next/link";
import { useId, useState } from "react";
import { ApiError } from "@/shared/api/client";
import {
  errorInstanceId,
  isRetryEligible,
  noteErrorObservedAt,
  toErrorScreenKind,
} from "@/shared/api/error-kind";
import { APPROVER_ACCOUNT_NOTICE, COAPPROVER_NOTICE, usesNotice11 } from "../model/legal-copy";
import { ErrorScreen } from "@/shared/components/feedback/error-screen";
import { FormNotice } from "@/shared/components/feedback/form-frame";
import { PageSkeleton } from "@/shared/components/feedback/skeleton";
import { Card } from "@/shared/components/ui/card";
import { PageHeader } from "@/shared/components/ui/page-header";
import { Tabs } from "@/shared/components/ui/tabs";
import { normalizeLinkToken } from "@/shared/lib/link-token";
import { previewApproverConditions, saveApproverConditions } from "../api/approver.api";
import {
  useApproverConditions,
  useApproverConfirmed,
  useApproverRequests,
} from "../hooks/approver-queries";
import {
  RequiredConsentContext,
  keepsFormOnRefetchError,
  useRequiredConsent,
} from "../hooks/required-consent";
import { useApproverPhoneAccountAvailability } from "../hooks/approver-phone-account";
import { isApiCode } from "../model/messages";
import { RequiredConsentBox } from "./required-consent-box";
import { ApproverConfirmed } from "./approver-confirmed";
import { ApproverRequestList } from "./approver-requests";
import { ConditionEditor } from "./condition-editor";
import { portalApprovalBase } from "../api/review.api";
import { ApproverPreferredPanel } from "./approver-preferred";
import type { GuestRightsTarget } from "../api/guest-privacy.api";
import {
  ApproverLinkPrivacyNotice,
  LinkCommonNotices,
  LinkRightsAction,
  PublicPrivacyContactLink,
} from "./link-legal-notices";

function LinkProblem({ error }: { error: unknown }) {
  const expired = isApiCode(error, "PUBLIC_LINK_EXPIRED");
  return (
    <ErrorScreen
      kind="not-found"
      title="링크를 열 수 없습니다"
      description={
        expired
          ? "링크가 만료되었습니다. 방문을 조율하는 사무소에 새 링크를 요청해 주세요."
          : "링크가 잘못되었거나 만료되었습니다. 받은 링크를 다시 확인해 주세요."
      }
      actions={<PublicPrivacyContactLink />}
    />
  );
}

function SessionExpired() {
  return (
    <ErrorScreen
      kind="unauthenticated"
      title="로그인이 만료되었습니다"
      description="번호 인증으로 다시 로그인해 주세요."
      actions={
        <Link
          href="/approver/account/login"
          className="font-semibold text-primary underline clickable-link"
        >
          로그인으로 이동
        </Link>
      }
    />
  );
}

function isLinkError(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    (error.code === "PUBLIC_LINK_EXPIRED" ||
      error.code === "PUBLIC_LINK_NOT_FOUND" ||
      (error.status === 404 && error.code !== "RESOURCE_NOT_FOUND"))
  );
}

export function ApproverLinkScreen({ token }: { token: string | undefined }) {
  const normalized = normalizeLinkToken(token);
  return <ApproverLinkWorkspace key={normalized ?? "invalid"} token={normalized} />;
}

function ApproverLinkWorkspace({ token: normalized }: { token: string | null }) {
  const base = { token: normalized ?? "", scope: useId() };
  return (
    <ApproverWorkspace
      base={base}
      mode="link"
      enabled={normalized !== null}
      linkToken={normalized ?? undefined}
    />
  );
}

export function ApproverWorkspace({
  base,
  mode,
  enabled,
  linkToken,
  approvalId,
}: {
  base: ApproverAccess;
  mode: "link" | "portal";
  enabled: boolean;
  linkToken?: string;
  approvalId?: number;
}) {
  const conditions = useApproverConditions(base, enabled);
  const requests = useApproverRequests(base, enabled);
  const confirmed = useApproverConfirmed(base, enabled);
  const { refetch: refetchConditions } = conditions;
  const { refetch: refetchRequests } = requests;
  // 동의 문구는 조건 응답(없으면 신청 응답)에서 온다. 저장·선택에 쓰는 조건·신청 두 조회가 모두 최신이어야 제출할 수 있다.
  // "조건 미등록"(조건 404)과 "공동 승인자 읽기 전용"(신청 APPROVER_READ_ONLY)은 오류가 아니라 정상 응답이다.
  // 이 두 응답이 재조회에서 오면 이전 데이터는 쓰지 않는다.
  const conditionsMissing = isApiCode(conditions.error, "RESOURCE_NOT_FOUND");
  const requestsReadOnly = isApiCode(requests.error, "APPROVER_READ_ONLY");
  const conditionsData = conditionsMissing ? undefined : conditions.data;
  const requestsData = requestsReadOnly ? undefined : requests.data;
  const conditionsSettled =
    !conditions.isFetching &&
    (conditionsMissing || (conditions.isSuccess && !conditions.isRefetchError));
  const requestsSettled =
    !requests.isFetching && (requestsReadOnly || (requests.isSuccess && !requests.isRefetchError));
  // 두 응답이 서로 다른 고지·동의 버전을 주면 섞인 상태라 제출하지 않고 "다시 시도"로 복구한다.
  const conditionConsent = conditionsData?.privacyNotice.consent;
  const requestConsent = requestsData?.privacyNotice.consent;
  // 검증을 통과한 응답만 쓰는 단일 출처. 고지 버전·보관 기간·동의 문구, 저장·선택 요청에 보내는 버전,
  // 표시와 제출 가드가 모두 이 값만 본다(캐시에 남은 이전 응답의 버전을 섞어 보내지 않는다).
  const verified = conditionsData ?? requestsData;
  const noticeVersion = verified?.privacyNotice.noticeVersion;
  const retentionDays = verified?.privacyNotice.retentionDays;
  const versionsAgree =
    !conditionsData ||
    !requestsData ||
    (conditionsData.privacyNotice.noticeVersion === requestsData.privacyNotice.noticeVersion &&
      conditionConsent?.copyVersion === requestConsent?.copyVersion &&
      conditionConsent?.contentHash === requestConsent?.contentHash);
  const consent = useRequiredConsent(
    "approver",
    verified?.privacyNotice.consent,
    {
      // 승인자 응답에는 사무소가 하나로 정해지지 않는다. 신청을 허용한 사무소 이름으로 채우고 연락처는 값이 없다.
      officeName: requestsData?.grantedOfficeNames.join(", ") || null,
      officeContactPhone: null,
    },
    {
      fresh:
        conditionsSettled &&
        requestsSettled &&
        versionsAgree &&
        !conditions.isPlaceholderData &&
        !requests.isPlaceholderData,
      failed:
        (conditions.isRefetchError && !conditionsMissing) ||
        (requests.isRefetchError && !requestsReadOnly) ||
        !versionsAgree,
      // 입력한 값은 그대로 두고 최신 동의 문구만 다시 받는다.
      refetch: () => {
        void refetchConditions();
        void refetchRequests();
      },
    },
  );
  const phoneAccount = useApproverPhoneAccountAvailability(mode === "link");
  const [tab, setTab] = useState("conditions");
  const [hasLoaded, setHasLoaded] = useState(false);
  const isInitialLoading = conditions.isPending || requests.isPending || confirmed.isPending;
  if (!isInitialLoading && !hasLoaded) setHasLoaded(true);

  if (!enabled) return <LinkProblem error={null} />;
  if (isInitialLoading && !hasLoaded) return <PageSkeleton />;

  const sessionError = [conditions.error, requests.error, confirmed.error].find(
    (error) => error instanceof ApiError && error.status === 401,
  );
  if (mode === "portal" && sessionError) return <SessionExpired />;
  const linkError = [conditions.error, requests.error, confirmed.error].find(isLinkError);
  if (mode === "link" && linkError) return <LinkProblem error={linkError} />;

  const pendingCount = requestsData?.items.length ?? 0;
  const readOnly = isApiCode(requests.error, "APPROVER_READ_ONLY");
  const noConditionYet = isApiCode(conditions.error, "RESOURCE_NOT_FOUND");

  const failures = [
    { error: noConditionYet ? null : conditions.error, query: conditions },
    { error: readOnly ? null : requests.error, query: requests },
    { error: confirmed.error, query: confirmed },
  ].filter(
    // 이미 받은 응답이 있는 조회의 "일시적" 재조회 실패(네트워크·429·5xx)만 입력 중인 화면을 유지한다(동의 박스가 다시 시도를 안내한다).
    // 권한·연결 상실(401·403·404)과 만료·무효 응답은 이전 일정·신청·조건 표시를 멈추고 오류 화면으로 보낸다.
    (item) =>
      item.error !== null && item.error !== undefined && !keepsFormOnRefetchError(item.query),
  );
  const hardError = failures[0]?.error;
  if (hardError) {
    // 서버가 다시 보내도 소용없다고 한 조회는 다시 보내지 않고, 다시 보내도 되는 조회만 다시 읽는다.
    const eligible = failures.filter((item) => isRetryEligible(item.error));
    // 대기는 각 조회가 오류를 받은 시각부터 센다(여러 조회가 끝날 때까지 스켈레톤을 보였어도 그만큼 늘리지 않는다).
    for (const item of eligible) noteErrorObservedAt(item.error, item.query.errorUpdatedAt);
    const waitSeconds = Math.max(
      0,
      ...eligible.map((item) =>
        item.error instanceof ApiError ? (item.error.retryAfterSeconds ?? 0) : 0,
      ),
    );
    const retry = () => {
      for (const item of eligible) void item.query.refetch();
    };
    return (
      <ErrorScreen
        key={failures.map((item) => errorInstanceId(item.error)).join(":")}
        kind={toErrorScreenKind(hardError)}
        error={hardError}
        retryable={eligible.length > 0}
        retryAfterSeconds={waitSeconds}
        waitErrors={eligible.map((item) => item.error)}
        onRetry={retry}
      />
    );
  }

  const rightsTarget: GuestRightsTarget | undefined =
    noticeVersion === undefined
      ? undefined
      : mode === "portal" && approvalId !== undefined
        ? { kind: "APPROVER_PORTAL", approvalId, noticeVersion }
        : mode === "link" && linkToken
          ? { kind: "APPROVER_PROPERTY", token: linkToken, noticeVersion }
          : undefined;

  const conditionPanel =
    readOnly && !conditionsData ? (
      <FormNotice>대표 승인자가 아직 조건을 등록하지 않았습니다.</FormNotice>
    ) : noticeVersion === undefined ? (
      <FormNotice>개인정보 안내를 불러오지 못했습니다. 화면을 새로 고쳐 주세요.</FormNotice>
    ) : (
      <ConditionEditor
        initial={conditionsData ?? null}
        noticeVersion={noticeVersion}
        readOnly={readOnly}
        submitLabel="조건 저장"
        save={(request) => saveApproverConditions(base, request)}
        preview={(request) => previewApproverConditions(base, request)}
        onSaved={() => {
          void conditions.refetch();
        }}
      />
    );

  return (
    <RequiredConsentContext.Provider value={consent}>
      <div className="flex flex-col gap-6">
        <PageHeader
          title="방문 조건과 신청"
          description="출입 가능한 시간 조건을 등록하고 들어온 방문 신청을 비교해 선택합니다."
        />
        {mode === "link" ? (
          // 서버가 휴대폰 인증을 쓴다고 확인되기 전(조회 중·실패 포함)과 쓰지 않는 환경에서는 계정을 광고하지 않는다.
          phoneAccount === "available" ? (
            <FormNotice>
              {APPROVER_ACCOUNT_NOTICE}{" "}
              <a
                href={
                  linkToken
                    ? `/approver/account/login#${encodeURIComponent(linkToken)}`
                    : "/approver/account/login"
                }
                referrerPolicy="no-referrer"
                className="font-semibold text-primary underline clickable-link"
              >
                번호 인증 계정 만들기·로그인
              </a>
            </FormNotice>
          ) : null
        ) : (
          <Link
            href="/approver/account"
            className="text-caption font-semibold text-primary underline clickable-link"
          >
            내 매물 모아보기로 돌아가기
          </Link>
        )}
        {pendingCount > 0 && tab !== "requests" && !readOnly ? (
          <p className="text-caption text-ink">
            {`선택을 기다리는 방문 신청이 ${pendingCount}건 있습니다.`}{" "}
            <button
              type="button"
              className="font-semibold text-primary underline clickable-link"
              onClick={() => setTab("requests")}
            >
              신청 비교·선택으로 이동
            </button>
          </p>
        ) : null}
        {/* 개인정보 안내는 입력란보다 먼저 보여 준다(DOCS 08: 첫 화면과 입력란 위). */}
        <ApproverLinkPrivacyNotice
          officeName={confirmed.data?.officeName}
          officeContactPhone={confirmed.data?.officeContactPhone}
          retentionDays={retentionDays}
          noticeVersion={noticeVersion}
        />
        {readOnly ? null : (
          <RequiredConsentBox
            consent={consent}
            rightsAction={
              rightsTarget ? (
                <LinkRightsAction
                  rightsTarget={rightsTarget}
                  officeName={confirmed.data?.officeName}
                  officeContactPhone={confirmed.data?.officeContactPhone}
                  retentionDays={retentionDays}
                  noticeVersion={noticeVersion}
                />
              ) : undefined
            }
          />
        )}
        <Card>
          <Tabs
            label="승인자 링크 화면"
            activeKey={tab}
            onActiveKeyChange={setTab}
            items={[
              { key: "conditions", label: "조건 등록", panel: conditionPanel },
              {
                key: "requests",
                label: "신청 비교·선택",
                panel:
                  requestsData && noticeVersion ? (
                    <div className="flex flex-col gap-3">
                      <p className="text-caption text-ink-2">
                        {requestsData.propertyAddress} · 대표 승인자 출입승인
                        {requestsData.grantedOfficeNames.length > 0
                          ? ` · 이 매물을 허용한 사무소: ${requestsData.grantedOfficeNames.join(", ")}`
                          : ""}
                      </p>
                      <ApproverRequestList
                        base={base}
                        data={requestsData}
                        kind="NEW"
                        readOnly={false}
                        noticeVersion={noticeVersion}
                      />
                    </div>
                  ) : (
                    <FormNotice>{COAPPROVER_NOTICE}</FormNotice>
                  ),
              },
              {
                key: "confirmed",
                label: "확정 일정",
                panel: confirmed.data ? (
                  <ApproverConfirmed
                    base={base}
                    data={confirmed.data}
                    changeData={requestsData ?? null}
                    readOnly={readOnly}
                    noticeVersion={noticeVersion ?? null}
                  />
                ) : null,
              },
              {
                key: "preferred",
                label: "선호 중개사",
                panel: <ApproverPreferredPanel base={base} readOnly={readOnly} />,
              },
            ]}
          />
        </Card>
        <LinkCommonNotices
          audience="approver"
          hideSubmitAck={consent.phase !== "absent" || usesNotice11(noticeVersion)}
          rightsTarget={rightsTarget}
          officeName={confirmed.data?.officeName}
          officeContactPhone={confirmed.data?.officeContactPhone}
          retentionDays={retentionDays}
        />
      </div>
    </RequiredConsentContext.Provider>
  );
}

export function ApproverPortalApprovalScreen({ approvalId }: { approvalId: number }) {
  return (
    <ApproverWorkspace
      base={portalApprovalBase(approvalId)}
      mode="portal"
      enabled
      approvalId={approvalId}
    />
  );
}
