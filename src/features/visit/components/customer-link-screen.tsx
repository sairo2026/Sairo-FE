"use client";

import { OfficePhoneLink } from "@/shared/components/ui/call-link";

import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createContext,
  useContext,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type {
  AvailableTimesSubmitRequest,
  PublicConfirmedVisitResponse,
  PublicVisitLinkResponse,
} from "@/lib/api/contracts/visit.schema";
import { ApiError } from "@/shared/api/client";
import { useCountdown } from "@/features/auth/hooks/use-countdown";
import { toErrorScreenKind } from "@/shared/api/error-kind";
import { EmptyState } from "@/shared/components/feedback/empty-state";
import { ErrorScreen } from "@/shared/components/feedback/error-screen";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import {
  LAUNCH_NOTICE,
  useLaunchAvailability,
} from "@/shared/components/feedback/launch-availability";
import { PageSkeleton } from "@/shared/components/feedback/skeleton";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Tabs } from "@/shared/components/ui/tabs";
import { cn } from "@/shared/lib/cn";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { normalizeLinkToken } from "@/shared/lib/link-token";
import {
  fetchCustomerConfirmed,
  fetchCustomerLink,
  fetchCustomerPortalRequests,
  fetchCustomerLinkPreference,
  fetchCustomerPreference,
  logoutCustomerPortal,
  previewBrowserReusableCustomerTimes,
  previewCustomerPortalTimes,
  previewCustomerPortalRequestTimes,
  previewReusableCustomerTimes,
  sendCustomerPortalCode,
  submitCustomerPortalTimes,
  submitCustomerTimes,
  verifyCustomerPortalCode,
} from "../api/follow.api";
import type { CustomerLinkResponse } from "../api/follow.api";
import {
  managerLineText,
  PUBLIC_VISIT_STATE_LABEL,
  PUBLIC_VISIT_STATE_TONE,
  statusLabel,
} from "../model/labels";
import {
  GUEST_EMAIL_GATE_COPY,
  LINK_COMMON_COPY,
  usesNotice11,
  EXPIRED_LINK_WITHDRAWAL_GUIDE,
  expiredLinkPrivacyGuide,
  linkExpiredNotice,
} from "../model/legal-copy";
import type { LinkNoticeContext } from "../model/legal-copy";
import { describeVisitError, isApiCode } from "../model/messages";
import { describeEmailCodeVerifyError, EMAIL_CODE_COPY } from "../model/email-code-copy";
import {
  findPurpose,
  isEmailConsentBlocking,
  useGuestConsentStatus,
} from "../hooks/guest-consent-queries";
import {
  keepsFormOnRefetchError,
  queryFreshness,
  trackConsentRequest,
  useRequiredConsent,
} from "../hooks/required-consent";
import { GuestLinkScope, useGuestLinkScope } from "../hooks/guest-link-scope";
import { GUEST_CONSENT_SECTION_ID, GuestConsentSection } from "./guest-consent-section";
import { RequiredConsentBox } from "./required-consent-box";
import type { GuestRightsTarget } from "../api/guest-privacy.api";
import { GuestRightsRequestButton } from "./guest-rights-request";
import {
  CustomerLinkPrivacyNotice,
  LinkCommonNotices,
  LinkRightsAction,
  PublicPrivacyContactLink,
  useLinkNoticeContext,
} from "./link-legal-notices";
import { kstParts, todayKst } from "../model/time";
import {
  BLOCK_MINUTES,
  SLOT_MINUTES,
  blocksToDrafts,
  listWindowDates,
  parseSubmittedSlots,
  rangesToBlocks,
  setRange,
  slotStartTimes,
  toSubmitSlots,
  acceptsCustomerResponse,
  validateSlots,
} from "../model/customer-times";
import type { SelectedBlocks } from "../model/customer-times";
import type { CustomerPreference } from "../api/follow.api";
import { toKstIso } from "../model/time";
import { CustomerTimeSelect } from "./customer-time-select";
import { previousCustomerToken, safeReusableBlocks } from "../model/reuse-link";

const EMPTY_NOTICE_CONTEXT: LinkNoticeContext = {
  officeName: null,
  officeContactPhone: null,
  operatorName: null,
  privacyContact: null,
  retentionDays: null,
};

/**
 * 열 수 없는 링크 안내. 별도 접수 폼 없이 개인정보 문의처와 알려 줄 내용을 보여 준다.
 * 만료된 링크이고 서버가 만료 링크 접수를 허용(선택 동의 기능이 켜짐)하면 내 정보 요청하기도 연다.
 */
function LinkProblem({ token, isExpired = false }: { token?: string; isExpired?: boolean }) {
  const context = useLinkNoticeContext({});
  const consent = useGuestConsentStatus(token, isExpired);
  const guide = expiredLinkPrivacyGuide(context.privacyContact);
  const target: GuestRightsTarget | null =
    token && consent.data?.enabled
      ? { kind: "CUSTOMER", token, noticeVersion: consent.data.noticeVersion }
      : null;
  return (
    <ErrorScreen
      kind="not-found"
      title="링크를 열 수 없습니다"
      description={`${linkExpiredNotice(EMPTY_NOTICE_CONTEXT)} 입력하신 내용은 정해진 보관 기간이 지나면 삭제됩니다.`}
      actions={
        <div className="flex w-full flex-col items-center gap-3">
          <PublicPrivacyContactLink />
          {guide ? <p className="text-caption text-ink-2">{guide}</p> : null}
          {target ? (
            <>
              <p className="text-caption text-ink-2">{EXPIRED_LINK_WITHDRAWAL_GUIDE}</p>
              <GuestRightsRequestButton target={target} context={context} />
            </>
          ) : null}
        </div>
      }
    />
  );
}

export function ManagerLine({
  name,
  role,
}: {
  name: string;
  /** 서버가 보낸 법적 신분 값. 알 수 없는 값은 담당 직원으로 보인다. */
  role: string | null | undefined;
}) {
  return (
    <>
      <p className="text-caption text-ink-2">{managerLineText(role, name)}</p>
      {role === "ASSISTANT" ? (
        <div className="mt-2 flex flex-col gap-1 rounded-control border border-primary bg-surface px-3.5 py-3">
          <p className="text-caption font-semibold text-primary">중개보조원 신분 안내</p>
          <p className="text-caption text-ink-2">
            담당자는 중개보조원입니다. 중개보조원은 공인중개사가 아니며 소속 공인중개사의 감독 아래
            방문을 안내합니다.
          </p>
        </div>
      ) : null}
    </>
  );
}

const SURFACE_CARD = "rounded-card-flat border border-line bg-white p-5";

function shortDate(date: string): string {
  const [, month = "", day = ""] = date.split("-");
  return `${month}.${day}`;
}

function initialBlocks(link: PublicVisitLinkResponse): SelectedBlocks {
  return rangesToBlocks(
    parseSubmittedSlots(link.submittedTimeSlots).map((slot) => {
      const start = kstParts(slot.startsAt);
      const end = kstParts(slot.endsAt);
      return { date: start.date, start: start.time, end: end.time };
    }),
    BLOCK_MINUTES,
  );
}

type ReusableSlot = { startsAt: string; endsAt: string };
const PREFERENCE_WEEKDAYS: Record<string, { index: number; label: string }> = {
  SUNDAY: { index: 0, label: "일" },
  MONDAY: { index: 1, label: "월" },
  TUESDAY: { index: 2, label: "화" },
  WEDNESDAY: { index: 3, label: "수" },
  THURSDAY: { index: 4, label: "목" },
  FRIDAY: { index: 5, label: "금" },
  SATURDAY: { index: 6, label: "토" },
};

function describeSendError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === "FEATURE_NOT_OPEN") return LAUNCH_NOTICE.customerEmailVerification;
    if (error.code === "GUEST_CONSENT_REQUIRED") return GUEST_EMAIL_GATE_COPY.consentRequiredError;
    if (error.code === "NOTICE_VERSION_CHANGED") return GUEST_EMAIL_GATE_COPY.noticeChangedError;
    if (error.code === "EMAIL_DELIVERY_UNAVAILABLE") {
      return GUEST_EMAIL_GATE_COPY.deliveryUnavailable;
    }
    if (error.code === "RATE_LIMITED" || error.status === 429) {
      return EMAIL_CODE_COPY.rateLimited(error.retryAfterSeconds);
    }
  }
  return "인증번호를 보내지 못했습니다. 잠시 후 다시 시도하거나 사무소에 문의해 주세요.";
}

type CustomerPortalProps = {
  token: string;
  /** 사무소 연락처. 이메일 인증 없이 계속할 때 직접 문의할 곳으로 안내한다. */
  contact?: string | null;
  onReuse?: (slots: ReusableSlot[]) => void;
  onApplyPreference?: (preference: CustomerPreference) => void;
};

function useCodeDispatch(token: string) {
  const scope = useGuestLinkScope();
  const queryClient = useQueryClient();
  const consent = useGuestConsentStatus(token);
  const email = findPurpose(consent.data, "CUSTOMER_EMAIL_VERIFICATION");
  const revision = JSON.stringify([
    scope,
    consent.data?.enabled,
    isEmailConsentBlocking(consent.data),
    email?.recordedAt,
  ]);
  // 탭 전환 중에는 발송 결과와 서버 대기만 유지한다. 코드 입력은 해당 화면에서만 다룬다.
  const resend = useCountdown();
  const [delivery, setDelivery] = useState<{
    revision: string;
    result: Awaited<ReturnType<typeof sendCustomerPortalCode>>;
  } | null>(null);
  if (delivery && delivery.revision !== revision) setDelivery(null);
  const send = useMutation({
    gcTime: 0,
    mutationFn: (requested: string) => {
      if (
        requested !== revision ||
        !consent.data ||
        consent.isError ||
        isEmailConsentBlocking(consent.data) ||
        queryClient.isFetching({ queryKey: consent.queryKey, exact: true }) ||
        queryClient.getQueryData(consent.queryKey) !== consent.data
      ) {
        throw new Error("이메일 인증 동의를 다시 확인해 주세요.");
      }
      return sendCustomerPortalCode(token);
    },
    // 다시 받을 수 있는 시간은 서버가 준 값만 쓴다. 없으면 대기를 걸지 않는다.
    onSuccess: (result, requested) => {
      setDelivery({ revision: requested, result });
      if (result.resendAvailableInSeconds) resend.start(result.resendAvailableInSeconds);
    },
    onError: (caught) => {
      if (caught instanceof ApiError && caught.status === 429 && caught.retryAfterSeconds) {
        resend.start(caught.retryAfterSeconds);
      }
      // 동의가 없거나 안내·기능 상태가 바뀐 경우 서버가 진실이므로 동의 상태를 다시 조회한다.
      if (
        caught instanceof ApiError &&
        ["GUEST_CONSENT_REQUIRED", "FEATURE_NOT_OPEN", "NOTICE_VERSION_CHANGED"].includes(
          caught.code,
        )
      ) {
        void queryClient.invalidateQueries({ queryKey: consent.queryKey });
      }
    },
  });

  return {
    consent,
    revision,
    resend,
    send,
    sent: delivery?.revision === revision ? delivery.result : null,
    clear: () => setDelivery(null),
  };
}
const PortalDispatch = createContext<ReturnType<typeof useCodeDispatch> | null>(null);

function PortalProvider({ token, children }: { token: string; children: ReactNode }) {
  const dispatch = useCodeDispatch(token);
  return <PortalDispatch.Provider value={dispatch}>{children}</PortalDispatch.Provider>;
}
function CustomerPortalPanel(props: CustomerPortalProps) {
  const dispatch = useContext(PortalDispatch);
  if (!dispatch) throw new Error("방문 링크 인증 상태가 없습니다.");
  return <PortalVerification key={dispatch.revision} {...props} dispatch={dispatch} />;
}
function PortalVerification({
  token,
  contact,
  onReuse,
  onApplyPreference,
  dispatch,
}: CustomerPortalProps & { dispatch: ReturnType<typeof useCodeDispatch> }) {
  const { consent, resend, send, sent, revision, clear } = dispatch;
  const queryClient = useQueryClient();
  const [code, setCode] = useState("");
  const [continuedWithout, setContinuedWithout] = useState(false);
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const scope = useGuestLinkScope();
  const portalKey = ["customer-visit-portal", scope, revision] as const;
  const consentBlocking = isEmailConsentBlocking(consent.data);
  const existing = useQuery({
    queryKey: portalKey,
    refetchOnWindowFocus: "always",
    refetchOnMount: "always",
    queryFn: ({ signal }) => fetchCustomerPortalRequests(token, signal),
    retry: false,
    gcTime: 0,
  });
  const consentKnown = consent.data !== undefined && !consent.isError && !consent.isFetching;
  const verified =
    existing.data?.verified === true &&
    !existing.isFetching &&
    !existing.isError &&
    consentKnown &&
    !consentBlocking;
  const preference = useQuery({
    queryKey: ["customer-visit-preference", scope, revision],
    refetchOnWindowFocus: "always",
    queryFn: ({ signal }) => fetchCustomerLinkPreference(token, signal),
    enabled: Boolean(onReuse) && verified,
    retry: false,
    gcTime: 0,
  });
  const availability = useLaunchAvailability();
  const emailAllowed =
    availability.data?.customerEmailVerification === true && !availability.isError;
  const loadTimes = useMutation({
    mutationFn: () => previewCustomerPortalTimes(token),
    onSuccess: (result) => {
      if (active.current) onReuse?.(result.timeSlots);
    },
  });
  const verify = useMutation({
    mutationFn: async () => {
      await verifyCustomerPortalCode(token, code);
      if (!active.current) return;
      const requests = await fetchCustomerPortalRequests(token);
      if (!active.current) return;
      const reusable =
        onReuse && requests.verified
          ? await previewCustomerPortalTimes(token).catch(() => ({ timeSlots: [] }))
          : { timeSlots: [] };
      return { requests, reusable };
    },
    onSuccess: (response) => {
      if (!active.current || !response) return;
      const { requests, reusable } = response;
      queryClient.removeQueries({
        queryKey: ["customer-visit-portal"],
        predicate: (query) => query.queryKey[1] !== scope,
      });
      queryClient.removeQueries({ queryKey: ["customer-visit-portal-index"] });
      queryClient.removeQueries({ queryKey: ["customer-portal-request"] });
      queryClient.removeQueries({ queryKey: ["customer-visit-preference"] });
      // 인증 전에 시작된 목록 응답이 이후의 확인 결과를 덮어쓰지 않게 한다.
      void queryClient.cancelQueries({ queryKey: portalKey, exact: true });
      queryClient.setQueriesData({ queryKey: portalKey, exact: true }, requests);
      if (requests.verified) onReuse?.(reusable.timeSlots);
      clear();
      setCode("");
    },
  });
  const leave = useMutation({
    mutationFn: () => logoutCustomerPortal(token),
    onSuccess: () => {
      if (!active.current) return;
      queryClient.removeQueries({ queryKey: ["customer-visit-portal"] });
      queryClient.removeQueries({ queryKey: ["customer-visit-portal-index"] });
      queryClient.removeQueries({ queryKey: ["customer-portal-request"] });
      queryClient.removeQueries({ queryKey: ["customer-visit-preference"] });
      clear();
      setCode("");
    },
  });
  // 동의 기능이 켜져 있는데 이메일 인증 동의가 유효하지 않으면 인증된 상태 화면도 보이지 않는다.
  const items = verified ? existing.data?.items : undefined;
  if (!existing.data?.available) return null;
  return (
    <div className="rounded-control border border-line bg-surface px-3.5 py-3">
      <h3 className="text-body font-semibold text-ink">내 방문 요청 확인</h3>
      <p className="mt-1 text-caption text-ink-2">
        {!items && !emailAllowed
          ? availability.isError
            ? "이메일 인증을 사용할 수 있는지 확인하지 못했습니다. 방문 가능 시간은 계속 제출할 수 있습니다."
            : availability.isPending
              ? "이메일 인증을 사용할 수 있는지 확인하고 있습니다."
              : LAUNCH_NOTICE.customerEmailVerification
          : onReuse
            ? "본인 확인을 위해 이 사무소에 등록된 이메일로 인증번호를 보냅니다. 인증하면 같은 사무소의 방문 요청과 유효한 시간을 확인할 수 있습니다. 이번 요청의 시간은 확인하고 고친 뒤 제출해 주세요."
            : "본인 확인을 위해 이 사무소에 등록된 이메일로 인증번호를 보냅니다. 인증하면 같은 사무소의 방문 요청과 확정 일정을 확인할 수 있습니다."}
      </p>
      {items ? (
        <div className="mt-3 flex flex-col items-start gap-3">
          <Link
            href="/visit/portal"
            className="block text-caption font-semibold text-primary underline clickable-link"
          >
            내 방문 요청 모아보기
          </Link>
          <ul className="space-y-1 text-caption text-ink-2" aria-label="내 방문 요청">
            {items.map((item) => (
              <li key={item.coordinationId}>
                {item.periodStartDate} ~ {item.periodEndDate} · {statusLabel(item.status)}
              </li>
            ))}
          </ul>
          {onReuse ? (
            <>
              {preference.data?.exists && !preference.isFetching && !preference.isError ? (
                <div className="space-y-2 text-caption text-ink-2">
                  <p>
                    저장한 기본 선호:{" "}
                    {preference.data.preferredWeekdays
                      .map((day) => PREFERENCE_WEEKDAYS[day]?.label)
                      .join("·") || "요일 미지정"}
                    {preference.data.preferredStartTime && preference.data.preferredEndTime
                      ? ` · ${preference.data.preferredStartTime.slice(0, 5)}~${preference.data.preferredEndTime.slice(0, 5)}`
                      : ""}
                  </p>
                  {onApplyPreference ? (
                    <Button
                      size="sm"
                      variant="outlined"
                      onClick={() => {
                        if (preference.data) onApplyPreference(preference.data);
                      }}
                    >
                      기본 선호를 이번 요청에 표시하기
                    </Button>
                  ) : null}
                </div>
              ) : null}
              <Button
                size="sm"
                variant="outlined"
                isLoading={loadTimes.isPending}
                onClick={() => loadTimes.mutate()}
              >
                유효한 이전 시간 불러오기
              </Button>
              {loadTimes.isError ? (
                <FormAlert>이전 시간을 불러오지 못했습니다. 다시 시도해 주세요.</FormAlert>
              ) : null}
            </>
          ) : null}
          <Button
            size="sm"
            variant="outlined"
            isLoading={leave.isPending}
            onClick={() => leave.mutate()}
          >
            이 기기에서 방문 요청 보기 종료
          </Button>
        </div>
      ) : emailAllowed && !consentKnown ? (
        <div className="mt-3 flex flex-col items-start gap-2">
          <p className="text-caption text-ink-2">
            {consent.isError
              ? "이메일 인증에 필요한 동의 상태를 확인하지 못했습니다. 방문 가능 시간은 계속 제출할 수 있습니다."
              : "이메일 인증에 필요한 동의 상태를 확인하고 있습니다."}
          </p>
          {consent.isError ? (
            <Button size="sm" variant="outlined" onClick={() => void consent.refetch()}>
              동의 상태 다시 확인
            </Button>
          ) : null}
        </div>
      ) : emailAllowed && consentBlocking ? (
        <div className="mt-3 flex flex-col items-start gap-2">
          <p className="text-caption text-ink-2">{GUEST_EMAIL_GATE_COPY.needConsent}</p>
          <Button size="sm" variant="outlined" disabled aria-disabled="true">
            인증번호 받기
          </Button>
          <a
            href={`#${GUEST_CONSENT_SECTION_ID}`}
            className="text-caption font-semibold text-primary underline clickable-link"
          >
            {GUEST_EMAIL_GATE_COPY.goToConsent}
          </a>
          <Button size="sm" variant="ghost" onClick={() => setContinuedWithout(true)}>
            {GUEST_EMAIL_GATE_COPY.continueWithout}
          </Button>
          {continuedWithout ? (
            <FormNotice>{GUEST_EMAIL_GATE_COPY.continued(contact ?? null)}</FormNotice>
          ) : null}
          {send.isError && send.variables === revision ? (
            <FormAlert>{describeSendError(send.error)}</FormAlert>
          ) : null}
        </div>
      ) : emailAllowed ? (
        <div className="mt-3 flex flex-col gap-2">
          <Button
            size="sm"
            variant="outlined"
            isLoading={send.isPending}
            disabled={resend.remaining > 0}
            onClick={() => send.mutate(revision)}
          >
            {resend.remaining > 0
              ? EMAIL_CODE_COPY.resendWaiting(resend.remaining)
              : sent
                ? EMAIL_CODE_COPY.resend
                : EMAIL_CODE_COPY.send}
          </Button>
          {sent ? (
            <>
              <p className="text-caption text-ink-2">
                {sent.maskedEmail}로 보낸 6자리 인증번호를 입력해 주세요.{" "}
                {EMAIL_CODE_COPY.validFor(sent.expiresInSeconds)}
                {sent.remainingSendsThisHour !== undefined
                  ? ` ${EMAIL_CODE_COPY.remainingSends(sent.remainingSendsThisHour)}`
                  : ""}
              </p>
              <label htmlFor="customer-portal-code" className="text-caption font-medium text-ink">
                인증번호
              </label>
              <input
                id="customer-portal-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={code}
                onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))}
                className="w-full rounded-control border border-line bg-white px-3.5 py-3 text-body text-ink"
              />
              <Button
                disabled={!/^\d{6}$/.test(code)}
                isLoading={verify.isPending}
                onClick={() => verify.mutate()}
              >
                내 방문 요청 확인하기
              </Button>
            </>
          ) : null}
          {send.isError && send.variables === revision ? (
            <FormAlert>{describeSendError(send.error)}</FormAlert>
          ) : null}
          {verify.isError ? (
            <FormAlert>{describeEmailCodeVerifyError(verify.error)}</FormAlert>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function TimeForm({
  token,
  portalCoordinationId,
  link,
  linkState,
}: {
  token?: string;
  portalCoordinationId?: number;
  link: CustomerLinkResponse;
  /** 링크 정보 조회의 최신성. 재조회 중이거나 재조회가 실패했으면 필수 동의 제출을 막는다. */
  linkState?: { fresh: boolean; failed: boolean };
}) {
  const queryClient = useQueryClient();
  const scope = useGuestLinkScope();
  const initial = parseSubmittedSlots(link.submittedTimeSlots);
  const dates = listWindowDates(link.candidateWindow);
  const [selected, setSelected] = useState<SelectedBlocks>(() => initialBlocks(link));
  const [activeDate, setActiveDate] = useState(() => {
    const firstSelected = dates.find((date) => (initialBlocks(link)[date]?.length ?? 0) > 0);
    const today = todayKst();
    return firstSelected ?? dates.find((date) => date >= today) ?? dates[0] ?? today;
  });
  const [errors, setErrors] = useState<string[]>([]);
  const [formError, setFormError] = useState<string>();
  const [previousLink, setPreviousLink] = useState("");
  const [reuseInputError, setReuseInputError] = useState<string>();
  const [reuseNotice, setReuseNotice] = useState<string>();
  const autoApplied = useRef(false);
  const autoRequested = useRef(false);
  const userChangedTimes = useRef(false);
  const userChangedDate = useRef(false);
  const submissionStarted = useRef(false);
  const isClosed = !acceptsCustomerResponse(link.coordinationStatus, link.linkExpiresAt);
  const isResubmit = initial.length > 0;
  // 링크 응답에 필수 동의 문구가 있을 때만 동의를 받는다(없으면 구 서버로 보고 지금 흐름 그대로).
  const consent = useRequiredConsent("customer", link.privacyNotice.consent, undefined, {
    fresh: linkState?.fresh ?? true,
    failed: linkState?.failed ?? false,
    refetch: () =>
      void queryClient.invalidateQueries({
        queryKey:
          portalCoordinationId === undefined
            ? ["visit-public", scope]
            : ["customer-portal-request", portalCoordinationId],
      }),
  });
  const portalPreference = useQuery({
    queryKey: ["customer-visit-preference"],
    queryFn: ({ signal }) => fetchCustomerPreference(signal),
    enabled: portalCoordinationId !== undefined && !isClosed,
    retry: false,
  });
  const { mutate: loadBrowserTimes } = useMutation({
    mutationFn: () => previewBrowserReusableCustomerTimes(token ?? ""),
    onSuccess: ({ timeSlots }) => {
      if (autoApplied.current || userChangedTimes.current || submissionStarted.current) return;
      autoApplied.current = true;
      const blocks = safeReusableBlocks(timeSlots);
      if (Object.keys(blocks).length === 0) return;
      setSelected((current) => {
        const merged = { ...current };
        for (const [date, minutes] of Object.entries(blocks)) {
          merged[date] = [...new Set([...(current[date] ?? []), ...minutes])].sort(
            (left, right) => left - right,
          );
        }
        return merged;
      });
      const firstReusableDate = Object.keys(blocks).sort()[0];
      if (firstReusableDate && !userChangedDate.current) setActiveDate(firstReusableDate);
      setErrors([]);
      setFormError(undefined);
      setReuseNotice(
        "이 브라우저에서 이전에 확인한 유효한 시간을 표시했습니다. 이번 요청에 맞게 확인·수정한 뒤 제출해 주세요.",
      );
    },
  });
  const { mutate: loadPortalTimes } = useMutation({
    mutationFn: () => previewCustomerPortalRequestTimes(portalCoordinationId ?? 0),
    onSuccess: ({ timeSlots }) => {
      if (autoApplied.current || userChangedTimes.current || submissionStarted.current) return;
      autoApplied.current = true;
      const blocks = safeReusableBlocks(timeSlots);
      if (Object.keys(blocks).length === 0) return;
      setSelected((current) => {
        const merged = { ...current };
        for (const [date, minutes] of Object.entries(blocks)) {
          merged[date] = [...new Set([...(current[date] ?? []), ...minutes])].sort(
            (left, right) => left - right,
          );
        }
        return merged;
      });
      const firstReusableDate = Object.keys(blocks).sort()[0];
      if (firstReusableDate && !userChangedDate.current) setActiveDate(firstReusableDate);
      setReuseNotice(
        "이전에 확인한 유효한 시간을 표시했습니다. 이번 요청에 맞게 확인·수정한 뒤 제출해 주세요.",
      );
    },
  });
  useEffect(() => {
    if (isClosed || isResubmit || autoRequested.current) return;
    autoRequested.current = true;
    if (portalCoordinationId !== undefined) loadPortalTimes();
    else if (token) loadBrowserTimes();
  }, [isClosed, isResubmit, loadBrowserTimes, loadPortalTimes, portalCoordinationId, token]);
  const reuse = useMutation({
    mutationFn: (previousToken: string) => previewReusableCustomerTimes(token ?? "", previousToken),
    onSuccess: ({ timeSlots }) => {
      const blocks = safeReusableBlocks(timeSlots);
      setSelected((current) => {
        const merged = { ...current };
        for (const [date, minutes] of Object.entries(blocks)) {
          merged[date] = [...new Set([...(current[date] ?? []), ...minutes])].sort(
            (left, right) => left - right,
          );
        }
        return merged;
      });
      const firstReusableDate = Object.keys(blocks).sort()[0];
      if (firstReusableDate) setActiveDate(firstReusableDate);
      setPreviousLink("");
      setReuseInputError(undefined);
      setErrors([]);
      setFormError(undefined);
      setReuseNotice(
        Object.keys(blocks).length > 0
          ? "표시 가능한 이전 시간을 현재 선택에 추가했습니다. 화면에서 고를 수 없는 시간은 제외될 수 있습니다. 확인·수정한 뒤 제출해 주세요."
          : "이번 방문 기간에 화면에서 재사용할 수 있는 시간이 없습니다. 새 시간을 선택해 주세요.",
      );
    },
    onError: () => {
      setPreviousLink("");
      setReuseNotice(undefined);
    },
  });
  const drafts = blocksToDrafts(selected, BLOCK_MINUTES);
  const mutation = useMutation({
    mutationFn: (request: AvailableTimesSubmitRequest) =>
      trackConsentRequest(request, () =>
        portalCoordinationId === undefined
          ? submitCustomerTimes(token ?? "", request)
          : submitCustomerPortalTimes(portalCoordinationId, request),
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey:
          portalCoordinationId === undefined
            ? ["visit-public", scope]
            : ["customer-portal-request", portalCoordinationId],
      });
      if (portalCoordinationId !== undefined)
        await queryClient.invalidateQueries({ queryKey: ["customer-visit-portal-index"] });
    },
    onError: (error) => {
      // 동의 때문에 거절되면 입력한 시간은 그대로 두고 체크를 풀며 링크 정보를 다시 받아 새 문구로 바꾼다.
      consent.recoverFrom(error);
      if (isApiCode(error, "NOTICE_VERSION_CHANGED")) {
        void queryClient.invalidateQueries({
          queryKey:
            portalCoordinationId === undefined
              ? ["visit-public", scope]
              : ["customer-portal-request", portalCoordinationId],
        });
      }
      if (
        portalCoordinationId !== undefined &&
        error instanceof ApiError &&
        [404, 410].includes(error.status)
      ) {
        void queryClient.invalidateQueries({
          queryKey: ["customer-portal-request", portalCoordinationId],
        });
        void queryClient.invalidateQueries({ queryKey: ["customer-visit-portal-index"] });
      }
    },
  });
  const isWithdrawAll = isResubmit && drafts.length === 0;

  function changeRange(date: string, start: number, end: number, isOn: boolean) {
    userChangedTimes.current = true;
    setSelected((current) => setRange(current, date, start, end, isOn));
    setErrors([]);
    setFormError(undefined);
  }

  function submit() {
    const result = validateSlots(drafts, link.candidateWindow, new Date(), isResubmit);
    setErrors(
      Object.values(result.errors).filter((message): message is string => Boolean(message)),
    );
    setFormError(result.formError);
    if (!result.formError && Object.keys(result.errors).length === 0) {
      if (!consent.canSubmit) return;
      submissionStarted.current = true;
      mutation.mutate({
        timeSlots: toSubmitSlots(drafts),
        acknowledgedNoticeVersion: link.privacyNotice.noticeVersion,
        ...consent.submitFields,
      });
    }
  }

  function loadPrevious() {
    userChangedTimes.current = true;
    const previous = previousCustomerToken(previousLink, window.location.origin);
    if (!previous || previous === token) {
      setReuseInputError("이전 방문 조율 링크를 확인해 주세요.");
      return;
    }
    setReuseInputError(undefined);
    reuse.mutate(previous);
  }

  function reuseVerifiedTimes(timeSlots: ReusableSlot[]) {
    if (submissionStarted.current) return;
    autoApplied.current = true;
    const blocks = safeReusableBlocks(timeSlots);
    setSelected((current) => {
      const merged = { ...current };
      for (const [date, minutes] of Object.entries(blocks)) {
        merged[date] = [...new Set([...(current[date] ?? []), ...minutes])].sort((a, b) => a - b);
      }
      return merged;
    });
    const firstDate = Object.keys(blocks).sort()[0];
    if (firstDate && !userChangedDate.current) setActiveDate(firstDate);
    if (firstDate)
      setReuseNotice(
        "본인 확인이 완료됐습니다. 유효한 이전 시간을 확인하고 이번 요청에 제출해 주세요.",
      );
  }

  function isPast(date: string, minutes: number): boolean {
    const hour = String(Math.floor(minutes / 60)).padStart(2, "0");
    const minute = String(minutes % 60).padStart(2, "0");
    return Date.parse(toKstIso(date, `${hour}:${minute}`)) <= Date.now();
  }

  function applyPreference(preference: CustomerPreference) {
    const hasTime = Boolean(preference.preferredStartTime && preference.preferredEndTime);
    const start = hasTime
      ? Number((preference.preferredStartTime ?? "00:00").slice(0, 2)) * 60 +
        Number((preference.preferredStartTime ?? "00:00").slice(3, 5))
      : 0;
    const end = hasTime
      ? Number((preference.preferredEndTime ?? "24:00").slice(0, 2)) * 60 +
        Number((preference.preferredEndTime ?? "24:00").slice(3, 5))
      : 24 * 60;
    const weekdays = new Set(
      preference.preferredWeekdays.map((day) => PREFERENCE_WEEKDAYS[day]?.index),
    );
    const matching =
      weekdays.size > 0
        ? dates
            .filter(
              (date) =>
                date >= todayKst() && weekdays.has(new Date(`${date}T00:00:00Z`).getUTCDay()),
            )
            .slice(0, 7)
        : [activeDate];
    if (!hasTime) {
      userChangedTimes.current = true;
      userChangedDate.current = true;
      autoApplied.current = true;
      const firstDate = matching[0];
      if (firstDate) setActiveDate(firstDate);
      setReuseNotice(
        firstDate
          ? "선호 요일에 맞는 날짜를 표시했습니다. 실제 가능한 시간을 선택하고 이번 요청을 제출해 주세요."
          : "이번 요청 기간에는 선호 요일이 없습니다. 가능한 날짜와 시간을 직접 선택해 주세요.",
      );
      return;
    }
    const blocks: SelectedBlocks = {};
    for (const date of matching) {
      // 고를 때 30분 칩이 이미 지났으면 그 칩의 시간은 넣지 않는다. 제출 전에 지나 거절되는 일을 줄인다.
      const available = slotStartTimes(BLOCK_MINUTES).filter(
        (minute) =>
          minute >= start &&
          minute + BLOCK_MINUTES <= end &&
          !isPast(date, minute - (minute % SLOT_MINUTES)),
      );
      if (available.length > 0) blocks[date] = available;
    }
    if (Object.keys(blocks).length === 0) {
      setReuseNotice(
        "이번 요청 기간에 기본 선호와 맞는 시간이 없습니다. 가능한 시간을 직접 선택해 주세요.",
      );
      return;
    }
    userChangedTimes.current = true;
    autoApplied.current = true;
    setSelected((current) => {
      const merged = { ...current };
      for (const [date, minutes] of Object.entries(blocks)) {
        merged[date] = [...new Set([...(current[date] ?? []), ...minutes])].sort(
          (left, right) => left - right,
        );
      }
      return merged;
    });
    const firstDate = Object.keys(blocks).sort()[0];
    if (firstDate && !userChangedDate.current) setActiveDate(firstDate);
    setReuseNotice(
      weekdays.size > 0
        ? "기본 선호에 맞는 가까운 날짜 최대 7개의 시간을 표시했습니다. 실제 가능 여부를 확인·수정한 뒤 제출해 주세요."
        : "현재 선택한 날짜에 기본 선호 시간을 표시했습니다. 실제 가능 여부를 확인·수정한 뒤 제출해 주세요.",
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {!isClosed && portalCoordinationId !== undefined && portalPreference.data?.exists ? (
        <section className={cn(SURFACE_CARD, "space-y-2")} aria-label="저장한 기본 방문 선호">
          <p className="text-body font-semibold text-ink">저장한 기본 방문 선호</p>
          <p className="text-caption text-ink-2">
            이번 요청의 실제 가능 시간은 직접 확인해야 합니다. 기존 선호는 자동 제출되지 않습니다.
          </p>
          <Button
            variant="outlined"
            size="sm"
            onClick={() => applyPreference(portalPreference.data)}
          >
            기본 선호를 이번 요청에 표시하기
          </Button>
        </section>
      ) : null}
      {!isClosed && isResubmit && token ? (
        <CustomerPortalPanel
          token={token}
          contact={link.officeContactPhone}
          onReuse={reuseVerifiedTimes}
          onApplyPreference={applyPreference}
        />
      ) : null}
      {!isClosed && !isResubmit && token ? (
        <section
          aria-labelledby="reuse-time-title"
          className={cn(SURFACE_CARD, "flex flex-col gap-3")}
        >
          <h2 id="reuse-time-title" className="text-body font-semibold text-ink">
            이전 시간 불러오기
          </h2>
          <CustomerPortalPanel
            token={token}
            contact={link.officeContactPhone}
            onReuse={reuseVerifiedTimes}
            onApplyPreference={applyPreference}
          />
          <p className="text-caption text-ink-2">
            같은 사무소에서 받은 이전 방문 링크가 아직 열려 있다면, 유효한 시간만 추가할 수
            있습니다. 이번 요청에 제출하기 전에 확인·수정해 주세요.
          </p>
          <label htmlFor="previous-visit-link" className="text-caption font-medium text-ink">
            이전 방문 조율 링크
          </label>
          <input
            id="previous-visit-link"
            type="password"
            autoComplete="off"
            value={previousLink}
            onChange={(event) => setPreviousLink(event.target.value)}
            className="w-full rounded-control border border-line bg-white px-3.5 py-3 text-body text-ink"
            placeholder="이전 링크 붙여넣기"
          />
          <Button
            disabled={!previousLink.trim()}
            isLoading={reuse.isPending}
            onClick={loadPrevious}
          >
            시간 불러오기
          </Button>
          {reuseInputError ? <FormAlert>{reuseInputError}</FormAlert> : null}
          {reuse.isError ? (
            <FormAlert>
              {isApiCode(reuse.error, "PUBLIC_LINK_EXPIRED")
                ? "현재 또는 이전 링크가 만료됐습니다. 지금 링크도 마감됐다면 사무소에 문의해 주세요."
                : describeVisitError(
                    reuse.error,
                    "이전 링크를 확인할 수 없습니다. 새 시간을 선택해 주세요.",
                  )}
            </FormAlert>
          ) : null}
          {reuseNotice ? <FormNotice>{reuseNotice}</FormNotice> : null}
        </section>
      ) : null}
      <section
        aria-labelledby="customer-time-title"
        className={cn(SURFACE_CARD, "flex flex-col gap-3")}
      >
        <h2 id="customer-time-title" className="text-body font-semibold text-ink">
          가능한 시간 선택
        </h2>
        <CustomerTimeSelect
          dates={dates}
          activeDate={activeDate}
          onActiveDateChange={(date) => {
            userChangedDate.current = true;
            setActiveDate(date);
          }}
          selected={selected}
          onChange={changeRange}
          isPast={isPast}
          isDisabled={isClosed}
          drafts={drafts}
        />
      </section>
      {errors.map((message) => (
        <FormAlert key={message}>{message}</FormAlert>
      ))}
      {formError ? <FormAlert>{formError}</FormAlert> : null}
      {portalCoordinationId !== undefined && reuseNotice ? (
        <FormNotice>{reuseNotice}</FormNotice>
      ) : null}
      {mutation.isError && !consent.handles(mutation.error) ? (
        <FormAlert>
          {isApiCode(mutation.error, "NOTICE_VERSION_CHANGED")
            ? LINK_COMMON_COPY.noticeChanged
            : describeVisitError(mutation.error, "시간을 제출하지 못했습니다. 다시 시도해 주세요.")}
        </FormAlert>
      ) : null}
      {mutation.isSuccess ? (
        <FormNotice>
          {mutation.variables.timeSlots.length === 0
            ? "제출한 시간을 모두 취소했습니다."
            : "가능한 시간을 제출했습니다."}
        </FormNotice>
      ) : null}
      {isClosed ? <FormNotice>지금은 가능한 시간을 제출하거나 고칠 수 없습니다.</FormNotice> : null}
      {isWithdrawAll && !isClosed ? (
        <FormNotice>
          시간을 모두 해제하고 제출하면 앞서 보낸 가능한 시간이 모두 취소됩니다.
        </FormNotice>
      ) : null}
      <p className="text-caption text-muted">
        키보드의 Tab과 방향키로도 시간을 고를 수 있습니다. 마감 전에는 제출한 시간을 다시 고칠 수
        있습니다.
      </p>
      {isClosed ? null : (
        <RequiredConsentBox
          consent={consent}
          rightsAction={
            token ? (
              <LinkRightsAction
                rightsTarget={{
                  kind: "CUSTOMER",
                  token,
                  noticeVersion: link.privacyNotice.noticeVersion,
                }}
                officeName={link.officeName}
                officeContactPhone={link.officeContactPhone}
                retentionDays={link.privacyNotice.retentionDays}
                noticeVersion={link.privacyNotice.noticeVersion}
              />
            ) : undefined
          }
          rightsFallback={
            link.officeContactPhone.trim() ? (
              <OfficePhoneLink phone={link.officeContactPhone} label="사무소에 전화해 요청하기" />
            ) : null
          }
        />
      )}
      <div className="sticky bottom-0 -mx-4 flex flex-col gap-2 border-t border-line bg-white px-5 pb-6 pt-3.5 sm:-mx-6">
        {/* 동의 체크가 생기면 "안내를 확인한 것으로 처리" 문구는 동의와 겹치고 어긋나므로 두지 않는다. */}
        {consent.phase !== "absent" || usesNotice11(link.privacyNotice.noticeVersion) ? null : (
          <p className="text-center text-caption text-ink-2">{LINK_COMMON_COPY.aboveSubmit}</p>
        )}
        <p className="text-center text-caption text-ink-2">
          {portalCoordinationId === undefined ? "링크 만료" : "응답 마감"}{" "}
          {formatSeoulDateTime(link.linkExpiresAt)}
        </p>
        <Button
          fullWidth
          isLoading={mutation.isPending}
          disabled={isClosed || !consent.canSubmit}
          onClick={submit}
        >
          {isWithdrawAll
            ? "제출한 시간 모두 취소"
            : isResubmit
              ? "가능한 시간 수정 제출"
              : "가능한 시간 제출"}
        </Button>
      </div>
    </div>
  );
}

function InfoCell({ label, value, isAlert }: { label: string; value: string; isAlert?: boolean }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-0.5 rounded-control border border-line bg-white px-3.5 py-3">
      <span className="text-caption text-ink-2">{label}</span>
      <span className={cn("text-caption font-semibold", isAlert ? "text-danger" : "text-ink")}>
        {value}
      </span>
    </div>
  );
}

export function CandidateSummary({ link }: { link: PublicVisitLinkResponse }) {
  const [isExpanded, setIsExpanded] = useState(false);
  const properties = link.candidateProperties ?? [];
  const visible = isExpanded ? properties : properties.slice(0, 3);
  const hiddenCount = properties.length - visible.length;
  return (
    <section
      aria-labelledby="customer-properties-title"
      className={cn(SURFACE_CARD, "flex flex-col gap-3")}
    >
      <div className="flex items-center justify-between">
        <h2 id="customer-properties-title" className="text-body font-semibold text-ink">
          보러 갈 매물
        </h2>
        <span className="text-caption font-bold text-primary">{properties.length}개</span>
      </div>
      <ol className="flex flex-col">
        {visible.map((entry, index) => (
          <li
            key={entry.candidatePropertyId}
            className="flex items-center gap-2.5 border-t border-line py-2.5 first:border-t-0"
          >
            <span
              aria-hidden="true"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-small bg-primary-soft text-caption font-semibold text-primary"
            >
              {index + 1}
            </span>
            <span className="flex min-w-0 flex-col">
              <span
                className="truncate-text text-caption font-semibold text-ink"
                title={entry.displayName}
              >
                {entry.displayName}
              </span>
              <span className="truncate-text text-caption text-ink-2" title={entry.district}>
                {entry.district}
              </span>
            </span>
          </li>
        ))}
      </ol>
      {hiddenCount > 0 || isExpanded ? (
        <button
          type="button"
          aria-expanded={isExpanded}
          onClick={() => setIsExpanded((current) => !current)}
          className="self-start text-caption font-semibold text-primary underline-offset-4 clickable-link"
        >
          {isExpanded ? "접기" : `${hiddenCount}개 더 보기`}
        </button>
      ) : null}
      <p className="text-caption text-ink-2">
        방문 전에는 정확한 주소를 알려드리지 않습니다. 확정되면 일정에서 확인할 수 있습니다.
      </p>
    </section>
  );
}

function isNextOnAnotherDay(
  item: PublicConfirmedVisitResponse["items"][number],
  next: PublicConfirmedVisitResponse["items"][number] | undefined,
): boolean {
  return (
    next !== undefined &&
    kstParts(item.scheduledEndAt).date !== kstParts(next.scheduledStartAt).date
  );
}

function ConfirmedView({
  data,
  contact,
  isPartial,
}: {
  data: PublicConfirmedVisitResponse;
  contact: string;
  isPartial: boolean;
}) {
  const isValid = data.state === "VALID";
  return (
    <div className="flex flex-col gap-4">
      <p className="flex items-center gap-2">
        <Badge tone={isValid && isPartial ? "blue" : PUBLIC_VISIT_STATE_TONE[data.state]}>
          {isValid && isPartial ? "일부 확정" : PUBLIC_VISIT_STATE_LABEL[data.state]}
        </Badge>
      </p>
      <ManagerLine name={data.managerDisplayName} role={data.managerLegalRole} />
      {isValid ? (
        <ol className="flex flex-col gap-3">
          {data.items.map((item, index) => (
            <li
              key={item.sortOrder}
              className="flex flex-col gap-1 rounded-control border border-line p-3"
            >
              <span className="text-body font-semibold text-ink">
                {item.sortOrder}. {item.propertyAddress}
              </span>
              <span className="text-caption text-ink-2">
                {formatSeoulDateTime(item.scheduledStartAt)} ~{" "}
                {formatSeoulDateTime(item.scheduledEndAt)}
              </span>
              {item.travelDurationMinutes !== null &&
              data.items[index + 1]?.sortOrder === item.sortOrder + 1 &&
              !isNextOnAnotherDay(item, data.items[index + 1]) ? (
                <span className="text-caption text-ink-2">
                  다음 방문까지 이동 {item.travelDurationMinutes}분
                </span>
              ) : null}
            </li>
          ))}
        </ol>
      ) : (
        <EmptyState
          title="일정을 표시할 수 없습니다"
          description="일정이 취소되었거나 다시 조율 중입니다. 사무소에 문의해 다시 확인해 주세요."
        />
      )}
      <p className="text-caption text-ink-2">
        문의 <OfficePhoneLink phone={contact} />
      </p>
      <p className="text-caption text-ink-2">
        확정 일정은 마지막 방문의 예정 종료 시각부터 24시간까지만 볼 수 있습니다.
      </p>
    </div>
  );
}

function ConfirmedTab({
  token,
  contact,
  isPartial,
}: {
  token: string;
  contact: string;
  isPartial: boolean;
}) {
  const scope = useGuestLinkScope();
  const query = useQuery({
    queryKey: ["visit-public", scope, "confirmed"],
    queryFn: ({ signal }) => fetchCustomerConfirmed(token, signal),
    retry: false,
    gcTime: 0,
  });
  if (query.isPending) return <PageSkeleton />;
  if (query.isError) {
    if (query.error instanceof ApiError && [404, 410].includes(query.error.status)) {
      return (
        <EmptyState
          title="확정된 일정이 아직 없습니다"
          description="일정이 확정되었거나 열람 기한이 지났다면 사무소에 문의해 주세요."
        />
      );
    }
    return (
      <ErrorScreen
        kind={toErrorScreenKind(query.error)}
        error={query.error}
        onRetry={() => void query.refetch()}
      />
    );
  }
  return <ConfirmedView data={query.data} contact={contact} isPartial={isPartial} />;
}

export function CustomerLinkScreen({ token }: { token: string | undefined }) {
  const normalized = normalizeLinkToken(token);
  if (normalized === null) return <LinkProblem />;
  return <CustomerLinkSession key={normalized} token={normalized} />;
}

function CustomerLinkSession({ token }: { token: string }) {
  const scope = useId();
  return (
    <GuestLinkScope.Provider value={scope}>
      <CustomerLinkContent token={token} />
    </GuestLinkScope.Provider>
  );
}

function CustomerLinkContent({ token: normalized }: { token: string }) {
  const scope = useGuestLinkScope();
  const [pickedTab, setTab] = useState<string>();
  const query = useQuery({
    queryKey: ["visit-public", scope],
    queryFn: ({ signal }) => fetchCustomerLink(normalized, signal),
    retry: false,
    gcTime: 0,
  });
  if (query.isPending) return <PageSkeleton />;
  if ((query.isError && !keepsFormOnRefetchError(query)) || query.data === undefined) {
    const error = query.error;
    if (isApiCode(error, "PUBLIC_LINK_EXPIRED")) {
      return <LinkProblem token={normalized} isExpired />;
    }
    if (error instanceof ApiError && error.status === 404) return <LinkProblem />;
    return (
      <ErrorScreen
        kind={toErrorScreenKind(error)}
        error={error}

        onRetry={() => void query.refetch()}
      />
    );
  }
  const link = query.data;
  const linkState = queryFreshness(query);
  const isConfirmed = link.coordinationStatus === "CONFIRMED";
  const isArranging =
    !isConfirmed && !acceptsCustomerResponse(link.coordinationStatus, link.linkExpiresAt);
  const tab = pickedTab ?? (isConfirmed || isArranging ? "confirmed" : "times");
  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-col gap-4">
        <h1 className="text-h1 font-bold text-ink">
          {isConfirmed
            ? "방문 일정이 확정되었습니다"
            : isArranging
              ? "방문 일정을 조율하고 있습니다"
              : "방문 가능한 시간을 알려 주세요"}
        </h1>
        <p className="text-body text-ink-2">
          {isConfirmed
            ? "확정 일정과 제출한 가능 시간은 각 탭에서 확인할 수 있습니다. 시간 변경은 사무소에 문의해 주세요."
            : isArranging
              ? "승인 후 방문 일정이 확정됩니다. 시간 변경은 사무소에 문의해 주세요."
              : "방문할 수 있는 시간을 모두 골라 주세요. 담당자가 일정을 확인해 안내합니다."}
        </p>
      </header>
      <section aria-label="안내 사무소" className={cn(SURFACE_CARD, "flex flex-col gap-3")}>
        <div className="flex items-center gap-2.5">
          <span
            aria-hidden="true"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary"
          >
            <svg
              viewBox="0 0 24 24"
              width="20"
              height="20"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M3 21h18M5 21V8l7-5 7 5v13M9 21v-6h6v6" />
            </svg>
          </span>
          <p className="text-body font-semibold text-ink">{link.officeName}</p>
        </div>
        <div className="flex flex-col">
          <ManagerLine name={link.managerDisplayName} role={link.managerLegalRole} />
        </div>
        <p className="text-caption text-ink-2">
          문의 <OfficePhoneLink phone={link.officeContactPhone} />
        </p>
      </section>
      <div className="flex gap-2">
        <InfoCell
          label="방문 가능 기간"
          value={`${shortDate(link.candidateWindow.startDate)} ~ ${shortDate(link.candidateWindow.endDate)}`}
        />
        <InfoCell label="응답 마감" value={formatSeoulDateTime(link.linkExpiresAt)} isAlert />
      </div>
      <CandidateSummary link={link} />
      <CustomerLinkPrivacyNotice
        officeName={link.officeName}
        officeContactPhone={link.officeContactPhone}
        retentionDays={link.privacyNotice.retentionDays}
        noticeVersion={link.privacyNotice.noticeVersion}
      />
      <PortalProvider token={normalized}>
        <Tabs
          label="방문 안내"
          activeKey={tab}
          onActiveKeyChange={setTab}
          items={[
            {
              key: "times",
              label: "가능한 시간",
              panel: <TimeForm token={normalized} link={link} linkState={linkState} />,
            },
            {
              key: "confirmed",
              label: "확정 일정",
              panel: (
                <ConfirmedTab
                  token={normalized}
                  contact={link.officeContactPhone}
                  isPartial={!isConfirmed}
                />
              ),
            },
          ]}
        />
        {isConfirmed || isArranging ? (
          <CustomerPortalPanel token={normalized} contact={link.officeContactPhone} />
        ) : null}
      </PortalProvider>
      <GuestConsentSection
        token={normalized}
        requiredConsentActive={Boolean(link.privacyNotice.consent)}
      />
      <LinkCommonNotices
        audience="customer"
        rightsTarget={{
          kind: "CUSTOMER",
          token: normalized,
          noticeVersion: link.privacyNotice.noticeVersion,
        }}
        officeName={link.officeName}
        officeContactPhone={link.officeContactPhone}
        retentionDays={link.privacyNotice.retentionDays}
      />
    </div>
  );
}
