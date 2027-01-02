"use client";

import {
  type QueryClient,
  skipToken,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect } from "react";
import { fetchInvoice } from "../api/billing.api";
import { ApiError } from "@/shared/api/api-error";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import type { PaymentAttempt, SubscriptionCurrent } from "../api/wire";
import { billingKeys, isPaymentInFlight } from "../hooks/billing-queries";
import { isMissing } from "../model/labels";
import {
  FIRST_PAYMENT_UNSETTLED_COPY,
  PAYMENT_NOT_SENT_CHECK_COPY,
  PAYMENT_NOT_SENT_COPY,
  isPaymentNotSent,
  isPaymentResultUnknown,
  isRefusedBeforeCharge,
  promotionErrorCopy,
} from "../model/launch-paid-promotion-copy";
import { describeBillingError, describePaymentResult } from "../model/messages";

type PaymentSource = "subscription" | "promotion";
type PaymentTicket = {
  key: ReturnType<typeof billingKeys.pendingPaymentCheck>;
  token: symbol;
  source: PaymentSource;
  invoiceId: number | null;
  /** 청구서 번호 없이 보내 서버가 청구서를 새로 만드는 결제인지. 첫 결제와 재구독, 청구서 없는 미납이 여기에 든다. */
  isFirstPayment: boolean;
  baseline: { invoiceId: number; status: string } | null;
};
type PaymentState = PaymentTicket & {
  phase: "sending" | "checking" | "finished";
  /** 결제는 끝났고 구독 반영만 남았는지. 이때는 나중에 승인될 수 있다는 안내를 보이지 않는다. */
  isPaid?: boolean;
  /** 서버가 응답으로 알려 준 이번 결제의 청구서. 첫 결제는 보내기 전에 번호를 모른다. */
  chargedInvoiceId?: number;
  notice?: string;
  error?: string;
};
type Submission = {
  ticket: PaymentTicket;
  post: () => Promise<PaymentAttempt>;
  refresh: () => Promise<unknown>;
};

// 사무소 전환 때 조회와 처리 내역은 모두 폐기한다. 같은 탭에서 결과 대사가 필요한
// 사무소와 재결제 대사에 필요한 청구서 번호만 메모리에 둔다. 카드와 응답 본문은 보관하지 않는다.
type PaymentLock = {
  token: symbol;
  /**
   * declined는 이번 요청이 직접 받은 결제사의 거절, refused는 서버가 처리를 마치고 돌려준 그 밖의 오류다. 둘 다 새로 읽은
   * 상태로 확인해야 풀린다. null은 결과를 모르는 경우다. 응답이 유실됐거나 앞선 시도가 확정되지 않아 거절된 경우이며, 그 뒤
   * 청구서가 실패로 바뀌어도 풀지 않는다. 서버는 결제사에서 주문을 찾지 못한 청구서도 실패로 닫고, 그 주문은 나중에 승인될 수 있다.
   */
  outcome: "declined" | "refused" | null;
  retryId: number | null;
  /** 이 요청이 끝났는지. 사무소를 오가면 전송 중에도 확인 화면이 보이므로, 끝나기 전에 시작한 확인으로는 풀지 않는다. */
  finished: boolean;
};
const PAYMENT_CONFIRMED = "청구서에서 결제 완료를 확인했습니다.";
const PAID_NOT_REFLECTED =
  "청구서는 결제 완료이지만 구독 상태에 아직 반영되지 않았습니다. 다시 결제하지 말고 잠시 뒤 결과를 확인해 주세요.";
/**
 * 읽은 구독이 이 화면의 사무소 것인지. 구독 조회의 키에는 사무소가 없어, 다른 탭에서 사무소를 바꾼 직후에는 이 탭의 조회가 새 사무소의
 * 구독을 받을 수 있다. 번호가 없는 응답은 비교하지 않는다.
 */
export function isOfOffice(subscription: SubscriptionCurrent, officeId: unknown) {
  return isMissing(subscription.officeId) || subscription.officeId === officeId;
}
/** 결제를 기다리는 구독인지. 이용 중이거나 인증이 중단된 구독은 결제 결과를 여기서 단정하지 않는다. */
function isUnpaidStatus(subscription: SubscriptionCurrent): boolean {
  return (
    subscription.status === "PRE_PAYMENT" ||
    subscription.status === "PAST_DUE_GRACE" ||
    subscription.status === "PAST_DUE_RESTRICTED" ||
    (subscription.status === "ENDED" && subscription.isInReturnPeriod)
  );
}
const unresolved = new WeakMap<QueryClient, Map<number, PaymentLock>>();

function usePaymentState() {
  const client = useQueryClient();
  const { context } = useOfficeAccess();
  const officeId = context.officeId;
  const key = billingKeys.pendingPaymentCheck(officeId);
  const { data: state } = useQuery<PaymentState | null>({
    queryKey: key,
    queryFn: skipToken,
    gcTime: Infinity,
    initialData: (): PaymentState | null => {
      if (typeof officeId !== "number" || !unresolved.get(client)?.has(officeId)) return null;
      // 새 토큰으로 읽기 전용 확인만 복원한다. 전환 전의 지연 응답은 새 화면을 수정하지 못한다.
      return {
        key,
        token: Symbol(),
        source: "subscription",
        phase: "checking",
        invoiceId: null,
        baseline: null,
        isFirstPayment: false,
      };
    },
  });
  return { client, officeId, key, state };
}

/** 이 사무소에서 보낸 결제의 결과를 모르면 unknown, 결제는 끝났고 구독 반영만 남았으면 paid다. */
export function useUnsettledPayment(): "unknown" | "paid" | null {
  const { state } = usePaymentState();
  if (!state || state.phase === "finished") return null;
  return state.isPaid ? "paid" : "unknown";
}

/** 같은 탭의 결제 화면들이 공유한다. 결제 정보나 잠금을 브라우저 저장소에 남기지 않는다. */
export function useOfficePayment(source: PaymentSource) {
  const { client, officeId, key, state } = usePaymentState();

  // 확정된 안내는 화면을 떠날 때 지우되, 전송 중·미확정 상태는 계속 보존한다.
  useEffect(() => {
    if (state?.phase !== "finished" || state.source !== source) return;
    return () => {
      const current = client.getQueryData<PaymentState | null>(state.key);
      if (current?.token === state.token && current.phase === "finished") {
        client.setQueryData(state.key, null);
      }
    };
  }, [client, source, state]);

  // 확인하던 결제가 이용 중과 결제 완료로 바뀌면 단추를 누르지 않아도 끝낸다. 결제는 이용 중이 아닐 때만 보내므로 그 뒤의
  // 이용 중은 이번 결제의 결과다. 사무소를 오가며 되살린 확인은 기준이 없어 직접 확인할 때만 끝낸다.
  useEffect(() => {
    if (
      state?.phase !== "checking" ||
      typeof officeId !== "number" ||
      (!state.isFirstPayment && state.invoiceId === null)
    )
      return;
    const settle = () => {
      const latest = client.getQueryData<SubscriptionCurrent>(billingKeys.subscription);
      const invoice = latest?.latestInvoice;
      if (
        latest?.status !== "ACTIVE" ||
        !isOfOffice(latest, officeId) ||
        invoice?.status !== "PAID" ||
        (state.invoiceId ?? state.chargedInvoiceId ?? invoice.invoiceId) !== invoice.invoiceId ||
        (state.baseline?.status === "PAID" && state.baseline.invoiceId === invoice.invoiceId) ||
        client.getQueryData<PaymentState | null>(state.key) !== state
      )
        return;
      unresolved.get(client)?.delete(officeId);
      client.setQueryData<PaymentState>(state.key, {
        ...state,
        source: "subscription",
        phase: "finished",
        error: undefined,
        notice: PAYMENT_CONFIRMED,
      });
    };
    settle();
    return client.getQueryCache().subscribe(settle);
  }, [client, officeId, state]);

  // 재마운트나 사무소 변경 후에도 완료 콜백은 요청 당시 키와 요청 번호만 다룬다.
  function owns(ticket: PaymentTicket, phase: PaymentState["phase"]) {
    const current = client.getQueryData<PaymentState | null>(ticket.key);
    return current?.token === ticket.token && current.phase === phase;
  }

  function finish(
    ticket: PaymentTicket,
    result: Pick<PaymentState, "phase" | "notice" | "error" | "isPaid" | "chargedInvoiceId">,
  ) {
    if (!owns(ticket, "sending")) return;
    const owner = ticket.key[2];
    if (result.phase === "finished" && typeof owner === "number")
      unresolved.get(client)?.delete(owner);
    client.setQueryData<PaymentState>(ticket.key, { ...ticket, ...result });
  }

  async function refreshIfVisible({ ticket, refresh }: Submission) {
    if (!owns(ticket, "sending")) return;
    const query = client.getQueryCache().find({ queryKey: ticket.key, exact: true });
    if (!query?.getObserversCount()) return;
    await refresh();
    const current = client.getQueryState<SubscriptionCurrent>(billingKeys.subscription);
    if (
      current?.status === "success" &&
      !current.isInvalidated &&
      query.getObserversCount() &&
      current.data &&
      isOfOffice(current.data, ticket.key[2])
    ) {
      return current.data;
    }
  }

  const mutation = useMutation({
    retry: false,
    networkMode: "always",
    mutationFn: async ({ ticket, post }: Submission) => {
      try {
        return await post();
      } finally {
        const owner = ticket.key[2];
        const lock = typeof owner === "number" ? unresolved.get(client)?.get(owner) : undefined;
        if (lock?.token === ticket.token) lock.finished = true;
      }
    },
    onSuccess: async (result, submission) => {
      const latest = await refreshIfVisible(submission);
      const verifying = isPaymentInFlight(latest);
      // 승인 응답 직후의 조회도 여전히 미납일 수 있다. 그 상태에서 다시 청구하지 않는다. 서버는 결제사가 답하지 않은 결제도 정상
      // 응답으로 확인 중이라고 알리고 나중에 실패로 닫을 수 있으므로, 결제 완료와 이용 중을 모두 본 뒤에만 잠금을 푼다.
      const settled =
        latest?.status === "ACTIVE" && !verifying && (result.paymentStatus ?? "PAID") === "PAID";
      const isPaid = !settled && !verifying && result.paymentStatus === "PAID";
      finish(submission.ticket, {
        phase: settled ? "finished" : "checking",
        isPaid,
        chargedInvoiceId: result.invoiceId ?? undefined,
        notice: isPaid ? PAID_NOT_REFLECTED : describePaymentResult(result, verifying),
      });
    },
    onError: async (caught, submission) => {
      const { ticket } = submission;
      const owner = ticket.key[2];
      const lock = typeof owner === "number" ? unresolved.get(client)?.get(owner) : undefined;
      // 사무소를 떠난 사이의 확정 거절은 응답 본문을 남기지 않고 같은 요청에만 표시한다.
      if (
        lock?.token === ticket.token &&
        (ticket.isFirstPayment || lock.retryId !== null) &&
        caught instanceof ApiError &&
        caught.status === 402 &&
        caught.code === "PAYMENT_FAILED"
      )
        lock.outcome = "declined";
      const retryConflict =
        !ticket.isFirstPayment &&
        ticket.invoiceId !== null &&
        caught instanceof ApiError &&
        caught.status === 409 &&
        caught.code !== "PAYMENT_VERIFYING" &&
        !isRefusedBeforeCharge(caught);
      const notSent = isPaymentNotSent(caught);
      const unknown = retryConflict || (!notSent && isPaymentResultUnknown(caught));
      // 서버가 처리를 마치고 돌려준 오류도 표시만 한다. 새로 읽은 상태로 확인한 뒤에 푼다.
      const verifying = caught instanceof ApiError && caught.code === "PAYMENT_VERIFYING";
      if (lock?.token === ticket.token && lock.outcome === null && !unknown && !verifying)
        lock.outcome = "refused";
      // 재결제의 INVALID_TRANSITION은 서버가 결제사를 부르기 전에 내는 거절이다. 이미 결제된 구독에도 나오므로 바로 풀지 않고,
      // 다시 확인할 때 같은 청구서가 실패로 남은 것까지 맞으면 푼다. 승인 뒤 반영에 실패한 결제는 처리 중으로 남아 풀리지 않는다.
      if (lock?.token === ticket.token && lock.outcome === null && retryConflict)
        lock.outcome = caught.code === "INVALID_TRANSITION" ? "refused" : null;
      if (!owns(ticket, "sending")) return;
      if (unknown) {
        finish(ticket, { phase: "checking" });
        if (
          client.getQueryCache().find({ queryKey: ticket.key, exact: true })?.getObserversCount()
        ) {
          await submission.refresh();
        }
        return;
      }
      let latest: SubscriptionCurrent | undefined;
      try {
        latest = await refreshIfVisible(submission);
      } finally {
        // 확정 거절이 아니면 새로 읽은 상태가 미결제이거나 이미 이용 중일 때만 확인을 끝낸다. 청구 전 거절도 앞선 결제가
        // 없었다는 뜻은 아니어서, 상태를 읽지 못했으면 잠금을 유지한다.
        const certain = caught instanceof ApiError && caught.code === "PAYMENT_FAILED";
        const invoice = latest?.latestInvoice;
        const newlyPaid =
          invoice?.status === "PAID" &&
          (ticket.baseline?.status !== "PAID" || ticket.baseline.invoiceId !== invoice.invoiceId);
        const known =
          latest !== undefined &&
          (latest.status === "ACTIVE" || (!isPaymentInFlight(latest) && !newlyPaid));
        // 앞선 시도가 확정되지 않아 거절됐으면 실패 청구서가 보여도 결제사의 거절인지 알 수 없으므로 잠금을 유지한다.
        const waiting = verifying || (!certain && !known);
        finish(ticket, {
          phase: waiting ? "checking" : "finished",
          error: notSent
            ? // 새로 읽은 상태가 미결제일 때만 다시 시도를 권한다.
              waiting || latest?.status === "ACTIVE"
              ? PAYMENT_NOT_SENT_CHECK_COPY
              : PAYMENT_NOT_SENT_COPY
            : ticket.source === "promotion"
              ? promotionErrorCopy(caught, "payment")
              : verifying && ticket.isFirstPayment
                ? FIRST_PAYMENT_UNSETTLED_COPY
                : describeBillingError(
                    caught,
                    "처리하지 못했습니다. 잠시 뒤에 다시 시도해 주세요.",
                  ),
        });
      }
    },
  });

  function submit(
    subscription: SubscriptionCurrent,
    invoiceId: number | null,
    post: Submission["post"],
    refresh: Submission["refresh"],
  ) {
    // 다른 사무소의 구독을 보고 누른 결제는 보내지 않는다.
    if (!isOfOffice(subscription, officeId)) return false;
    // 렌더 시점의 값과 별개로 클릭 시 캐시를 동기적으로 점검하고, POST보다 먼저 잠근다.
    if (source === "promotion") {
      const current = client.getQueryState<SubscriptionCurrent>(billingKeys.subscription);
      if (
        subscription.status !== "PRE_PAYMENT" ||
        current?.status !== "success" ||
        current.data?.status !== "PRE_PAYMENT" ||
        current.isInvalidated
      )
        return false;
    }
    const existing = client.getQueryData<PaymentState | null>(key);
    if (existing && existing.phase !== "finished") return false;
    const token = Symbol();
    const latest = subscription.latestInvoice;
    const baseline = latest ? { invoiceId: latest.invoiceId, status: latest.status } : null;
    if (typeof officeId === "number") {
      const locks = unresolved.get(client) ?? new Map<number, PaymentLock>();
      if (locks.has(officeId)) return false;
      locks.set(officeId, {
        token,
        outcome: null,
        retryId: subscription.status === "PRE_PAYMENT" ? null : invoiceId,
        finished: false,
      });
      unresolved.set(client, locks);
    }
    const ticket: PaymentTicket = {
      key,
      token,
      source,
      invoiceId,
      isFirstPayment: invoiceId === null,
      baseline,
    };
    client.setQueryData<PaymentState>(key, { ...ticket, phase: "sending" });
    mutation.mutate({ ticket, post, refresh });
    return true;
  }

  // 거절 응답을 받은 뒤에 시작한 조회에서만 같은 사무소의 실패나 미접수를 대사한다.
  // 실패 청구서나 전송 오류만으로는 재요청을 열지 않는다. 결과를 모르는 결제는 결제 완료가 확인될 때만 끝낸다.
  function beginDeclineCheck() {
    if (typeof officeId !== "number" || !state || !owns(state, "checking")) return;
    const locks = unresolved.get(client);
    const lock = locks?.get(officeId);
    if (!lock || !locks) return;
    const answered = lock.outcome;
    // 전송 중에 시작한 조회는 전송이 끝난 뒤 도착해도 이번 결과의 근거로 쓰지 않는다.
    const { finished } = lock;
    const release = (feedback: Pick<PaymentState, "notice" | "error">) => {
      locks.delete(officeId);
      client.setQueryData<PaymentState>(state.key, { ...state, phase: "finished", ...feedback });
      return true;
    };
    return async (fresh: SubscriptionCurrent) => {
      const current = () => locks.get(officeId) === lock && owns(state, "checking");
      const id = lock.retryId;
      const latest = fresh.latestInvoice;
      if (!finished || !current() || !isOfOffice(fresh, officeId) || isPaymentInFlight(fresh))
        return false;
      if (id !== null && latest && latest.invoiceId !== id) {
        // 재결제하던 청구서 대신 새 청구서가 나왔다. 앞선 청구서를 따로 읽어 결과가 확정됐을 때만 푼다.
        const before = await client.fetchQuery({
          queryKey: billingKeys.invoice(id),
          queryFn: () => fetchInvoice(id),
          staleTime: 0,
          retry: false,
        });
        if (!current() || before.invoiceId !== id) return false;
        const status = client.getQueryState<SubscriptionCurrent>(billingKeys.subscription);
        if (
          status?.status !== "success" ||
          status.isInvalidated ||
          status.fetchStatus !== "idle" ||
          status.data?.latestInvoice?.invoiceId !== latest.invoiceId ||
          isPaymentInFlight(status.data)
        )
          return false;
        if (before.status === "PAID")
          return release({
            error: undefined,
            notice: "앞선 청구서는 결제가 완료됐습니다. 새 청구서를 확인해 주세요.",
          });
        const notCharged =
          (answered !== null && (before.status === "CANCELLED" || before.status === "FAILED")) ||
          (before.status === "UNBILLED" && answered === "refused");
        return (
          notCharged &&
          release({
            notice: undefined,
            error: "앞선 재결제는 이뤄지지 않았습니다. 새 청구서와 금액을 확인해 주세요.",
          })
        );
      }
      if (!answered) return false;
      if (id === null) {
        // 접수되지 않은 첫 결제에는 청구서가 없을 수 있다. 결제 완료 청구서가 있으면 풀지 않는다.
        if (!isUnpaidStatus(fresh)) return false;
        // 재구독과 청구서 없는 미납은 예전에 낸 청구서가 그대로 남아 있을 수 있다. 보내기 전부터 결제 완료였으면 이번 결제가 아니다.
        const newlyPaid =
          latest?.status === "PAID" &&
          !(state.baseline?.status === "PAID" && state.baseline.invoiceId === latest.invoiceId);
        if (answered === "declined" ? latest?.status !== "FAILED" : newlyPaid) return false;
      } else {
        // 청구서가 아직 미청구인 재결제도 허용하므로, 이번 요청이 거절됐으면 미청구도 미결제로 본다.
        const unpaid =
          latest?.status === "FAILED" || (answered === "refused" && latest?.status === "UNBILLED");
        if (
          !latest ||
          !unpaid ||
          latest.invoiceId !== id ||
          !(
            fresh.status === "PAST_DUE_GRACE" ||
            fresh.status === "PAST_DUE_RESTRICTED" ||
            (fresh.status === "ENDED" && fresh.isInReturnPeriod)
          )
        )
          return false;
        const detail = await client.fetchQuery({
          queryKey: billingKeys.invoice(id),
          queryFn: () => fetchInvoice(id),
          staleTime: 0,
          retry: false,
        });
        if (!current()) return false;
        const status = client.getQueryState<SubscriptionCurrent>(billingKeys.subscription);
        if (
          status?.status !== "success" ||
          status.isInvalidated ||
          status.fetchStatus !== "idle" ||
          // fetchQuery가 돌려준 새 객체와 캐시가 유지한 객체는 같지 않을 수 있다.
          status.data?.status !== fresh.status ||
          !isOfOffice(status.data, officeId) ||
          status.data.latestInvoice?.invoiceId !== id ||
          status.data.latestInvoice.status !== latest.status ||
          status.data.outstandingAmount !== fresh.outstandingAmount ||
          status.data.isInReturnPeriod !== fresh.isInReturnPeriod ||
          detail.invoiceId !== id ||
          detail.status !== latest.status ||
          detail.refundedAmount !== 0 ||
          detail.amount <= 0 ||
          detail.amount !== fresh.outstandingAmount
        )
          return false;
      }
      return release({
        notice: undefined,
        error:
          answered === "refused"
            ? "결제를 시작하지 못했습니다. 청구 금액과 카드 등록, 구독 구매 동의를 확인한 뒤 다시 진행해 주세요. 그대로이면 고객지원으로 문의해 주세요."
            : id === null && fresh.status === "PRE_PAYMENT"
              ? "첫 결제가 거절됐습니다. 카드와 청구 내역을 확인해 주세요."
              : id === null
                ? "결제가 거절됐습니다. 카드와 청구 내역을 확인해 주세요."
                : "재결제가 거절됐습니다. 카드와 청구 내역을 확인해 주세요.",
      });
    };
  }

  function confirm(subscription: SubscriptionCurrent) {
    if (!state || !owns(state, "checking") || !isOfOffice(subscription, officeId)) return;
    const retryId =
      typeof officeId === "number" ? unresolved.get(client)?.get(officeId)?.retryId : null;
    if (typeof retryId === "number" && subscription.latestInvoice?.invoiceId !== retryId) return;
    if (subscription.status === "ACTIVE" && typeof officeId === "number")
      unresolved.get(client)?.delete(officeId);
    client.setQueryData<PaymentState>(state.key, {
      ...state,
      source,
      // 직전 달의 PAID일 수도 있으므로 구독이 여전히 결제 전·미납이면 다시 청구하지 않는다.
      phase: subscription.status === "ACTIVE" ? "finished" : "checking",
      isPaid: subscription.status !== "ACTIVE",
      error: undefined,
      notice: subscription.status === "ACTIVE" ? PAYMENT_CONFIRMED : PAID_NOT_REFLECTED,
    });
  }

  return {
    submit,
    beginDeclineCheck,
    confirm,
    sending: state?.phase === "sending",
    checking: state?.phase === "checking" ? state : null,
    locked: !!state && state.phase !== "finished",
    feedback: state?.source === source ? state : null,
  };
}
