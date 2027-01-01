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
  /** 구독을 시작하는 첫 결제인지. 갱신·미납 결제와 서버의 확인 방식이 달라 안내를 나눈다. */
  isFirstPayment: boolean;
  baseline: { invoiceId: number; status: string } | null;
};
type PaymentState = PaymentTicket & {
  phase: "sending" | "checking" | "finished";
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
   * declined는 결제사의 확정 거절, refused는 서버가 처리를 마치고 돌려준 그 밖의 오류, unsettled는 앞선 결제 시도의
   * 결과가 확정되지 않아 거절된 경우다. 모두 새로 읽은 상태로 확인해야 풀린다.
   */
  outcome: "declined" | "refused" | "unsettled" | null;
  retryId: number | null;
  /** 요청 직전의 청구서와, 요청 뒤 결제 진행 중이 보였는지. 응답이 유실돼도 새 실패를 옛 실패와 구분한다. */
  baseline: PaymentTicket["baseline"];
  seenInFlight: boolean;
  /** 이 요청이 끝났는지. 사무소를 오가면 전송 중에도 확인 화면이 보이므로, 끝나기 전의 실패는 이번 결과로 보지 않는다. */
  finished: boolean;
};
const unresolved = new WeakMap<QueryClient, Map<number, PaymentLock>>();

/**
 * 응답이 유실된 결제가 이번에 새로 실패했는지. 서버는 결제사가 거절했거나 결제사에서 주문을 한 시간 넘게 찾지 못한 청구서를 실패로 닫고, 그 전에는 진행 중으로 둔다.
 * 요청 전부터 실패였던 청구서는 진행 중을 거친 것을 보지 못했으면 이번 결과로 보지 않는다.
 */
function isNewFailure(
  lock: PaymentLock,
  latest: { invoiceId: number; status: string } | null | undefined,
) {
  return (
    latest?.status === "FAILED" &&
    (lock.retryId === null || latest.invoiceId === lock.retryId) &&
    (lock.seenInFlight ||
      lock.baseline?.invoiceId !== latest.invoiceId ||
      lock.baseline.status !== "FAILED")
  );
}

/** 같은 탭의 결제 화면들이 공유한다. 결제 정보나 잠금을 브라우저 저장소에 남기지 않는다. */
export function useOfficePayment(source: PaymentSource) {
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

  const watching = !!state && state.phase !== "finished";
  useEffect(() => {
    if (!watching || typeof officeId !== "number") return;
    const observe = () => {
      const lock = unresolved.get(client)?.get(officeId);
      const latest = client.getQueryData<SubscriptionCurrent>(billingKeys.subscription);
      // 첫 결제는 요청 전에 청구서 번호를 모른다. 진행 중인 청구서가 있으면 결제를 시작할 수 없으므로 뒤에 보인 것은 이번 것이다.
      if (
        lock &&
        isPaymentInFlight(latest) &&
        (lock.retryId === null || latest?.latestInvoice?.invoiceId === lock.retryId)
      )
        lock.seenInFlight = true;
    };
    observe();
    return client.getQueryCache().subscribe(observe);
  }, [client, officeId, watching]);

  // 재마운트나 사무소 변경 후에도 완료 콜백은 요청 당시 키와 요청 번호만 다룬다.
  function owns(ticket: PaymentTicket, phase: PaymentState["phase"]) {
    const current = client.getQueryData<PaymentState | null>(ticket.key);
    return current?.token === ticket.token && current.phase === phase;
  }

  function finish(ticket: PaymentTicket, result: Pick<PaymentState, "phase" | "notice" | "error">) {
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
    if (current?.status === "success" && !current.isInvalidated && query.getObserversCount()) {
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
      // 승인 응답 직후의 조회도 여전히 미납일 수 있다. 그 상태에서 다시 청구하지 않는다.
      const settled = latest?.status === "ACTIVE" || verifying;
      finish(submission.ticket, {
        phase: settled ? "finished" : "checking",
        notice: describePaymentResult(result, verifying),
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
      if (lock?.token === ticket.token && lock.outcome === null && !unknown)
        lock.outcome = verifying ? "unsettled" : "refused";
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
        // 닫힌 앞선 시도 때문에 거절된 첫 결제는 기다려도 결과가 나오지 않는다. 진행 중이거나 결제된 청구서가 없는 것을 새로 읽어
        // 확인했을 때만 잠금을 풀어, 새로고침하지 않고도 나중에 다시 누를 수 있게 한다. 중복 청구는 서버가 같은 코드로 막는다.
        const unsettled =
          verifying &&
          ticket.isFirstPayment &&
          latest?.status === "PRE_PAYMENT" &&
          latest.latestInvoice?.status !== "PAID" &&
          !isPaymentInFlight(latest);
        const waiting = verifying ? !unsettled : !certain && !known;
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
        baseline,
        seenInFlight: false,
        finished: false,
      });
      unresolved.set(client, locks);
    }
    const ticket: PaymentTicket = {
      key,
      token,
      source,
      invoiceId,
      isFirstPayment: subscription.status === "PRE_PAYMENT",
      baseline,
    };
    client.setQueryData<PaymentState>(key, { ...ticket, phase: "sending" });
    mutation.mutate({ ticket, post, refresh });
    return true;
  }

  /** 재결제한 청구서를 읽은 결과가 진행 중이면 기억한다. 바로 다음 조회에서 실패로 바뀌어도 새 실패로 알아본다. */
  function noteInvoice(invoice: { invoiceId: number; status: string }) {
    const lock = typeof officeId === "number" ? unresolved.get(client)?.get(officeId) : undefined;
    if (!lock || lock.retryId !== invoice.invoiceId) return false;
    if (invoice.status !== "PROCESSING" && invoice.status !== "VERIFYING") return false;
    lock.seenInFlight = true;
    return true;
  }

  // 거절 응답을 받은 뒤에 시작한 조회에서만 같은 사무소의 실패나 미접수를 대사한다.
  // 과거 FAILED 청구서나 전송 오류만으로는 재요청을 열지 않는다. 응답이 유실된 결제는 요청 뒤에 새로 실패한 청구서만 거절로 본다.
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
      if (!finished || !current() || isPaymentInFlight(fresh)) return false;
      if (id !== null && latest && latest.invoiceId !== id) {
        // 재결제하던 청구서 대신 새 청구서가 나왔다. 앞선 청구서를 따로 읽어 결과가 확정됐을 때만 푼다.
        const before = await client.fetchQuery({
          queryKey: billingKeys.invoice(id),
          queryFn: () => fetchInvoice(id),
          staleTime: 0,
          retry: false,
        });
        if (!current() || before.invoiceId !== id) return false;
        // 진행 중이던 앞선 청구서는 여기서만 보인다. 기억해 두어야 다음 확인 때 새로 실패한 것인지 안다.
        if (noteInvoice(before)) return false;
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
          before.status === "CANCELLED" ||
          (before.status === "FAILED" && (answered !== null || isNewFailure(lock, before))) ||
          (before.status === "UNBILLED" && answered === "refused");
        return (
          notCharged &&
          release({
            notice: undefined,
            error: "앞선 재결제는 이뤄지지 않았습니다. 새 청구서와 금액을 확인해 주세요.",
          })
        );
      }
      const outcome = answered ?? (isNewFailure(lock, latest) ? "declined" : null);
      if (!outcome) return false;
      if (id === null) {
        // 접수되지 않은 첫 결제에는 청구서가 없을 수 있다. 결제 완료 청구서가 있으면 풀지 않는다.
        if (fresh.status !== "PRE_PAYMENT") return false;
        if (outcome === "declined" ? latest?.status !== "FAILED" : latest?.status === "PAID")
          return false;
      } else {
        // 청구서가 아직 미청구인 재결제도 허용하므로, 이번 요청이 거절됐으면 미청구도 미결제로 본다. 앞선 시도를 확인하던
        // 중이었으면 그 청구서가 실패로 확정된 뒤에만 푼다.
        const unpaid =
          latest?.status === "FAILED" || (outcome === "refused" && latest?.status === "UNBILLED");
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
        if (!current() || noteInvoice(detail)) return false;
        const status = client.getQueryState<SubscriptionCurrent>(billingKeys.subscription);
        if (
          status?.status !== "success" ||
          status.isInvalidated ||
          status.fetchStatus !== "idle" ||
          // fetchQuery가 돌려준 새 객체와 캐시가 유지한 객체는 같지 않을 수 있다.
          status.data?.status !== fresh.status ||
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
          outcome === "unsettled" && id === null
            ? FIRST_PAYMENT_UNSETTLED_COPY
            : outcome === "refused"
              ? "결제를 시작하지 못했습니다. 청구 금액과 카드 등록, 구독 구매 동의를 확인한 뒤 다시 진행해 주세요. 그대로이면 고객지원으로 문의해 주세요."
              : id === null
                ? "첫 결제가 거절됐습니다. 카드와 청구 내역을 확인해 주세요."
                : "재결제가 거절됐습니다. 카드와 청구 내역을 확인해 주세요.",
      });
    };
  }

  function confirm(subscription: SubscriptionCurrent) {
    if (!state || !owns(state, "checking")) return;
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
      error: undefined,
      notice:
        subscription.status === "ACTIVE"
          ? "청구서에서 결제 완료를 확인했습니다."
          : "청구서는 결제 완료이지만 구독 상태에 아직 반영되지 않았습니다. 다시 결제하지 말고 잠시 뒤 결과를 확인해 주세요.",
    });
  }

  return {
    submit,
    beginDeclineCheck,
    noteInvoice,
    confirm,
    sending: state?.phase === "sending",
    checking: state?.phase === "checking" ? state : null,
    locked: !!state && state.phase !== "finished",
    feedback: state?.source === source ? state : null,
  };
}
