"use client";
import { useCanOfferWebPurchase } from "@/shared/lib/native-app";

import { CardRegistrationNotice } from "./card-registration-notice";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { ApiNetworkError } from "@/shared/api/api-error";
import {
  isCardRegistrationCanceled,
  tossRegistrationError,
} from "../model/card-registration-error";
import { ApiError } from "@/shared/api/client";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { MutedNote, TextLink } from "@/shared/components/feedback/page-parts";
import { QueryGate } from "@/shared/components/feedback/query-gate";
import { PageSkeleton } from "@/shared/components/feedback/skeleton";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { Checkbox } from "@/shared/components/ui/select-field";
import { ConfirmDialog } from "@/shared/components/ui/modal";
import { PageHeader } from "@/shared/components/ui/page-header";
import { formatSeoulDate } from "@/shared/lib/format";
import type { SubscriptionCurrent } from "../api/wire";
import { deleteBillingKey, openBillingKeySession, registerBillingKey } from "../api/billing.api";
import {
  billingKeys,
  firstBillingOf,
  hasStartedPaying,
  useCardNotice,
  useSubscription,
} from "../hooks/billing-queries";
import { PaymentWidgetUnavailableError, tossBillingAuthLauncher } from "../lib/payment-widget";
import type { BillingAuthLauncher } from "../lib/payment-widget";
import { cardLabel, currentCardSentence } from "../model/card-issuer";
import { isPaymentResultUnknown } from "../model/launch-paid-promotion-copy";
import { CARD_NOTICE_COPY } from "../model/legal-copy";
import {
  COPY,
  cardRegistrationClosedCopy,
  describeBillingError,
  describeWrongSubscription,
} from "../model/messages";
import { CommerceNotice, SellerNotice } from "./commerce-notice";
import { ReadinessNextStep } from "./readiness-next-step";
import { OtherOfficeNotice, useIsOtherOffice } from "./subscription-office";
import { breakSentences } from "@/shared/lib/sentences";

export const CARD_RESULT_PATH = "/billing/card/result";

const CARD_REMOVE_WARNING_STATUSES = [
  "ACTIVE",
  "PRE_PAYMENT",
  "PAST_DUE_GRACE",
  "PAST_DUE_RESTRICTED",
];
const CARD_REMOVE_MESSAGE =
  "등록된 카드를 해제하시겠습니까? 해제해도 이미 결제된 내역은 그대로 남습니다.";
const CARD_REMOVE_WARNING =
  "등록된 카드를 해제하면 다음 결제부터 자동결제가 되지 않아 이용이 중단될 수 있습니다. 해제하지 않고 다른 카드로 교체하는 것을 권합니다. 이미 결제된 내역은 그대로 남습니다.";

function firstBillingText(subscription: SubscriptionCurrent) {
  if (subscription.cancellationEffectiveAt) return null;
  const at = firstBillingOf(subscription.firstBillingScheduledAt, subscription.status);
  return at ? formatSeoulDate(at) : null;
}

function CardView({
  subscription,
  launcher,
}: {
  subscription: SubscriptionCurrent;
  launcher: BillingAuthLauncher;
}) {
  const queryClient = useQueryClient();
  const purchase = useCanOfferWebPurchase();
  const notice = useCardNotice();
  const [accepted, setAccepted] = useState<{ version: string; updatedAt: number }>();
  const [removing, setRemoving] = useState(false);
  const [registrationRejected, setRegistrationRejected] = useState(false);
  const { cardRegistrationAvailable, cardRegistrationBlockedReason } = subscription.readiness;
  const registrationClosed = registrationRejected || cardRegistrationAvailable === false;
  const [error, setError] = useState<string>();
  const [info, setInfo] = useState<string>();
  const date = firstBillingText(subscription);
  const card = subscription.paymentMethod;
  const noticeItem = notice.data?.items[0];
  const activeVersion =
    notice.isSuccess && notice.fetchStatus === "idle" ? noticeItem?.version : undefined;
  const confirmed =
    !!activeVersion &&
    accepted?.version === activeVersion &&
    accepted.updatedAt === notice.dataUpdatedAt;
  const isBusyInvoice =
    subscription.latestInvoice?.status === "PROCESSING" ||
    subscription.latestInvoice?.status === "VERIFYING";

  const opening = useRef(false);
  const open = useMutation({
    retry: false,
    mutationFn: async (acceptedVersion: string) => {
      const session = await openBillingKeySession();
      // 키는 세션 뒤에 확인한다. live 환경에서 서버 공개 키가 없으면 준비 중 안내로 돌아간다.
      if (!launcher.isConfigured(session.clientKey)) throw new PaymentWidgetUnavailableError();
      const origin = window.location.origin;
      const version = encodeURIComponent(acceptedVersion);
      await launcher.requestBillingAuth({
        customerKey: session.customerKey,
        clientKey: session.clientKey,
        successUrl: `${origin}${CARD_RESULT_PATH}?v=${version}`,
        failUrl: `${origin}${CARD_RESULT_PATH}`,
      });
    },
    onError: (caught) => {
      setInfo(undefined);
      const code =
        typeof caught === "object" && caught !== null && "code" in caught ? caught.code : undefined;
      if (isCardRegistrationCanceled(code)) {
        setError(undefined);
        setInfo(COPY.regCanceled);
        return;
      }
      if (caught instanceof PaymentWidgetUnavailableError) {
        setError(
          caught.reason === "sdk"
            ? "토스 카드 등록창을 불러오지 못했습니다. 인터넷 연결을 확인해 주세요. 계속되면 사이로 고객지원에 문의해 주세요."
            : COPY.regPreparing,
        );
        return;
      }
      if (!(caught instanceof ApiError) && !(caught instanceof ApiNetworkError)) {
        setError(tossRegistrationError(code));
        return;
      }
      // 이 단계는 카드 등록창을 열기 전이라 아직 카드가 등록되거나 결제되지 않았다. 등록 결과를 받는 단계의 오류와 문구가 다르다.
      if (caught instanceof ApiError && caught.code === "FEATURE_NOT_OPEN") {
        setRegistrationRejected(true);
        setAccepted(undefined);
        return;
      }
      if (caught instanceof ApiError && caught.code === "PAYMENT_SYSTEM_UNAVAILABLE") {
        setError(
          "지금 결제 시스템이 응답하지 못해 카드 등록창을 열지 못했습니다. 아직 카드는 등록되지 않았으니 잠시 뒤에 다시 시도해 주세요.",
        );
        return;
      }
      setError(
        describeBillingError(
          caught,
          "카드 등록 준비 중 문제가 생겼습니다. 잠시 후 다시 시도해 주세요. 이번 등록으로 결제된 금액은 없습니다.",
        ),
      );
    },
    onSettled: () => {
      opening.current = false;
    },
  });

  // 열려 있지 않다는 답을 받은 뒤 운영자가 사무소를 개방하면 화면을 나갔다 오지 않아도 다시 시도할 수 있어야 한다.
  const recheck = useMutation({
    mutationFn: () =>
      queryClient.refetchQueries({ queryKey: billingKeys.subscription }, { throwOnError: true }),
    onSuccess: () => {
      setRegistrationRejected(false);
      setError(undefined);
    },
    // 확인하지 못했으면 닫힌 것으로 두고 다시 확인할 단추만 남긴다.
    onError: (caught) => {
      setError(
        describeBillingError(
          caught,
          "카드 등록 가능 여부를 확인하지 못했습니다. 잠시 뒤에 다시 확인해 주세요.",
        ),
      );
    },
  });

  const remove = useMutation({
    mutationFn: () => deleteBillingKey(subscription.subscriptionId),
    onSuccess: async () => {
      setRemoving(false);
      setError(undefined);
      setInfo("등록된 카드를 해제했습니다.");
      await queryClient.invalidateQueries({ queryKey: billingKeys.subscription });
    },
    onError: (caught) => {
      setRemoving(false);
      setInfo(undefined);
      const wrong = describeWrongSubscription(caught);
      if (wrong) {
        setError(wrong);
        void queryClient.invalidateQueries({ queryKey: billingKeys.subscription });
        return;
      }
      setError(
        describeBillingError(caught, "카드를 해제하지 못했습니다. 잠시 뒤에 다시 시도해 주세요."),
      );
    },
  });

  return (
    <div className="flex flex-col gap-6">
      <Card title="등록된 카드">
        {card ? (
          <div className="flex flex-col gap-3">
            <p className="text-body text-ink">{cardLabel(card.cardIssuer, card.cardLast4)}</p>
            {isBusyInvoice ? (
              <MutedNote>
                확인 중인 결제가 있습니다. 카드를 바꿔도 이미 보낸 결제는 취소되지 않습니다. 결과는
                결제 내역에서 확인해 주세요.
              </MutedNote>
            ) : null}
            <div>
              <Button variant="ghost" onClick={() => setRemoving(true)}>
                카드 해제
              </Button>
            </div>
          </div>
        ) : (
          <p className="text-body text-ink-2">등록된 카드가 없습니다.</p>
        )}
      </Card>
      {!purchase && error && <FormAlert>{error}</FormAlert>}
      {!purchase && info && <FormNotice>{info}</FormNotice>}
      {purchase && (
        <>
          <Card title={card ? "다른 카드로 교체" : "카드 등록"}>
            <p className="mb-4 text-body text-ink">
              {date
                ? COPY.regTopWithDate(date)
                : hasStartedPaying(subscription.status)
                  ? COPY.regTopStarted
                  : COPY.regTop}
            </p>
            <CardRegistrationNotice />
            {registrationClosed ? (
              <FormAlert>
                {cardRegistrationClosedCopy(
                  registrationRejected ? "FEATURE_NOT_OPEN" : cardRegistrationBlockedReason,
                )}{" "}
                <TextLink href="/support">고객지원에 이용 가능 시점 문의하기</TextLink>
              </FormAlert>
            ) : cardRegistrationAvailable === true ? (
              <p className="mb-4 text-caption leading-6 text-ink-2">
                이 사무소는 카드 등록이 가능합니다. 안내를 확인하고 대표 본인 확인을 진행해 주세요.
              </p>
            ) : (
              <p className="mb-4 text-caption leading-6 text-ink-2">
                지금은 카드 등록 가능 여부를 미리 확인할 수 없습니다. 등록을 요청하면 대표 본인 확인
                후 사무소별 이용 가능 여부를 확인합니다. 등록창이 열리지 않으면 구독 현황을
                확인하거나 고객지원에 문의해 주세요.
              </p>
            )}
            {registrationClosed ? (
              <div className="my-4">
                <Button
                  variant="outlined"
                  size="sm"
                  isLoading={recheck.isPending}
                  onClick={() => recheck.mutate()}
                >
                  카드 등록 가능 여부 다시 확인
                </Button>
              </div>
            ) : null}
            {notice.isError ? (
              <FormAlert>
                카드 등록 안내를 불러오지 못했습니다. 잠시 뒤에 다시 시도해 주세요.
              </FormAlert>
            ) : null}
            {notice.isSuccess && !noticeItem ? (
              <FormAlert>
                시행 중인 카드 등록 안내가 없어 지금은 카드를 등록할 수 없습니다.
              </FormAlert>
            ) : null}
            <div className="mb-4 rounded-control bg-surface px-4 py-4">
              <p className="whitespace-pre-line text-caption text-ink-2">
                {breakSentences(CARD_NOTICE_COPY.body)}
              </p>
            </div>
            <Checkbox
              disabled={!activeVersion || registrationClosed || open.isPending}
              checked={confirmed}
              onCheckedChange={(checked) => {
                setAccepted(
                  checked && activeVersion
                    ? { version: activeVersion, updatedAt: notice.dataUpdatedAt }
                    : undefined,
                );
                setError(undefined);
              }}
              label={CARD_NOTICE_COPY.checkLabel}
              requirement="required"
            />
            {error ? <FormAlert>{error}</FormAlert> : null}
            {info ? <FormNotice>{info}</FormNotice> : null}
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <Button
                isLoading={open.isPending}
                disabled={!activeVersion || registrationClosed}
                onClick={() => {
                  if (!activeVersion || registrationClosed) return;
                  setInfo(undefined);
                  if (!confirmed) {
                    setError(CARD_NOTICE_COPY.uncheckedError);
                    return;
                  }
                  setError(undefined);
                  if (opening.current) return;
                  opening.current = true;
                  open.mutate(activeVersion);
                }}
              >
                카드 등록
              </Button>
              <TextLink href="/billing">구독 현황으로</TextLink>
            </div>
          </Card>
          <CommerceNotice />
          <SellerNotice />
        </>
      )}
      <ConfirmDialog
        isOpen={removing}
        title="카드 해제"
        message={
          CARD_REMOVE_WARNING_STATUSES.includes(subscription.status)
            ? CARD_REMOVE_WARNING
            : CARD_REMOVE_MESSAGE
        }
        confirmLabel="해제"
        isPending={remove.isPending}
        onConfirm={() => remove.mutate()}
        onCancel={() => setRemoving(false)}
      />
    </div>
  );
}

export function CardScreen({
  launcher = tossBillingAuthLauncher,
}: {
  launcher?: BillingAuthLauncher;
}) {
  const query = useSubscription();
  const purchase = useCanOfferWebPurchase();
  const isOtherOffice = useIsOtherOffice(query.data);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={purchase ? "카드 등록" : "카드 관리"}
        description={
          purchase
            ? "자동결제에 쓸 카드를 등록합니다. 등록은 결제 준비이며 청구가 아닙니다."
            : "등록된 카드를 확인하거나 해제할 수 있습니다."
        }
      />
      {isOtherOffice ? (
        <OtherOfficeNotice />
      ) : (
        <QueryGate query={query} loadingLabel="결제수단을 불러오는 중입니다.">
          {(subscription) => <CardView subscription={subscription} launcher={launcher} />}
        </QueryGate>
      )}
    </div>
  );
}

export type CardResultParams = {
  authKey?: string | null;
  customerKey?: string | null;
  version?: string | null;
  failCode?: string | null;
  checkingRegistration?: boolean;
  failedCallback?: boolean;
};

export function CardResultScreen({
  authKey,
  customerKey,
  version,
  failCode,
  checkingRegistration,
  failedCallback,
}: CardResultParams) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const started = useRef(false);
  const register = useMutation({
    // 카드 등록은 같은 요청을 알아보는 키가 없다. 자동으로 다시 보내지 않고 응답이 유실되면 현재 카드 상태를 먼저 확인하게 한다.
    retry: false,
    mutationFn: () =>
      registerBillingKey({
        authKey: authKey ?? "",
        customerKey: customerKey ?? "",
        cardNoticeVersion: version ?? "",
      }),
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({ queryKey: billingKeys.subscription });
      if (result.registered) router.replace(CARD_RESULT_PATH);
    },
    onError: (error) => {
      if (!isPaymentResultUnknown(error)) return;
      router.replace(`${CARD_RESULT_PATH}?status=checking`);
      void queryClient.invalidateQueries({ queryKey: billingKeys.subscription });
    },
  });
  const hasParams = Boolean(authKey && customerKey && version) && !failCode && !failedCallback;
  const hasCallbackParams = [authKey, customerKey, version].some(
    (value) => typeof value === "string",
  );
  const subscription = useSubscription();
  const isOtherOffice = useIsOtherOffice(subscription.data);
  const current = isOtherOffice ? undefined : subscription.data;
  const card = current?.paymentMethod;

  useEffect(() => {
    if (started.current || !(hasParams || failCode || failedCallback || hasCallbackParams)) return;
    started.current = true;
    if (hasParams) {
      window.history.replaceState(null, "", CARD_RESULT_PATH + "?status=checking");
      register.mutate();
    } else {
      window.history.replaceState(null, "", CARD_RESULT_PATH);
    }
  }, [hasParams, failCode, failedCallback, hasCallbackParams, register]);

  const unknownResult =
    register.isError &&
    (register.error instanceof ApiNetworkError ||
      (register.error instanceof ApiError &&
        (register.error.status === 408 || register.error.status >= 500)));
  useEffect(() => {
    if (unknownResult) void queryClient.invalidateQueries({ queryKey: billingKeys.subscription });
  }, [unknownResult, queryClient]);

  if (register.isSuccess && register.data.registered) {
    const firstBillingAt = current?.cancellationEffectiveAt
      ? null
      : firstBillingOf(register.data.firstBillingScheduledAt, current?.status);
    const date = firstBillingAt ? formatSeoulDate(firstBillingAt) : null;
    return (
      <Result title="카드 등록 결과">
        <FormNotice>
          {CARD_NOTICE_COPY.done(card?.cardIssuer ?? null, card?.cardLast4 ?? null, date)}
        </FormNotice>
        <ReadinessNextStep subscription={current} completed="card" />
      </Result>
    );
  }
  if (
    unknownResult ||
    (register.isError && isPaymentResultUnknown(register.error)) ||
    (register.isSuccess && !register.data.registered) ||
    (checkingRegistration && !hasCallbackParams && !failedCallback && !failCode)
  ) {
    return (
      <Result title="카드 등록 결과">
        <FormNotice>
          카드 등록 결과를 아직 확인하지 못했습니다. 현재 카드 상태를 먼저 확인해 주세요.
        </FormNotice>
        {isOtherOffice ? (
          <OtherOfficeNotice />
        ) : subscription.isSuccess && !subscription.isFetching ? (
          <FormNotice>
            {card
              ? currentCardSentence(card.cardIssuer, card.cardLast4)
              : "현재 등록된 카드가 조회되지 않습니다."}
          </FormNotice>
        ) : null}
        <div>
          <Button
            variant="outlined"
            isLoading={subscription.isFetching}
            onClick={() => void subscription.refetch()}
          >
            카드 상태 다시 확인
          </Button>
        </div>
        <TextLink href="/billing">구독 현황으로</TextLink>
      </Result>
    );
  }
  if (!hasParams) {
    const isCleanResultUrl = !failCode && !failedCallback && !hasCallbackParams;
    if (isCleanResultUrl && subscription.isPending) {
      return <PageSkeleton label="결제수단을 불러오는 중입니다." />;
    }
    if (isCleanResultUrl && isOtherOffice) {
      return (
        <Result title="카드 등록 결과">
          <OtherOfficeNotice />
          <TextLink href="/billing">구독 현황으로</TextLink>
        </Result>
      );
    }
    // 새로고침한 결과 화면에서는 현재 등록 상태만 조회할 수 있다.
    if (isCleanResultUrl && card && current) {
      const date = firstBillingText(current);
      return (
        <Result title="카드 등록 결과">
          <FormNotice>
            {currentCardSentence(card.cardIssuer, card.cardLast4)}
            {date ? ` 첫 결제 예정일은 ${date}입니다.` : ""}
          </FormNotice>
          <ReadinessNextStep subscription={current} completed="card" />
        </Result>
      );
    }
    // 새로고침 뒤 결제수단 조회가 실패하면 등록 여부를 알 수 없으므로 '완료되지 않았다'고 단정하지 않는다.
    if (isCleanResultUrl && subscription.isError && !subscription.data) {
      return (
        <Result title="카드 등록 결과">
          <FormAlert>
            {describeBillingError(
              subscription.error,
              "결제수단 정보를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.",
            )}
          </FormAlert>
          <div>
            <Button variant="ghost" onClick={() => void subscription.refetch()}>
              다시 시도
            </Button>
          </div>
          <TextLink href="/billing">구독 현황으로</TextLink>
        </Result>
      );
    }
    return (
      <Result title="카드 등록 결과">
        <FormAlert>
          {isCleanResultUrl
            ? COPY.regCanceled
            : failCode || failedCallback
              ? tossRegistrationError(failCode)
              : "카드 인증 결과에 필요한 정보가 누락되었습니다. 카드 등록 화면에서 처음부터 다시 진행해 주세요."}
        </FormAlert>
        <TextLink href="/billing/card">카드 등록으로 돌아가기</TextLink>
      </Result>
    );
  }
  if (register.isIdle || register.isPending)
    return <PageSkeleton label="카드를 등록하고 있습니다." />;
  if (register.isError) {
    const code = register.error instanceof ApiError ? register.error.code : "";
    const text =
      code === "TERMS_VERSION_CHANGED"
        ? CARD_NOTICE_COPY.changedError
        : code === "INVALID_REQUEST"
          ? "결제수단 등록 정보가 확인되지 않아 등록을 중단했습니다. 이번 등록으로 결제된 금액은 없습니다. 처음부터 다시 시도해 주세요."
          : code === "BILLING_KEY_ISSUE_FAILED"
            ? "토스 인증 뒤 카드 등록 정보를 발급하지 못했습니다. 사이로 고객지원에 문의해 주세요. 이번 등록으로 결제된 금액은 없습니다."
            : describeBillingError(
                register.error,
                "인증 뒤 사이로에서 카드 등록을 완료하지 못했습니다. 사이로 고객지원에 문의해 주세요. 이번 등록으로 결제된 금액은 없습니다.",
              );
    return (
      <Result title="카드 등록 결과">
        <FormAlert>{text}</FormAlert>
        <TextLink href="/billing/card">카드 등록으로 돌아가기</TextLink>
      </Result>
    );
  }
  return null;
}

function Result({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={title} />
      {children}
    </div>
  );
}
