import {
  AuthStatusResponseSchema,
  BillingKeyRegisterResponseSchema,
  BillingKeySessionResponseSchema,
  BillingPlanListResponseSchema,
  GrantAuthResponseSchema,
  PriceChangeNoticeDeclineResponseSchema,
  PriceChangeNoticeListResponseSchema,
  PurchaseConsentPreviewResponseSchema,
  RefundRequestCreateResponseSchema,
  RefundRequestListResponseSchema,
  StartCustomerAgreementResponseSchema,
  SubscriptionCancelResponseSchema,
  SubscriptionCancelWithdrawResponseSchema,
  SubscriptionPurchaseConsentResponseSchema,
} from "@/lib/api/contracts/billing.schema";
import type {
  BillingKeyRegisterRequest,
  FirstPaymentRequest,
  GrantAuthRequest,
  RefundRequestCreateRequest,
  SubscriptionPurchaseConsentRequest,
  TaxRecipientUpsertRequest,
} from "@/lib/api/contracts/billing.schema";
import { fetchLegalCompanyInfo } from "@/shared/legal/use-legal-values";
import { TermsCatalogResponseSchema } from "@/lib/api/contracts/auth.schema";
import { z } from "zod";
import { apiFetch, withQuery } from "@/shared/api/client";
import { UnknownSubscriptionError } from "../model/messages";
import {
  ArchiveGrantStatusWireSchema,
  PaymentAttemptWireSchema,
  ExportWireSchema,
  InvoiceDetailWireSchema,
  InvoiceListWireSchema,
  PromotionPeriodSchema,
  CurrentPromotionSchema,
  PublicPricingWireSchema,
  RefundStatusWireSchema,
  SubscriptionWireSchema,
  ReturnGrantStatusWireSchema,
  TaxRecipientWireSchema,
} from "./wire";

export const KAKAO_GRANT_START_PATH = "/api/auth/kakao/start?purpose=GRANT";

const PUBLIC_REQUEST = { skipAuthEvents: true } as const;
const GRANT_REQUEST = { skipAuthEvents: true, skipStepUp: true } as const;

export function fetchPublicPricing() {
  return apiFetch("/api/public/pricing", { schema: PublicPricingWireSchema, ...PUBLIC_REQUEST });
}

export const fetchPublicCompanyInfo = fetchLegalCompanyInfo;

const OfficeNameSchema = z.object({ name: z.string() });

export function fetchOfficeName() {
  return apiFetch("/api/offices/current", { schema: OfficeNameSchema });
}

export function fetchBillingPlans() {
  return apiFetch("/api/billing/plans", { schema: BillingPlanListResponseSchema });
}

export function fetchSubscription() {
  return apiFetch("/api/subscriptions/current", { schema: SubscriptionWireSchema });
}

export function fetchPromotionPeriods() {
  return apiFetch("/api/billing/promotion-periods", {
    schema: z.array(PromotionPeriodSchema),
  });
}

export function fetchCurrentPromotion() {
  return apiFetch("/api/billing/promotion-periods/current", {
    schema: CurrentPromotionSchema,
  });
}

export function redeemPromotionCode(code: string) {
  return apiFetch("/api/billing/promotion-periods/redeem", {
    method: "POST",
    body: { code },
    schema: z.object({ id: z.number() }),
  });
}

export function fetchCardNotice() {
  return apiFetch(withQuery("/api/terms", { context: "CARD_REGISTRATION" }), {
    schema: TermsCatalogResponseSchema,
  });
}

export function openBillingKeySession() {
  return apiFetch("/api/subscriptions/billing-key/session", {
    method: "POST",
    schema: BillingKeySessionResponseSchema,
  });
}

export function registerBillingKey(request: BillingKeyRegisterRequest) {
  return apiFetch("/api/subscriptions/billing-key", {
    method: "POST",
    body: request,
    timeoutMs: PAYMENT_REQUEST_TIMEOUT_MS,
    schema: BillingKeyRegisterResponseSchema,
  });
}

type SubscriptionNumber = number | null | undefined;

/** 어느 구독인지 모르면 보내지 않는다. 번호 없이 보내면 서버가 다른 사무소로 바뀌었는지 확인하지 못한다. */
async function numberedPath(path: string, subscriptionId: SubscriptionNumber) {
  if (!subscriptionId) throw new UnknownSubscriptionError("구독 번호를 확인하지 못했습니다.");
  return withQuery(path, { subscriptionId });
}

/** 화면에 보이던 구독의 번호를 함께 보낸다. 다른 탭에서 사무소가 바뀌었으면 서버가 409로 거절하고 아무것도 바꾸지 않는다. */
export async function deleteBillingKey(subscriptionId: SubscriptionNumber) {
  return apiFetch(await numberedPath("/api/subscriptions/billing-key", subscriptionId), {
    method: "DELETE",
  });
}

export function fetchConsentPreview(params: { plan?: string; priceChangeNoticeId?: number }) {
  return apiFetch(withQuery("/api/subscriptions/purchase-consent/preview", { ...params }), {
    schema: PurchaseConsentPreviewResponseSchema,
  });
}

export function submitPurchaseConsent(
  request: SubscriptionPurchaseConsentRequest,
  idempotencyKey?: string,
) {
  return apiFetch("/api/subscriptions/purchase-consent", {
    method: "POST",
    body: request,
    idempotencyKey,
    schema: SubscriptionPurchaseConsentResponseSchema,
  });
}

/**
 * 서버는 카드사 승인을 최대 70초까지 기다린다. 그보다 먼저 끊으면 서버가 승인한 뒤에도 화면은 실패로 보이므로
 * 결제 요청의 시간 제한은 서버 대기 시간보다 길게 둔다. 그래도 끊기면 결과 미확정으로 다루고 구독 상태를 다시 조회한다.
 */
export const PAYMENT_REQUEST_TIMEOUT_MS = 85_000;

export function requestFirstPayment(confirmation?: FirstPaymentRequest) {
  return apiFetch("/api/subscriptions/first-payment", {
    method: "POST",
    body: confirmation,
    retry: false,
    timeoutMs: PAYMENT_REQUEST_TIMEOUT_MS,
    schema: PaymentAttemptWireSchema,
  });
}

export function requestConfirmedRetryPayment(invoiceId: number, amount: number) {
  return apiFetch("/api/subscriptions/retry-payment/confirmed", {
    method: "POST",
    body: { invoiceId, amount },
    retry: false,
    timeoutMs: PAYMENT_REQUEST_TIMEOUT_MS,
    schema: PaymentAttemptWireSchema,
  });
}

/** 청구서가 만들어지지 않은 미납을 결제한다. 금액이나 시작일이 서버와 다르면 아무것도 바뀌지 않고 거절된다. */
export function requestMissingInvoicePayment(amount: number, startsOn: string) {
  return apiFetch("/api/subscriptions/retry-payment/confirmed", {
    method: "POST",
    body: { amount, startsOn },
    retry: false,
    timeoutMs: PAYMENT_REQUEST_TIMEOUT_MS,
    schema: PaymentAttemptWireSchema,
  });
}

export async function cancelSubscription(subscriptionId: SubscriptionNumber) {
  return apiFetch(await numberedPath("/api/subscriptions/cancel", subscriptionId), {
    method: "POST",
    schema: SubscriptionCancelResponseSchema,
  });
}

export async function withdrawCancellation(subscriptionId: SubscriptionNumber) {
  return apiFetch(await numberedPath("/api/subscriptions/cancel/withdraw", subscriptionId), {
    method: "POST",
    schema: SubscriptionCancelWithdrawResponseSchema,
  });
}

export type PageParams = { page: number; size: number };

export function listInvoices(params: PageParams) {
  return apiFetch(withQuery("/api/billing/invoices", { ...params }), {
    schema: InvoiceListWireSchema,
  });
}

export function fetchInvoice(invoiceId: number) {
  return apiFetch(`/api/billing/invoices/${invoiceId}`, { schema: InvoiceDetailWireSchema });
}

export function createRefundRequest(request: RefundRequestCreateRequest) {
  return apiFetch("/api/refund-requests", {
    method: "POST",
    body: request,
    schema: RefundRequestCreateResponseSchema,
  });
}

const RefundRequestReasonsResponseSchema = z.object({
  reasons: z.array(z.object({ code: z.string().min(1), label: z.string().min(1) })),
});

/** 대표가 환불을 신청할 때 고를 수 있는 사유 목록이다. 서버가 주는 코드와 이름만 쓴다. */
export function fetchRefundRequestReasons() {
  return apiFetch("/api/refund-request-reasons", { schema: RefundRequestReasonsResponseSchema });
}

export function listRefundRequests(params: PageParams & { invoiceId?: number; status?: string }) {
  return apiFetch(withQuery("/api/refund-requests", { ...params }), {
    schema: RefundRequestListResponseSchema,
  });
}

export function fetchRefundRequest(refundId: number) {
  return apiFetch(`/api/refund-requests/${refundId}`, { schema: RefundStatusWireSchema });
}

export function fetchStartCustomerAgreement() {
  return apiFetch("/api/subscriptions/start-customer-agreement", {
    schema: StartCustomerAgreementResponseSchema,
  });
}

export function acknowledgeStartCustomerAgreement() {
  return apiFetch("/api/subscriptions/start-customer-agreement/acknowledge", {
    method: "POST",
    schema: StartCustomerAgreementResponseSchema,
  });
}

export function listPriceChangeNotices(params: PageParams) {
  return apiFetch(withQuery("/api/subscriptions/price-change-notices", { ...params }), {
    schema: PriceChangeNoticeListResponseSchema,
  });
}

export function declinePriceChangeNotice(noticeId: number) {
  return apiFetch(`/api/subscriptions/price-change-notices/${noticeId}/decline`, {
    method: "POST",
    schema: PriceChangeNoticeDeclineResponseSchema,
  });
}

export function fetchTaxRecipient() {
  return apiFetch("/api/billing/tax-recipient", { schema: TaxRecipientWireSchema });
}

export function saveTaxRecipient(request: TaxRecipientUpsertRequest) {
  return apiFetch("/api/billing/tax-recipient", {
    method: "PUT",
    body: request,
    schema: TaxRecipientWireSchema,
  });
}

export function fetchAuthStatus() {
  return apiFetch("/api/offices/current/auth-status", { schema: AuthStatusResponseSchema });
}

export function authenticateGrant(kind: "return" | "archive", request: GrantAuthRequest) {
  return apiFetch(`/api/grant-auth/${kind}`, {
    method: "POST",
    body: request,
    schema: GrantAuthResponseSchema,
    ...GRANT_REQUEST,
  });
}

export function fetchReturnGrant() {
  return apiFetch("/api/return-grants/current", {
    schema: ReturnGrantStatusWireSchema,
    ...GRANT_REQUEST,
  });
}

export function createReturnExport(grantId: number) {
  return apiFetch(`/api/return-grants/${grantId}/export`, {
    method: "POST",
    schema: ExportWireSchema,
    ...GRANT_REQUEST,
  });
}

export function fetchReturnExport(grantId: number, exportId: number, signal?: AbortSignal) {
  return apiFetch(`/api/return-grants/${grantId}/exports/${exportId}`, {
    schema: ExportWireSchema,
    cache: "no-store",
    signal,
    ...GRANT_REQUEST,
  });
}

export function createArchiveExport(grantId: number) {
  return apiFetch(`/api/archive-grants/${grantId}/documents/export`, {
    method: "POST",
    schema: ExportWireSchema,
    ...GRANT_REQUEST,
  });
}

export function fetchArchiveExport(grantId: number, exportId: number, signal?: AbortSignal) {
  return apiFetch(`/api/archive-grants/${grantId}/documents/exports/${exportId}`, {
    schema: ExportWireSchema,
    cache: "no-store",
    signal,
    ...GRANT_REQUEST,
  });
}

export function fetchArchiveGrant() {
  return apiFetch("/api/archive-grants/current", {
    schema: ArchiveGrantStatusWireSchema,
    ...GRANT_REQUEST,
  });
}
