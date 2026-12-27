// 이 파일은 scripts/generate-contracts.mjs가 API 명세서에서 생성한다. 직접 수정하지 않는다.
import { z } from "zod";

/**
 * 공급가액·부가세·합계 분해. 서버가 계산해 응답에 싣는 표시용 값이며 합계는 같은 응답의 기존 금액 필드와 같다.
 * 운영 서버가 아직 주지 않을 수 있으므로 필드는 모두 선택이고, 모양이 어긋난 값은 응답 전체를 거절하지 않고 없는 것으로 본다.
 * 값이 서로 맞는지는 화면 쪽 `amount-breakdown` 헬퍼가 판단한다.
 */
export const AmountBreakdownSchema = z.object({
  supplyAmount: z.number(),
  vatAmount: z.number(),
  totalAmount: z.number(),
});
export type AmountBreakdown = z.infer<typeof AmountBreakdownSchema>;
export const OptionalAmountBreakdownSchema = AmountBreakdownSchema.nullish().catch(undefined);

export const ReturnVisitResultRequestSchema = z.object({});
export type ReturnVisitResultRequest = z.infer<typeof ReturnVisitResultRequestSchema>;

export const ReturnVisitResultResponseSchema = z.object({});
export type ReturnVisitResultResponse = z.infer<typeof ReturnVisitResultResponseSchema>;

export const ArchiveGrantCreateRequestSchema = z.object({
  officeId: z.number(),
  grantedToUserId: z.number(),
  contractReference: z.string(),
});
export type ArchiveGrantCreateRequest = z.infer<typeof ArchiveGrantCreateRequestSchema>;

export const ArchiveGrantCreateResponseSchema = z.object({
  grantId: z.number(),
  officeId: z.number(),
  expiresAt: z.string().nullable().optional(),
  revoked: z.boolean(),
});
export type ArchiveGrantCreateResponse = z.infer<typeof ArchiveGrantCreateResponseSchema>;

export const ArchiveGrantStatusResponseSchema = z.object({
  grantId: z.number(),
  officeId: z.number(),
  expiresAt: z.iso.datetime({ offset: true }).nullable().optional(),
  revoked: z.boolean(),
});
export type ArchiveGrantStatusResponse = z.infer<typeof ArchiveGrantStatusResponseSchema>;

export const ArchiveGrantExportResponseSchema = z.object({
  exportId: z.number(),
  status: z.string(),
  downloadUrl: z.string().nullable().optional(),
  expiresAt: z.string().nullable().optional(),
  fileExpiresAt: z.string().nullable(),
});
export type ArchiveGrantExportResponse = z.infer<typeof ArchiveGrantExportResponseSchema>;

export const BillingInvoiceListResponseSchema = z.object({
  items: z.array(
    z.object({
      periodEnd: z.iso.datetime({ offset: true }),
      periodStart: z.iso.datetime({ offset: true }),
      refundedAmount: z.number(),
      refundableAmount: z.number(),
      invoiceId: z.number(),
      amount: z.number(),
      // 청구서에 저장된 분해. 분해가 저장되지 않은 과거 청구서는 null이다.
      amountBreakdown: OptionalAmountBreakdownSchema,
      memberCount: z.number(),
      consentAmountLimit: z.number(),
      status: z.string(),
    }),
  ),
  page: z.number(),
  size: z.number(),
  totalElements: z.number(),
});
export type BillingInvoiceListResponse = z.infer<typeof BillingInvoiceListResponseSchema>;

export const BillingInvoiceDetailResponseSchema = z.object({
  periodEnd: z.iso.datetime({ offset: true }),
  periodStart: z.iso.datetime({ offset: true }),
  refundedAmount: z.number(),
  refundableAmount: z.number(),
  nextRetryAt: z.iso.datetime({ offset: true }).nullable().optional(),
  attempts: z.array(
    z.object({
      failureCategory: z.string().nullable().optional(),
      pgOrderId: z.string(),
      pgTransactionId: z.string().nullable().optional(),
      result: z.string(),
      attemptedAt: z.iso.datetime({ offset: true }),
    }),
  ),
  invoiceId: z.number(),
  amount: z.number(),
  amountBreakdown: OptionalAmountBreakdownSchema,
  supplyAmount: z.number().nullable(),
  vatAmount: z.number().nullable(),
  vatRateBp: z.number().nullable(),
  memberCount: z.number(),
  consentAmountLimit: z.number(),
  status: z.string(),
  supplier: z.object({ infoVersion: z.number() }).nullable(),
  taxDocuments: z.array(
    z.object({
      documentKind: z.string(),
      status: z.string(),
      issuedOn: z.iso.date().nullable(),
      maskedReceiverEmail: z.string().nullable(),
      supplyAmount: z.number().nullable(),
      vatAmount: z.number().nullable(),
    }),
  ),
});
export type BillingInvoiceDetailResponse = z.infer<typeof BillingInvoiceDetailResponseSchema>;

export const BillingPlanListResponseSchema = z.object({
  legacyPurchaseAvailable: z.boolean().optional(),
  priceVersion: z.string(),
  priceKind: z.enum(["STANDARD", "START_CUSTOMER"]),
  vatIncluded: z.boolean(),
  memberCount: z.number(),
  plans: z.array(
    z.object({
      planCode: z.string(),
      basePrice: z.number().nullable().optional(),
      perSeatPrice: z.number().nullable().optional(),
      estimatedAmount: z.number().nullable().optional(),
      // 구형 규칙(내림)의 분해. 서버가 주지 않거나 ENTERPRISE면 없다.
      estimatedAmountBreakdown: OptionalAmountBreakdownSchema,
      tiers: z.array(
        z.object({
          minMembers: z.number(),
          maxMembers: z.number().nullable().optional(),
          basePrice: z.number(),
          includedMembers: z.number(),
          perSeatPrice: z.number().nullable().optional(),
        }),
      ),
    }),
  ),
});
export type BillingPlanListResponse = z.infer<typeof BillingPlanListResponseSchema>;

export const ArchiveGrantAuthResponseSchema = z.object({
  grantId: z.number(),
  grantType: z.string(),
  expiresAt: z.string().nullable().optional(),
});
export type ArchiveGrantAuthResponse = z.infer<typeof ArchiveGrantAuthResponseSchema>;

export const GrantAuthRequestSchema = z.object({
  grantId: z.number(),
  authMethod: z.string(),
  credential: z.string(),
});
export type GrantAuthRequest = z.infer<typeof GrantAuthRequestSchema>;

export const GrantAuthResponseSchema = z.object({
  grantId: z.number(),
  grantType: z.string(),
  expiresAt: z.iso.datetime({ offset: true }).nullable().optional(),
});
export type GrantAuthResponse = z.infer<typeof GrantAuthResponseSchema>;

export const AuthStatusResponseSchema = z.object({
  authSuspended: z.boolean(),
  suspendedAt: z.iso.datetime({ offset: true }).nullable().optional(),
  reauthDeadlineAt: z.iso.datetime({ offset: true }).nullable().optional(),
  trialRemainingSeconds: z.number().nullable().optional(),
});
export type AuthStatusResponse = z.infer<typeof AuthStatusResponseSchema>;

export const RefundRequestCreateRequestSchema = z.object({
  invoiceId: z.number(),
  reasonCode: z.string(),
  reasonEventType: z.string().nullable().optional(),
  reasonEventId: z.number().nullable().optional(),
});
export type RefundRequestCreateRequest = z.infer<typeof RefundRequestCreateRequestSchema>;

export const RefundRequestCreateResponseSchema = z.object({
  refundId: z.number(),
  status: z.string(),
});
export type RefundRequestCreateResponse = z.infer<typeof RefundRequestCreateResponseSchema>;

export const RefundRequestStatusResponseSchema = z.object({
  refundId: z.number(),
  invoiceId: z.number(),
  status: z.string(),
  reasonCode: z.string(),
  entitlementAmount: z.number().nullable().optional(),
  previousRefundAmount: z.number(),
  reservedAmount: z.number(),
  refundAmount: z.number().nullable().optional(),
  rejectionReason: z.string().nullable().optional(),
  failureReason: z.string().nullable().optional(),
  calculation: z
    .object({
      originalApprovedAmount: z.number(),
      totalPeriodSeconds: z.number().nullable(),
      remainingPeriodSeconds: z.number().nullable().optional(),
      couponExcludedAmount: z.number(),
      priorCompensationAmount: z.number(),
      effectiveEndAt: z.iso.datetime({ offset: true }).nullable().optional(),
    })
    .nullable()
    .optional(),
  createdAt: z.iso.datetime({ offset: true }),
});
export type RefundRequestStatusResponse = z.infer<typeof RefundRequestStatusResponseSchema>;

export const ReturnGrantStatusResponseSchema = z.object({
  grantId: z.number(),
  officeId: z.number(),
  expiresAt: z.iso.datetime({ offset: true }),
  revoked: z.boolean(),
});
export type ReturnGrantStatusResponse = z.infer<typeof ReturnGrantStatusResponseSchema>;

export const ReturnGrantExportResponseSchema = z.object({
  exportId: z.number(),
  status: z.string(),
  downloadUrl: z.string().nullable().optional(),
  expiresAt: z.string().nullable().optional(),
  fileExpiresAt: z.string().nullable(),
  failureReason: z.string().nullable().optional(),
});
export type ReturnGrantExportResponse = z.infer<typeof ReturnGrantExportResponseSchema>;

export const BillingKeyDeleteResponseSchema = z.object({});
export type BillingKeyDeleteResponse = z.infer<typeof BillingKeyDeleteResponseSchema>;

export const BillingKeyRegisterRequestSchema = z.object({
  authKey: z.string(),
  customerKey: z.string(),
  cardNoticeVersion: z.string(),
});
export type BillingKeyRegisterRequest = z.infer<typeof BillingKeyRegisterRequestSchema>;

export const BillingKeyRegisterResponseSchema = z.object({
  registered: z.boolean(),
  registeredAt: z.string(),
  firstBillingScheduledAt: z.string().nullable().optional(),
});
export type BillingKeyRegisterResponse = z.infer<typeof BillingKeyRegisterResponseSchema>;

export const SubscriptionCancelRequestSchema = z.object({});
export type SubscriptionCancelRequest = z.infer<typeof SubscriptionCancelRequestSchema>;

export const SubscriptionCancelResponseSchema = z.object({
  effectiveAt: z.string(),
  revokedAt: z.string().nullable(),
});
export type SubscriptionCancelResponse = z.infer<typeof SubscriptionCancelResponseSchema>;

export const SubscriptionCancelWithdrawResponseSchema = z.object({
  withdrawn: z.boolean(),
  revokedAt: z.string(),
});
export type SubscriptionCancelWithdrawResponse = z.infer<
  typeof SubscriptionCancelWithdrawResponseSchema
>;

export const SubscriptionCurrentResponseSchema = z.object({
  status: z.string(),
  plan: z.string(),
  memberCount: z.number(),
  priceVersion: z.string().nullable(),
  startCustomer: z.record(z.string(), z.unknown()).nullable(),
  pendingPriceChangeNoticeCount: z.number(),
  trialEndsAt: z.iso.datetime({ offset: true }).nullable().optional(),
  currentPeriodEnd: z.iso.datetime({ offset: true }).nullable(),
  nextChargeAt: z.iso.datetime({ offset: true }).nullable().optional(),
  nextChargeAmount: z.number().nullable().optional(),
  // nextChargeAmount의 분해. 다음 결제 금액이 없으면 null이고, 값이 없는 이전 서버에서는 없는 것으로 본다.
  nextChargeBreakdown: OptionalAmountBreakdownSchema,
  firstBillingScheduledAt: z.iso.datetime({ offset: true }).nullable().optional(),
  prePaymentSince: z.iso.datetime({ offset: true }).nullable().optional(),
  pastDueSince: z.iso.datetime({ offset: true }).nullable().optional(),
  restrictedAt: z.iso.datetime({ offset: true }).nullable().optional(),
  terminationAt: z.iso.datetime({ offset: true }).nullable().optional(),
  cancellationEffectiveAt: z.iso.datetime({ offset: true }).nullable().optional(),
  outstandingAmount: z.number(),
  canRetryPayment: z.boolean(),
  latestInvoice: z
    .object({
      invoiceId: z.number(),
      status: z.string(),
      nextRetryAt: z.iso.datetime({ offset: true }).nullable().optional(),
      lastFailureCategory: z.string().nullable().optional(),
    })
    .nullable()
    .optional(),
  paymentMethod: z
    .object({
      cardIssuer: z.string().nullable().optional(),
      cardLast4: z.string().nullable().optional(),
      registeredAt: z.iso.datetime({ offset: true }),
    })
    .nullable()
    .optional(),
  readiness: z.object({
    hasValidConsent: z.boolean(),
    hasBillingKey: z.boolean(),
    // 이전 구매 동의 경로가 열려 있는지 서버가 알려 준다. 값이 없는 이전 서버에서는 열려 있다고 본다.
    legacyPurchaseConsentAvailable: z.boolean().optional(),
  }),
  isInReturnPeriod: z.boolean(),
  returnPeriodEndsAt: z.iso.datetime({ offset: true }).nullable().optional(),
});
export type SubscriptionCurrentResponse = z.infer<typeof SubscriptionCurrentResponseSchema>;

export const FirstPaymentRequestSchema = z.object({
  contractId: z.uuid(),
  expectedPriceRevision: z.number().int().positive(),
  expectedAmountWon: z.number().int().positive(),
});
export type FirstPaymentRequest = z.infer<typeof FirstPaymentRequestSchema>;

export const FirstPaymentResponseSchema = z.object({
  status: z.string(),
  plan: z.string(),
  trialEndsAt: z.string().nullable().optional(),
  currentPeriodEnd: z.string(),
  pastDueSince: z.string().nullable().optional(),
  cancellationEffectiveAt: z.string().nullable().optional(),
  outstandingAmount: z.number(),
  isInReturnPeriod: z.boolean(),
  returnPeriodEndsAt: z.string().nullable().optional(),
  officeId: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
  version: z.number(),
  subscriptionId: z.number(),
  invoiceId: z.number().nullable().optional(),
  paymentStatus: z.enum(["PAID", "PROCESSING", "VERIFYING"]).nullable().optional(),
});
export type FirstPaymentResponse = z.infer<typeof FirstPaymentResponseSchema>;

export const SubscriptionPurchaseConsentRequestSchema = z.object({
  periodEnd: z.iso.datetime({ offset: true }),
  periodStart: z.iso.datetime({ offset: true }),
  termsVersion: z.string(),
  plan: z.string(),
  memberCount: z.number(),
  priceVersion: z.string().nullable().optional(),
  priceChangeNoticeId: z.number().nullable().optional(),
  totalAmountInclVat: z.number(),
  amountLimit: z.number(),
  nextChargeAt: z.iso.datetime({ offset: true }),
  agreed: z.boolean(),
});
export type SubscriptionPurchaseConsentRequest = z.infer<
  typeof SubscriptionPurchaseConsentRequestSchema
>;

export const SubscriptionPurchaseConsentResponseSchema = z.object({
  termsVersion: z.string(),
  totalAmountInclVat: z.number(),
  vatAmount: z.number(),
  amountBreakdown: OptionalAmountBreakdownSchema,
  amountLimit: z.number(),
  agreedAt: z.string(),
});
export type SubscriptionPurchaseConsentResponse = z.infer<
  typeof SubscriptionPurchaseConsentResponseSchema
>;

export const RetryPaymentRequestSchema = z.object({});
export type RetryPaymentRequest = z.infer<typeof RetryPaymentRequestSchema>;

export const RetryPaymentResponseSchema = z.object({
  status: z.string(),
  plan: z.string(),
  trialEndsAt: z.string().nullable().optional(),
  currentPeriodEnd: z.string(),
  pastDueSince: z.string().nullable().optional(),
  cancellationEffectiveAt: z.string().nullable().optional(),
  outstandingAmount: z.number(),
  isInReturnPeriod: z.boolean(),
  returnPeriodEndsAt: z.string().nullable().optional(),
  officeId: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
  version: z.number(),
  subscriptionId: z.number(),
  invoiceId: z.number().nullable().optional(),
  paymentStatus: z.enum(["PAID", "PROCESSING", "VERIFYING"]).nullable().optional(),
});
export type RetryPaymentResponse = z.infer<typeof RetryPaymentResponseSchema>;

// clientKey: 서버 결제 라우팅이 정한 환경의 공개 키. live 카드 등록에는 유효한 세션 키가 필요하다.
export const BillingKeySessionResponseSchema = z.object({
  clientKey: z.string().nullish(),
  customerKey: z.string(),
  expiresAt: z.iso.datetime({ offset: true }),
});
export type BillingKeySessionResponse = z.infer<typeof BillingKeySessionResponseSchema>;

export const PurchaseConsentPreviewResponseSchema = z.object({
  termsVersion: z.string(),
  plan: z.string(),
  memberCount: z.number(),
  priceVersion: z.string(),
  priceChangeNoticeId: z.number().nullable(),
  totalAmountInclVat: z.number(),
  vatAmount: z.number(),
  amountBreakdown: OptionalAmountBreakdownSchema,
  amountLimit: z.number(),
  periodStart: z.iso.datetime({ offset: true }),
  periodEnd: z.iso.datetime({ offset: true }),
  nextChargeAt: z.iso.datetime({ offset: true }),
  firstBillingScheduledAt: z.iso.datetime({ offset: true }).nullable(),
  autoRenewal: z.boolean(),
  cancellationTerms: z.string(),
  refundTerms: z.string(),
  checkItems: z.array(z.string()),
  errorMessages: z.record(z.string(), z.string()),
});
export type PurchaseConsentPreviewResponse = z.infer<typeof PurchaseConsentPreviewResponseSchema>;

export const RefundRequestListResponseSchema = z.object({
  items: z.array(
    z.object({
      refundId: z.number(),
      invoiceId: z.number(),
      status: z.string(),
      reasonCode: z.string(),
      refundAmount: z.number().nullable().optional(),
      createdAt: z.iso.datetime({ offset: true }),
    }),
  ),
  page: z.number(),
  size: z.number(),
  totalElements: z.number(),
});
export type RefundRequestListResponse = z.infer<typeof RefundRequestListResponseSchema>;

export const PriceChangeNoticeDeclineResponseSchema = z.object({
  noticeId: z.number(),
  decision: z.string(),
  decidedAt: z.iso.datetime({ offset: true }),
  subscriptionEndsAt: z.iso.datetime({ offset: true }),
});
export type PriceChangeNoticeDeclineResponse = z.infer<
  typeof PriceChangeNoticeDeclineResponseSchema
>;

export const PriceChangeNoticeListResponseSchema = z.object({
  items: z.array(
    z.object({
      noticeId: z.number(),
      changeKind: z.enum(["INCREASE", "NON_INCREASE"]),
      fromPriceVersion: z.string(),
      toPriceVersion: z.string(),
      memberCount: z.number(),
      currentAmountInclVat: z.number(),
      newAmountInclVat: z.number(),
      notifiedAt: z.iso.datetime({ offset: true }),
      effectiveAt: z.iso.datetime({ offset: true }),
      appliesFromPeriodStart: z.iso.datetime({ offset: true }),
      responseDueAt: z.iso.datetime({ offset: true }),
      decision: z.enum(["PENDING", "AGREED", "DECLINED", "NOT_REQUIRED", "ENDED_NO_CONSENT"]),
      decidedAt: z.iso.datetime({ offset: true }).nullable(),
      consentRequired: z.boolean(),
    }),
  ),
  page: z.number(),
  size: z.number(),
  totalElements: z.number(),
});
export type PriceChangeNoticeListResponse = z.infer<typeof PriceChangeNoticeListResponseSchema>;

export const PublicPricingResponseSchema = z.object({
  priceVersion: z.string(),
  effectiveAt: z.iso.datetime({ offset: true }),
  currency: z.string(),
  vatIncluded: z.boolean(),
  billingCycle: z.string(),
  autoRenew: z.boolean(),
  plans: z.array(
    z.object({
      planCode: z.enum(["SOLO", "TEAM"]),
      minMembers: z.number(),
      maxMembers: z.number().nullable(),
      baseAmount: z.number(),
      baseAmountBreakdown: OptionalAmountBreakdownSchema,
      includedMembers: z.number(),
      perSeatAmount: z.number().nullable(),
      imageUrl: z.string().nullable().optional(),
    }),
  ),
  examples: z.array(
    z.object({
      members: z.number(),
      monthlyAmount: z.number(),
      monthlyAmountBreakdown: OptionalAmountBreakdownSchema,
    }),
  ),
  enterprise: z.object({ quotedByInquiry: z.boolean(), autoChargeBeforeApproval: z.boolean() }),
  refundPolicyVersion: z.string().nullable(),
  generalTrial: z
    .object({
      freeEndMode: z.enum(["DURATION", "FIXED_END"]),
      durationDays: z.number().nullable(),
      fixedFreeEndsAt: z.iso.datetime({ offset: true }).nullable(),
      applicantWindowEndsAt: z.iso.datetime({ offset: true }).nullable(),
    })
    .nullable(),
  links: z.object({ termsUrl: z.string(), refundUrl: z.string(), privacyUrl: z.string() }),
  provisionalPrice: z.boolean(),
});
export type PublicPricingResponse = z.infer<typeof PublicPricingResponseSchema>;

/**
 * 출시 유료 프로모션(첫 결제 할인 뒤 무료 개월) 공개 요약이다. 서버가 노출하지 않으면 키 자체가 없다.
 * 금액·개월·기간은 모두 서버 값이며, 모양이 어긋나면 블록만 버리고 요금 화면은 그대로 보이도록 catch로 감싼다.
 */
export const PublicLaunchPaidPromotionSchema = z.object({
  status: z.enum(["SCHEDULED", "OPEN", "FULL"]),
  applicationOpen: z.boolean(),
  applicationEnabled: z.boolean(),
  programCode: z.string(),
  applicationStartsAt: z.iso.datetime({ offset: true }),
  applicationEndsAt: z.iso.datetime({ offset: true }),
  firstPaymentDeadlineAt: z.iso.datetime({ offset: true }).nullish(),
  firstPaymentDiscountPercent: z.number().int().nonnegative(),
  freeMonthsAfterFirstPayment: z.number().int().nonnegative(),
  remainingCapacity: z.number().int().nonnegative().nullish(),
  title: z.string().nullish(),
  description: z.string().nullish(),
  plans: z.array(
    z.object({
      planCode: z.enum(["PERSONAL", "PRO", "BUSINESS"]),
      displayName: z.string(),
      monthlyAmountWon: z.number().int().nonnegative(),
      firstPaymentAmountWon: z.number().int().nonnegative(),
      discountAmountWon: z.number().int().nonnegative(),
      freeMonths: z.number().int().nonnegative(),
      freeBenefitAmountWon: z.number().int().nonnegative(),
      // 정상 월 금액과 첫 결제 금액의 공급가액·부가세 분해. 서버가 주지 않으면 없다.
      amountBreakdown: OptionalAmountBreakdownSchema,
      firstPaymentBreakdown: OptionalAmountBreakdownSchema,
    }),
  ),
});
export type PublicLaunchPaidPromotion = z.infer<typeof PublicLaunchPaidPromotionSchema>;

const optionalPaidPromotion = PublicLaunchPaidPromotionSchema.nullish().catch(undefined);

export const PublicLaunchOfferResponseSchema = z.object({
  published: z.boolean(),
  plans: z.array(
    z.object({
      planCode: z.enum(["PERSONAL", "PRO", "BUSINESS"]),
      displayName: z.string(),
      priceRevision: z.number().int().positive(),
      memberLimit: z.number().int().positive(),
      monthlyAmountWon: z.number().int().nonnegative(),
      vatIncluded: z.boolean(),
      amountBreakdown: OptionalAmountBreakdownSchema,
    }),
  ),
  businessMaxAvailableForInquiry: z.boolean(),
  quoteAcceptanceEnabled: z.boolean(),
  purchaseEnabled: z.boolean(),
  /** 전체 개방 전, 승인된 사무소만 가입 후 결제까지 가는 초기 도입 상태. 서버가 주지 않으면 없는 것으로 본다. */
  limitedIntroduction: z
    .object({ active: z.boolean(), mode: z.string().nullable().optional() })
    .nullish()
    .catch(undefined),
  plannedGeneralPromotion: z
    .object({
      joinedFrom: z.iso.date(),
      joinedThrough: z.iso.date(),
      timeZone: z.literal("Asia/Seoul"),
      freeCalendarMonths: z.number().int().positive(),
    })
    .nullable(),
  launchPaidPromotion: optionalPaidPromotion,
});
export type PublicLaunchOffer = z.infer<typeof PublicLaunchOfferResponseSchema>;

/** 공개 일반 프로모션 정책 요약이다. 서버가 주지 않은 값은 화면이 만들어 내지 않도록 모두 선택으로 둔다. */
export const PublicPromotionPolicySchema = z.object({
  status: z.enum(["ACTIVE", "SCHEDULED", "PAUSED", "ENDED", "NOT_SCHEDULED"]),
  joinedFrom: z.iso.date().nullish(),
  joinedThrough: z.iso.date().nullish(),
  timeZone: z.string().nullish(),
  freeCalendarMonths: z.number().int().nullish(),
  effectiveAt: z.string().nullish(),
  title: z.string().nullish(),
  description: z.string().nullish(),
  remainingCapacity: z.number().int().nonnegative().nullish(),
  launchPaidPromotion: optionalPaidPromotion,
});
export type PublicPromotionPolicy = z.infer<typeof PublicPromotionPolicySchema>;

export const StartCustomerAgreementResponseSchema = z.object({
  agreementId: z.number(),
  status: z.string(),
  freeEndsAt: z.iso.datetime({ offset: true }),
  priceVersion: z.string(),
  priceStartsAt: z.iso.datetime({ offset: true }),
  priceEndsAt: z.iso.datetime({ offset: true }),
  monthlyAmountPreview: z.object({ memberCount: z.number(), amountInclVat: z.number() }),
  conditions: z.object({
    weeklyUseConfirmed: z.boolean(),
    monthlyInterviewConfirmed: z.boolean(),
    casePublicationConsent: z.boolean(),
  }),
  agreementTextVersion: z.string(),
  contractedOn: z.iso.date(),
  ownerAcknowledgedAt: z.iso.datetime({ offset: true }).nullable(),
  version: z.number(),
});
export type StartCustomerAgreementResponse = z.infer<typeof StartCustomerAgreementResponseSchema>;

export const TaxRecipientResponseSchema = z.object({
  registered: z.boolean(),
  recipientId: z.number().nullable(),
  businessNumber: z.string().nullable(),
  companyName: z.string().nullable(),
  representativeName: z.string().nullable(),
  receiverEmail: z.string().nullable(),
  taxType: z.string().nullable(),
  issueRequested: z.boolean(),
  registeredAt: z.iso.datetime({ offset: true }).nullable(),
});
export type TaxRecipientResponse = z.infer<typeof TaxRecipientResponseSchema>;

export const TaxRecipientUpsertRequestSchema = z.object({
  businessNumber: z.string(),
  companyName: z.string(),
  representativeName: z.string(),
  receiverEmail: z.string(),
  taxType: z.string(),
  issueRequested: z.boolean(),
});
export type TaxRecipientUpsertRequest = z.infer<typeof TaxRecipientUpsertRequestSchema>;

export const ArchiveExportResultResponseSchema = z.object({
  exportId: z.number(),
  status: z.string(),
  downloadUrl: z.string().nullable().optional(),
  expiresAt: z.iso.datetime({ offset: true }).nullable().optional(),
  fileExpiresAt: z.iso.datetime({ offset: true }).nullable(),
  failureReason: z.string().nullable().optional(),
});
export type ArchiveExportResultResponse = z.infer<typeof ArchiveExportResultResponseSchema>;

export const ReturnExportResultResponseSchema = z.object({
  exportId: z.number(),
  status: z.string(),
  downloadUrl: z.string().nullable().optional(),
  expiresAt: z.iso.datetime({ offset: true }).nullable().optional(),
  fileExpiresAt: z.iso.datetime({ offset: true }).nullable(),
  failureReason: z.string().nullable().optional(),
});
export type ReturnExportResultResponse = z.infer<typeof ReturnExportResultResponseSchema>;
