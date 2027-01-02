// @vitest-environment jsdom
import { forgetConfirmedSessionPrincipalInTab } from "@/shared/session/session-principal";
import { readFileSync } from "node:fs";
import path from "node:path";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi, onTestFinished } from "vitest";
import { errorResponse, mockErrors } from "@/mocks/error-responses";
import type { SubscriptionCurrent } from "../api/wire";
import {
  billingState,
  buildSubscription,
  buildInvoiceItem,
  openMockPaidPromotion,
  resetBillingState,
  setMockPaidPromotion,
} from "@/mocks/handlers/billing";
import { getMockMe, setMockMe } from "@/mocks/handlers/account";
import { server, startMockServer } from "@/mocks/server";
import { ApiError } from "@/shared/api/api-error";
import { renderOffice } from "@/shared/testing/office-render";
import {
  confirmLaunchPaidPromotionContract,
  contractBody,
  launchPaidPromotionKeys,
  readLaunchPaidPromotion,
  LaunchPaidPromotionSchema,
  type LaunchPaidPromotion,
} from "../api/launch-paid-promotion.api";
import { billingKeys } from "../hooks/billing-queries";
import {
  PAYMENT_RESULT_UNKNOWN_COPY,
  PROMOTION_UNAVAILABLE_COPY,
  applicationJustClosedCopy,
  promotionErrorCopy,
} from "../model/launch-paid-promotion-copy";
import {
  isPromotionCardActionable,
  isPromotionPreFirstPayment,
} from "./launch-paid-promotion-card";
import { SubscriptionScreen } from "./subscription-screen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/billing",
}));

/** 시험에서 값이 있어야 하는 자리를 확인하고 꺼낸다. */
function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error("값이 필요하다");
  return value;
}

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetBillingState();
});

afterAll(() => stopServer());

const DAY_MS = 86_400_000;

function prePayment(card: boolean) {
  billingState.subscription = buildSubscription({
    status: "PRE_PAYMENT",
    plan: "PRO",
    memberCount: 3,
    trialEndsAt: null,
    currentPeriodEnd: null,
    firstBillingScheduledAt: null,
    nextChargeAmount: null,
    paymentMethod: card
      ? { cardIssuer: "시험카드", cardLast4: "1234", registeredAt: new Date().toISOString() }
      : null,
    readiness: { hasValidConsent: false, hasBillingKey: card },
  });
}

function show() {
  return renderOffice(<SubscriptionScreen />, { role: "OWNER" });
}

async function promotionCard() {
  const heading = await screen.findByRole("heading", { name: "출시 프로모션" });
  return heading.closest("section") as HTMLElement;
}

async function confirmPlan(user: ReturnType<typeof userEvent.setup>, name: string) {
  const card = await promotionCard();
  await user.click(within(card).getByRole("radio", { name: (label) => label.startsWith(name) }));
  await within(card).findByText("신청 확정 문구");
  await user.click(within(card).getByRole("checkbox", { name: /신청 확정 문구를 확인했습니다/ }));
  await user.click(within(card).getByRole("button", { name: "이 요금제로 신청 확정" }));
}

describe("출시 유료 프로모션 카드", () => {
  it("서버 기본값(기능 꺼짐)에서는 카드를 보이지 않고 기존 결제 버튼을 그대로 둔다", async () => {
    prePayment(true);
    show();
    expect(await screen.findByRole("button", { name: "지금 결제" })).not.toBeNull();
    expect(screen.queryByRole("heading", { name: "출시 프로모션" })).toBeNull();
  });

  it("이전 서버라 경로가 없으면(404) 카드를 보이지 않는다", async () => {
    prePayment(true);
    server.use(http.get("/api/subscriptions/launch-paid-promotion", () => mockErrors.notFound()));
    show();
    await screen.findByRole("button", { name: "지금 결제" });
    expect(screen.queryByRole("heading", { name: "출시 프로모션" })).toBeNull();
  });

  it.each([1, 3])(
    "V2 무료 %i개월은 서버가 보낸 확인 문구를 각각 선택해야 신청과 결제 동의를 기록한다",
    async (freeMonths) => {
      const user = userEvent.setup();
      prePayment(true);
      openMockPaidPromotion(Date.now(), { freeMonths });
      const endpoint = "/api/subscriptions/launch-paid-promotion";
      const contractPost = vi.fn();
      const consentPost = vi.fn();
      let missingRefundCheck = true;
      const amount = {
        priceRevision: 1,
        policyRevisionId: 7,
        planCode: "PRO",
        planName: "프로",
        memberLimit: 3,
        monthlyAmountWon: 59000,
        vatAmountWon: 5364,
        vatIncluded: true,
        discountPercent: 50,
        firstPaymentAmountWon: 29500,
        firstPaymentVatAmountWon: 2682,
        discountAmountWon: 29500,
        freeMonths,
        freeBenefitAmountWon: 59000 * freeMonths,
        termsVersion: "1.1",
        statementVersion: "LAUNCH_PAID_PROMOTION_CONTRACT_V2",
        statement: "서버 신청 확정 문구. 첫 달 할인입니다.\n정상 요금 전환 동의가 필요합니다.",
        statementHash: "contract-hash",
      };
      const checks = (label: string) => [
        { code: "CHECK_REFUND_TERMS_V2", text: "서버 해지·환불 확인" },
        { code: "CHECK_FIRST_PAYMENT_V2", text: label },
      ];
      const ready = {
        enabled: true,
        state: "READY_FOR_CONSENT",
        contract: {
          ...amount,
          contractId: "2f83e704-1c91-4ddb-9545-49fc85aa4595",
          confirmedAt: freeMonths === 1 ? "2027-01-15T12:00:00+09:00" : "2026-12-12T12:00:00+09:00",
        },
        consent: {
          termsVersion: "1.1",
          statementVersion: "LAUNCH_PAID_PROMOTION_CONSENT_V2",
          statement: "서버 결제 동의 문구",
          statementHash: "consent-hash",
          consented: false,
          checkItems: checks("서버 결제 조건 확인"),
        },
        cardReady: true,
        reconsentRequired: false,
        firstPaymentRequiresExplicitAction: true,
      };
      expect(
        LaunchPaidPromotionSchema.safeParse({
          ...ready,
          state: "CARD_REQUIRED",
          cardReady: false,
          consent: { ...ready.consent, statement: null, statementHash: null },
        }).success,
      ).toBe(true);
      server.use(
        http.get(endpoint, ({ request }) => {
          if (contractPost.mock.calls.length > 0) return HttpResponse.json(ready);
          if (!new URL(request.url).searchParams.has("planCode")) return undefined;
          return HttpResponse.json({
            ...ready,
            state: "ELIGIBLE",
            contract: null,
            consent: null,
            offer: {
              ...amount,
              occupiedSeats: 3,
              termsContentHash: "terms-hash",
              checkItems: missingRefundCheck
                ? [{ code: "CHECK_FIRST_PAYMENT_V2", text: "서버 신청 조건 확인" }]
                : checks("서버 신청 조건 확인"),
            },
          });
        }),
        http.post(`${endpoint}/contract`, async ({ request }) => {
          contractPost(await request.json());
          return HttpResponse.json(ready);
        }),
        http.post(`${endpoint}/consent`, async ({ request }) => {
          consentPost(await request.json());
          return errorResponse(409, "CONSENT_TERMS_MISMATCH", "내용 변경");
        }),
      );
      show();
      const incomplete = within(await promotionCard());
      await user.click(incomplete.getByRole("radio", { name: /프로/ }));
      expect(await incomplete.findByText(/동의 항목을 확인할 수 없습니다/)).not.toBeNull();
      expect(incomplete.queryByRole("button", { name: "이 요금제로 신청 확정" })).toBeNull();
      expect(contractPost).not.toHaveBeenCalled();
      cleanup();
      missingRefundCheck = false;
      show();
      const card = within(await promotionCard());
      await user.click(card.getByRole("radio", { name: /프로/ }));
      const contractCheck = await card.findByRole("checkbox", { name: "서버 신청 조건 확인" });
      const statement = card.getByLabelText("신청 확정 문구");
      expect(statement.textContent).toBe("신청 확정 문구" + amount.statement);
      expect(statement.querySelectorAll("div > p")).toHaveLength(3);
      expect(card.getByRole("link", { name: "청약철회·해지·환불 기준" })).not.toBeNull();
      const confirm = card.getByRole("button", { name: "이 요금제로 신청 확정" });
      expect(contractCheck).toHaveProperty("checked", false);
      await user.click(contractCheck);
      expect(confirm).toHaveProperty("disabled", true);
      expect(contractPost).not.toHaveBeenCalled();
      await user.click(card.getByRole("checkbox", { name: "서버 해지·환불 확인" }));
      await user.click(confirm);
      const purchaseCheck = await card.findByRole("checkbox", { name: "서버 결제 조건 확인" });
      expect(contractPost).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          confirmed: true,
          refundTermsAcknowledged: true,
          statementHash: "contract-hash",
          freeMonths,
          firstPaymentAmountWon: 29500,
        }),
      );
      const consent = card.getByRole("button", { name: "결제 조건 동의 기록" });
      await user.click(card.getByRole("checkbox", { name: "서버 해지·환불 확인" }));
      expect(consent).toHaveProperty("disabled", true);
      await user.click(purchaseCheck);
      await user.click(consent);
      expect(await card.findByText(/최신 조건을 다시 불러왔으니/)).not.toBeNull();
      expect(consentPost).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          confirmed: true,
          refundTermsAcknowledged: true,
          statementHash: "consent-hash",
        }),
      );
      expect(card.getByRole("checkbox", { name: "서버 해지·환불 확인" })).toHaveProperty(
        "checked",
        false,
      );
    },
  );

  describe("동의할 때의 카드 확인", () => {
    const endpoint = "/api/subscriptions/launch-paid-promotion";
    function serveConsent(initial: string | undefined) {
      const state = { card: initial, bodies: [] as Record<string, unknown>[] };
      const current = () => ({
        enabled: true,
        state: "READY_FOR_CONSENT",
        contract: {
          contractId: "2f83e704-1c91-4ddb-9545-49fc85aa4595",
          policyRevisionId: 7,
          planCode: "PRO",
          planName: "프로",
          memberLimit: 3,
          monthlyAmountWon: 59000,
          vatAmountWon: 5364,
          vatIncluded: true,
          discountPercent: 50,
          firstPaymentAmountWon: 29500,
          firstPaymentVatAmountWon: 2682,
          discountAmountWon: 29500,
          freeMonths: 3,
          freeBenefitAmountWon: 177000,
          termsVersion: "1.1",
          statementVersion: "LAUNCH_PAID_PROMOTION_CONTRACT_V1",
          statement: "신청 문구",
          statementHash: "contract-hash",
          confirmedAt: "2026-12-12T12:00:00+09:00",
        },
        consent: {
          termsVersion: "1.1",
          statementVersion: "LAUNCH_PAID_PROMOTION_CONSENT_V1",
          statement: "등록된 카드로 결제하는 데 동의합니다.",
          statementHash: "consent-hash",
          consented: false,
          ...(state.card ? { cardRegisteredAt: state.card } : {}),
        },
        cardReady: true,
        reconsentRequired: false,
        firstPaymentRequiresExplicitAction: true,
      });
      server.use(
        http.get(endpoint, () => HttpResponse.json(current())),
        http.post(`${endpoint}/consent`, async ({ request }) => {
          const body = (await request.json()) as Record<string, unknown>;
          state.bodies.push(body);
          return body.expectedCardRegisteredAt === state.card
            ? HttpResponse.json(current())
            : errorResponse(409, "CONSENT_TERMS_MISMATCH", "카드 변경");
        }),
      );
      return state;
    }

    it("서버가 준 등록 시각을 그대로 보내고, 문구가 같아도 카드가 바뀌었으면 다시 확인받는다", async () => {
      const user = userEvent.setup();
      prePayment(true);
      const first = "2026-12-30T09:00:00.123456+09:00";
      const second = "2026-12-30T10:00:00.654321+09:00";
      const state = serveConsent(first);
      show();
      const card = within(await promotionCard());
      const agree = () => card.findByRole("checkbox", { name: /동의 문구를 확인했고 동의합니다/ });
      await user.click(await agree());
      state.card = second;
      await user.click(card.getByRole("button", { name: "결제 조건 동의 기록" }));
      expect(await card.findByText(/최신 조건을 다시 불러왔으니/)).not.toBeNull();
      expect(state.bodies.map((body) => body.expectedCardRegisteredAt)).toEqual([first]);
      expect(await agree()).toHaveProperty("checked", false);
      await user.click(await agree());
      await user.click(card.getByRole("button", { name: "결제 조건 동의 기록" }));
      await waitFor(() =>
        expect(state.bodies.map((body) => body.expectedCardRegisteredAt)).toEqual([first, second]),
      );
    });

    it("보내기 전에 카드가 바뀐 것을 읽으면 문구가 같아도 체크를 푼다", async () => {
      const user = userEvent.setup();
      prePayment(true);
      const state = serveConsent("2026-12-30T09:00:00.123456+09:00");
      const { queryClient } = show();
      const card = within(await promotionCard());
      const agree = () => card.findByRole("checkbox", { name: /동의 문구를 확인했고 동의합니다/ });
      await user.click(await agree());
      // 같은 카드로 다시 읽으면 확인한 내용을 유지한다.
      await act(() => queryClient.refetchQueries({ queryKey: launchPaidPromotionKeys.all }));
      expect(await agree()).toHaveProperty("checked", true);
      state.card = "2026-12-30T10:00:00.654321+09:00";
      await act(() => queryClient.refetchQueries({ queryKey: launchPaidPromotionKeys.all }));
      await waitFor(async () => expect(await agree()).toHaveProperty("checked", false));
      expect(card.getByRole("button", { name: "결제 조건 동의 기록" })).toHaveProperty(
        "disabled",
        true,
      );
      expect(state.bodies).toEqual([]);
    });

    it("등록 시각을 주지 않는 이전 서버에는 새 값을 보내지 않는다", async () => {
      const user = userEvent.setup();
      prePayment(true);
      const state = serveConsent(undefined);
      show();
      const card = within(await promotionCard());
      await user.click(
        await card.findByRole("checkbox", { name: /동의 문구를 확인했고 동의합니다/ }),
      );
      await user.click(card.getByRole("button", { name: "결제 조건 동의 기록" }));
      await waitFor(() => expect(state.bodies).toHaveLength(1));
      expect(state.bodies[0]).not.toHaveProperty("expectedCardRegisteredAt");
    });
  });

  it.each([
    [3, true],
    [0, false],
  ])("정책과 견적의 무료 기간이 %i개월로 같을 때 신청 가능: %s", async (freeMonths, open) => {
    const user = userEvent.setup();
    prePayment(true);
    openMockPaidPromotion();
    const response = must(await readLaunchPaidPromotion("PRO"));
    const policy = { ...must(response.policy), freeMonths };
    const offer = {
      ...must(response.offer),
      statementVersion: "LAUNCH_PAID_PROMOTION_CONTRACT_V2",
      freeMonths,
    };
    server.use(
      http.get("/api/subscriptions/launch-paid-promotion", ({ request }) =>
        HttpResponse.json(
          new URL(request.url).searchParams.has("planCode")
            ? { ...response, policy, offer }
            : { ...response, policy, offer: null, schedule: null },
        ),
      ),
    );
    show();
    const card = within(await promotionCard());
    await user.click(card.getByRole("radio", { name: /프로/ }));
    if (open) expect(await card.findByLabelText("신청 확정 문구")).not.toBeNull();
    else expect(await card.findByRole("button", { name: "신청 조건 다시 확인" })).not.toBeNull();
    expect(card.queryByLabelText("신청 확정 문구") !== null).toBe(open);
    expect(card.queryByRole("button", { name: "신청 조건 다시 확인" }) !== null).toBe(!open);
  });

  it.each(["마감 후 미개방", "정책 교체", "할인 변경", "무료 기간 변경", "지원 밖 기간"])(
    "%s 응답에 이전 견적이 남아도 신청할 수 없다",
    async (reason) => {
      const user = userEvent.setup();
      prePayment(true);
      openMockPaidPromotion();
      const response = must(await readLaunchPaidPromotion("PRO"));
      const offer = must(response.offer);
      const blocked = {
        ...response,
        offerUnavailableReason: reason === "마감 후 미개방" ? "FEATURE_NOT_OPEN" : null,
        offer: {
          ...offer,
          policyRevisionId:
            reason === "정책 교체" ? offer.policyRevisionId + 1 : offer.policyRevisionId,
          discountPercent: reason === "할인 변경" ? 20 : offer.discountPercent,
          freeMonths: reason === "무료 기간 변경" ? 1 : offer.freeMonths,
          ...(reason === "지원 밖 기간"
            ? { statementVersion: "LAUNCH_PAID_PROMOTION_CONTRACT_V2", freeMonths: 0 }
            : {}),
        },
      };
      server.use(
        http.get("/api/subscriptions/launch-paid-promotion", ({ request }) =>
          new URL(request.url).searchParams.has("planCode")
            ? HttpResponse.json(blocked)
            : undefined,
        ),
      );
      show();
      const card = within(await promotionCard());
      await user.click(card.getByRole("radio", { name: /프로/ }));
      await card.findByRole("button", { name: "신청 조건 다시 확인" });
      expect(card.queryByRole("button", { name: "이 요금제로 신청 확정" })).toBeNull();
      expect(card.queryByLabelText("신청 확정 문구")).toBeNull();
      expect(billingState.paidPromotion.contract).toBeNull();
    },
  );

  it.each([1, 3])(
    "신청 당시 무료 %i개월을 유지하고 첫 결제는 버튼을 눌러야만 진행된다",
    async (freeMonths) => {
      const user = userEvent.setup();
      prePayment(true);
      openMockPaidPromotion(Date.now(), { freeMonths });
      show();
      const card = await promotionCard();
      expect(within(card).getByText("신청 가능")).not.toBeNull();
      expect(
        within(card).getByText(`첫 결제 50% 할인, 이어서 ${freeMonths}개월 무료`),
      ).not.toBeNull();

      await confirmPlan(user, "프로");
      // 계약 확정은 결제가 아니다. 카드가 있으므로 동의 단계로 간다.
      await within(card).findByRole("checkbox", { name: /동의 문구를 확인했고 동의합니다/ });
      expect(billingState.invoices.every((item) => item.amount !== 29500)).toBe(true);
      expect(within(card).getByText(/29,500원 \(부가세/)).not.toBeNull();
      // 구독 현황은 정상가 대신 계약의 할인된 첫 결제액을 보이고 기존 "지금 결제"는 숨긴다.
      expect(await screen.findByText("출시 프로모션 첫 결제 금액")).not.toBeNull();
      expect(screen.queryByRole("button", { name: "지금 결제" })).toBeNull();
      const preview = within(card).getByLabelText("일정 미리보기");
      expect(preview.textContent).toContain("대표가 직접 승인");
      expect(preview.textContent).toContain("별도로 전환에 동의");
      expect(within(card).queryByLabelText("확정 일정")).toBeNull();

      // 계약 확정 뒤 다른 혜택으로 바뀌어도 정상가와 무료 기간은 기존 계약 기준이다.
      setMockPaidPromotion({ freeMonths: freeMonths === 1 ? 3 : 1 });
      await user.click(
        within(card).getByRole("checkbox", { name: /동의 문구를 확인했고 동의합니다/ }),
      );
      await user.click(within(card).getByRole("button", { name: "결제 조건 동의 기록" }));
      const pay = await within(card).findByRole("button", { name: "첫 결제 29,500원 결제하기" });
      expect(billingState.paidPromotion.paidAtMs).toBeNull();

      await user.click(pay);
      const dialog = await screen.findByRole("dialog", { name: "첫 결제를 진행할까요?" });
      expect(dialog.textContent).toContain(`이어서 ${freeMonths}개월은 청구되지 않습니다`);
      expect(dialog.textContent).toContain(`총 ${freeMonths + 1}개월`);
      expect(dialog.textContent).toContain("전체 사용자 최대 3명");
      expect(dialog.textContent).toContain("첫 정상 요금 결제 예정일");
      expect(
        within(dialog)
          .getByRole("link", { name: /구독·결제 약관/ })
          .getAttribute("href"),
      ).toBe("/legal/subscription-terms?version=1.1");
      expect(
        within(dialog).getByRole("link", { name: "청약철회·해지·환불 기준" }).getAttribute("href"),
      ).toBe("/legal/refund-policy");
      await user.click(within(dialog).getByRole("button", { name: "결제하기" }));

      expect(await within(card).findByText(/첫 할인 결제가 완료됐습니다/)).not.toBeNull();
      expect(within(card).getByLabelText("확정 일정")).not.toBeNull();
      expect(within(card).queryByLabelText("일정 미리보기")).toBeNull();
      expect(billingState.invoices[0]?.amount).toBe(29500);
      expect(billingState.subscription.status).toBe("ACTIVE");
    },
  );

  it("카드가 없으면 신청 확정 뒤 카드 등록으로 안내하고 철회할 수 있다", async () => {
    const user = userEvent.setup();
    prePayment(false);
    openMockPaidPromotion();
    show();
    await confirmPlan(user, "프로");
    const card = await promotionCard();
    const link = await within(card).findByRole("link", { name: "카드 등록" });
    expect(link.getAttribute("href")).toBe("/billing/card");
    expect(within(card).getByText("카드 등록 필요")).not.toBeNull();

    await user.click(within(card).getByRole("button", { name: "신청 철회" }));
    const dialog = await screen.findByRole("dialog", { name: "출시 프로모션 신청을 철회할까요?" });
    await user.click(within(dialog).getByRole("button", { name: "철회하기" }));
    expect(
      await within(card).findByText(must(PROMOTION_UNAVAILABLE_COPY.WITHDRAWN)),
    ).not.toBeNull();
    expect(within(card).queryByRole("button", { name: "신청 철회" })).toBeNull();
  });

  it("정원을 넘는 요금제는 서버 사유대로 안내하고 신청 버튼을 보이지 않는다", async () => {
    const user = userEvent.setup();
    prePayment(true);
    openMockPaidPromotion();
    show();
    const card = await promotionCard();
    await user.click(within(card).getByRole("radio", { name: /개인/ }));
    expect(await within(card).findByText(/정원을 넘습니다/)).not.toBeNull();
    expect(within(card).queryByRole("button", { name: "이 요금제로 신청 확정" })).toBeNull();
  });

  it("신청 조건이 비어 있던 요금제를 다시 고르면 나아진 조건을 새로 확인한다", async () => {
    const user = userEvent.setup();
    prePayment(true);
    openMockPaidPromotion();
    show();
    const card = await promotionCard();
    await user.click(within(card).getByRole("radio", { name: /개인/ }));
    expect(await within(card).findByText(/정원을 넘습니다/)).not.toBeNull();
    // 구성원 화면에서 인원을 줄인 뒤 같은 요금제를 다시 고른다.
    billingState.subscription = { ...billingState.subscription, memberCount: 1 };
    await user.click(within(card).getByRole("radio", { name: /개인/ }));
    expect(
      await within(card).findByRole("button", { name: "이 요금제로 신청 확정" }),
    ).not.toBeNull();
    expect(within(card).queryByText(/정원을 넘습니다/)).toBeNull();
  });

  it("신청할 수 있으면 결제 불가 안내 대신 신청 카드 하나로 안내한다", async () => {
    prePayment(false);
    openMockPaidPromotion();
    show();
    await promotionCard();
    expect(await screen.findByText(/지금 출시 프로모션을 신청할 수 있습니다/)).not.toBeNull();
    expect(screen.queryByText(/첫 결제를 진행할 수 없습니다/)).toBeNull();
    expect(screen.queryByRole("button", { name: "지금 결제" })).toBeNull();
    expect(screen.queryByRole("button", { name: "결제 조건 다시 확인" })).toBeNull();
  });

  it("화면을 열어 둔 사이 사무소 결제가 개방되면 새로고침 없이 신청 카드가 나온다", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      prePayment(false);
      show();
      await screen.findByRole("button", { name: "지금 결제" });
      expect(screen.queryByRole("heading", { name: "출시 프로모션" })).toBeNull();
      openMockPaidPromotion();
      await act(() => vi.advanceTimersByTimeAsync(31_000));
      expect(await promotionCard()).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("마감 10분이 지난 뒤 열린 다음 정책도 신규 사무소가 다시 읽는다", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      prePayment(false);
      openMockPaidPromotion(Date.now(), {
        policyStatus: "CLOSED",
        applicationEndsAtMs: Date.now() - 3_600_000,
      });
      show();
      await screen.findByRole("button", { name: "지금 결제" });
      expect(screen.queryByRole("heading", { name: "출시 프로모션" })).toBeNull();
      openMockPaidPromotion(Date.now(), { freeMonths: 1 });
      await act(() => vi.advanceTimersByTimeAsync(31_000));
      expect(
        within(await promotionCard()).getByText("첫 결제 50% 할인, 이어서 1개월 무료"),
      ).toBeTruthy();
      expect(screen.queryByRole("button", { name: "지금 결제" })).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  describe("신청 마감 시각", () => {
    const CONFIRM = "이 요금제로 신청 확정";
    const JUST_CLOSED = applicationJustClosedCopy(true);

    /** 요금제와 확인까지 마쳐 신청 확정 단추가 켜진 상태에서 시작한다. 응답은 시험이 정한 때에만 도착한다. */
    async function readyToConfirm(
      run: (context: {
        endsAt: number;
        card: HTMLElement;
        hold: () => { release: () => void; count: () => number };
        canConfirm: () => boolean;
        to: (ms: number) => Promise<void>;
        refetch: () => void;
        reopen: () => void;
      }) => Promise<void>,
    ) {
      vi.useFakeTimers({ shouldAdvanceTime: false });
      vi.setSystemTime(Math.ceil(Date.now() / 1000) * 1000);
      const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(50)));
      try {
        prePayment(false);
        const endsAt = Date.now() + 60_000;
        openMockPaidPromotion(Date.now(), { applicationEndsAtMs: endsAt });
        let gate: Promise<void> | null = null;
        let held = 0;
        server.use(
          http.get("/api/subscriptions/launch-paid-promotion", async () => {
            if (gate) {
              held += 1;
              await gate;
            }
            return undefined;
          }),
        );
        const { queryClient } = show();
        for (let i = 0; i < 40 && !screen.queryByRole("radio", { name: /^프로/ }); i += 1) {
          await settle();
        }
        const card = screen
          .getByRole("heading", { name: "출시 프로모션" })
          .closest("section") as HTMLElement;
        fireEvent.click(within(card).getByRole("radio", { name: /^프로/ }));
        for (let i = 0; i < 40 && !within(card).queryByText("신청 확정 문구"); i += 1) {
          await settle();
        }
        fireEvent.click(
          within(card).getByRole("checkbox", { name: /신청 확정 문구를 확인했습니다/ }),
        );
        await run({
          endsAt,
          card,
          hold: () => {
            let open = () => {};
            held = 0;
            gate = new Promise<void>((resolve) => {
              open = () => {
                gate = null;
                resolve();
              };
            });
            return { release: open, count: () => held };
          },
          canConfirm: () => {
            const button = within(card).queryByRole<HTMLButtonElement>("button", {
              name: CONFIRM,
            });
            return button !== null && !button.disabled;
          },
          to: (ms) => act(async () => void (await vi.advanceTimersByTimeAsync(ms - Date.now()))),
          refetch: () => void queryClient.refetchQueries({ queryKey: launchPaidPromotionKeys.all }),
          reopen: () => void renderOffice(<SubscriptionScreen />, { role: "OWNER", queryClient }),
        });
      } finally {
        vi.useRealTimers();
      }
    }

    it("마감 1밀리초 전까지는 확정할 수 있고 정각부터 응답을 기다리는 동안은 막는다", () =>
      readyToConfirm(async ({ endsAt, card, hold, canConfirm, to }) => {
        await to(endsAt - 1);
        expect(canConfirm()).toBe(true);
        const response = hold();
        await to(endsAt);
        expect(canConfirm()).toBe(false);
        expect(within(card).getByText("신청 마감 확인 중")).not.toBeNull();
        await to(endsAt + 5_000);
        expect(response.count()).toBeGreaterThan(0);
        expect(canConfirm()).toBe(false);
        setMockPaidPromotion({ policyStatus: "CLOSED" });
        response.release();
        await to(endsAt + 6_000);
        expect(screen.queryByRole("heading", { name: "출시 프로모션" })).toBeNull();
        expect(screen.getByText(JUST_CLOSED)).not.toBeNull();
      }));

    it("마감 직전에 누른 확정을 서버가 마감 뒤에 거절하면 신청되지 않았고 결제도 없다고 알린다", async () => {
      const user = userEvent.setup();
      prePayment(false);
      openMockPaidPromotion();
      const posted = vi.fn();
      server.use(
        http.post("/api/subscriptions/launch-paid-promotion/contract", () => {
          posted();
          setMockPaidPromotion({ policyStatus: "CLOSED" });
          return errorResponse(409, "INVALID_TRANSITION", "신청 기간이 끝났습니다.");
        }),
      );
      show();
      await confirmPlan(user, "프로");
      expect(await screen.findByText(JUST_CLOSED)).not.toBeNull();
      expect(screen.queryByRole("heading", { name: "출시 프로모션" })).toBeNull();
      expect(posted).toHaveBeenCalledTimes(1);
    });

    it("마감된 뒤 다른 탭의 결제가 확인 중이면 결제된 금액이 없다고 말하지 않는다", async () => {
      prePayment(true);
      openMockPaidPromotion();
      const { queryClient } = show();
      await promotionCard();
      setMockPaidPromotion({ policyStatus: "CLOSED" });
      await act(() => queryClient.invalidateQueries({ queryKey: launchPaidPromotionKeys.all }));
      expect(await screen.findByText(JUST_CLOSED)).not.toBeNull();
      billingState.subscription = {
        ...billingState.subscription,
        latestInvoice: { invoiceId: 501, status: "VERIFYING" },
      };
      await act(() => queryClient.invalidateQueries({ queryKey: billingKeys.subscription }));
      expect(await screen.findByText(applicationJustClosedCopy(false))).not.toBeNull();
      expect(screen.queryByText(JUST_CLOSED)).toBeNull();
    });

    it.each(["PROCESSING", "VERIFYING"])(
      "결제 결과를 확인하는 중(%s)에 사무소의 프로모션이 닫혀도 결제 단추를 열지 않고 문의할 곳을 남긴다",
      async (status) => {
        prePayment(true);
        openMockPaidPromotion();
        setMockPaidPromotion({ policyStatus: "CLOSED" });
        billingState.subscription = {
          ...billingState.subscription,
          latestInvoice: { invoiceId: 501, status },
          readiness: { hasValidConsent: true, hasBillingKey: true },
        };
        const { queryClient } = show();
        await waitFor(() =>
          expect(
            queryClient.getQueryData<LaunchPaidPromotion>(launchPaidPromotionKeys.status(null))
              ?.state,
          ).toBe("NOT_AVAILABLE"),
        );
        expect(await screen.findByRole("heading", { name: "결제수단" })).not.toBeNull();
        await waitFor(() => expect(queryClient.isFetching()).toBe(0));
        for (const button of screen.queryAllByRole("button", { name: /지금 결제|결제하기$/ })) {
          expect(
            button.getAttribute("aria-disabled") === "true" || button.hasAttribute("disabled"),
          ).toBe(true);
        }
        expect(screen.getAllByRole("link", { name: /문의/ }).length).toBeGreaterThan(0);
      },
    );

    it("처음부터 신청 기간이 끝나 있던 사무소에는 마감 안내를 따로 보이지 않는다", async () => {
      prePayment(false);
      openMockPaidPromotion();
      setMockPaidPromotion({ policyStatus: "CLOSED" });
      const { queryClient } = show();
      await waitFor(() =>
        expect(
          queryClient.getQueryData<LaunchPaidPromotion>(launchPaidPromotionKeys.status(null))
            ?.unavailableReason,
        ).toBe("APPLICATION_CLOSED"),
      );
      expect(await screen.findByRole("heading", { name: "결제수단" })).not.toBeNull();
      expect(screen.queryByText(JUST_CLOSED)).toBeNull();
    });

    it("마감 전에 보낸 요청의 늦은 응답으로는 신청을 다시 열지 않는다", () =>
      readyToConfirm(async ({ endsAt, card, hold, canConfirm, to, refetch }) => {
        await to(endsAt - 100);
        const early = hold();
        refetch();
        await to(endsAt - 50);
        expect(early.count()).toBeGreaterThan(0);
        await to(endsAt + 200);
        // 마감 전에 보낸 요청은 풀어 주고, 이어서 다시 보내는 요청은 붙잡아 둔다.
        early.release();
        const late = hold();
        await to(endsAt + 1_000);
        expect(late.count()).toBeGreaterThan(0);
        expect(canConfirm()).toBe(false);
        expect(within(card).getByText("신청 마감 확인 중")).not.toBeNull();
        setMockPaidPromotion({ policyStatus: "CLOSED" });
        late.release();
        await to(endsAt + 2_000);
        expect(screen.queryByRole("heading", { name: "출시 프로모션" })).toBeNull();
      }));

    it("마감 뒤 새로 읽은 응답이 아직 신청할 수 있다고 하면 다시 연다", () =>
      readyToConfirm(async ({ endsAt, card, hold, canConfirm, to }) => {
        const response = hold();
        await to(endsAt + 1_000);
        expect(canConfirm()).toBe(false);
        response.release();
        await to(endsAt + 2_000);
        expect(within(card).queryByText("신청 마감 확인 중")).toBeNull();
        expect(within(card).getByText("신청 가능")).not.toBeNull();
        // 조건을 다시 읽었으므로 확인 표시부터 다시 받는다.
        const agree = within(card).getByRole<HTMLInputElement>("checkbox", {
          name: /신청 확정 문구를 확인했습니다/,
        });
        if (!agree.checked) fireEvent.click(agree);
        expect(canConfirm()).toBe(true);
      }));

    it("마감 전에 읽은 캐시로 마감 뒤 다시 들어오면 새 응답이 올 때까지 막는다", () =>
      readyToConfirm(async ({ endsAt, hold, to, refetch, reopen }) => {
        // 마감 직전에 다시 읽어, 다시 들어올 때 보통은 새로 읽지 않는 캐시로 만든다.
        await to(endsAt - 2_000);
        refetch();
        await to(endsAt - 1_000);
        cleanup();
        vi.setSystemTime(endsAt + 1_000);
        const response = hold();
        reopen();
        await to(endsAt + 1_100);
        expect(response.count()).toBeGreaterThan(0);
        expect(screen.getByText("신청 마감 확인 중")).not.toBeNull();
        expect(screen.queryByRole("button", { name: CONFIRM })).toBeNull();
        setMockPaidPromotion({ policyStatus: "CLOSED" });
        response.release();
        await to(endsAt + 2_000);
        expect(screen.queryByRole("heading", { name: "출시 프로모션" })).toBeNull();
      }));
  });

  it("첫 결제 기한이 지나면 서버에서 다시 확인할 때까지 결제를 막고, 아직 된다고 하면 다시 연다", async () => {
    const user = userEvent.setup();
    prePayment(true);
    openMockPaidPromotion();
    const { queryClient } = show();
    await confirmPlan(user, "프로");
    const card = await promotionCard();
    await user.click(
      await within(card).findByRole("checkbox", { name: /동의 문구를 확인했고 동의합니다/ }),
    );
    await user.click(within(card).getByRole("button", { name: "결제 조건 동의 기록" }));
    const pay = { name: "첫 결제 29,500원 결제하기" };
    await waitFor(() =>
      expect(within(card).getByRole("button", pay)).toHaveProperty("disabled", false),
    );
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    server.use(
      http.get("/api/subscriptions/launch-paid-promotion", async () => {
        await held;
        return undefined;
      }),
    );
    // 기한이 곧 끝나는 계약을 읽은 상태에서 기한을 넘긴다. 기한 뒤의 조회는 아직 응답하지 않는다.
    act(() => {
      queryClient.setQueryData<LaunchPaidPromotion>(launchPaidPromotionKeys.status(null), (old) => {
        const current = must(old);
        const firstPaymentDeadlineAt = new Date(Date.now() + 1_000).toISOString();
        return { ...current, contract: { ...must(current.contract), firstPaymentDeadlineAt } };
      });
    });
    expect(within(card).getByRole("button", pay)).toHaveProperty("disabled", false);
    expect(
      await within(card).findByText(/첫 결제 기한이 지나/, undefined, { timeout: 4_000 }),
    ).not.toBeNull();
    expect(within(card).getByRole("button", pay)).toHaveProperty("disabled", true);
    release();
    await waitFor(() =>
      expect(within(card).getByRole("button", pay)).toHaveProperty("disabled", false),
    );
    expect(within(card).queryByText(/첫 결제 기한이 지나/)).toBeNull();
  });

  it("신청을 마친 뒤 프로모션 재조회가 실패해도 다시 확인해 결제 단계로 돌아올 수 있다", async () => {
    const user = userEvent.setup();
    prePayment(true);
    openMockPaidPromotion();
    const { queryClient } = show();
    await confirmPlan(user, "프로");
    const card = await promotionCard();
    const agree = { name: /동의 문구를 확인했고 동의합니다/ };
    await within(card).findByRole("checkbox", agree);
    let failing = true;
    server.use(
      http.get("/api/subscriptions/launch-paid-promotion", () =>
        failing ? mockErrors.maintenance() : undefined,
      ),
    );
    await act(() => queryClient.invalidateQueries({ queryKey: launchPaidPromotionKeys.all }));
    const recheck = await screen.findByRole("button", { name: "프로모션 다시 확인" });
    failing = false;
    await user.click(recheck);
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "프로모션 다시 확인" })).toBeNull(),
    );
    expect(await within(await promotionCard()).findByRole("checkbox", agree)).not.toBeNull();
  });

  it("다른 탭에서 이미 신청했으면 요금제를 고를 때 다음 단계로 넘어간다", async () => {
    const user = userEvent.setup();
    prePayment(false);
    openMockPaidPromotion();
    const first = show();
    await promotionCard();
    // 다른 탭이 신청을 확정한다. 이 탭은 아직 신청 가능 상태를 들고 있다.
    const offer = must((await readLaunchPaidPromotion("PRO"))?.offer);
    await confirmLaunchPaidPromotionContract(
      contractBody(offer, { confirmed: true, refundTermsAcknowledged: true }),
      "other-tab",
    );
    expect(
      first.queryClient.getQueryData<LaunchPaidPromotion>(launchPaidPromotionKeys.status(null))
        ?.state,
    ).toBe("ELIGIBLE");
    await user.click(within(await promotionCard()).getByRole("radio", { name: /프로/ }));
    expect(
      await within(await promotionCard()).findByText(/첫 결제에 쓸 카드를 등록해 주세요/),
    ).not.toBeNull();
  });

  it("서버가 카드 등록을 막으면 등록을 요청하지 않고 이유와 문의 경로만 보인다", async () => {
    const user = userEvent.setup();
    prePayment(false);
    billingState.subscription = {
      ...billingState.subscription,
      readiness: {
        ...billingState.subscription.readiness,
        cardRegistrationAvailable: false,
        cardRegistrationBlockedReason: "FEATURE_NOT_OPEN",
      },
    };
    openMockPaidPromotion();
    show();
    await confirmPlan(user, "프로");
    const card = await promotionCard();
    expect(await within(card).findByText(/카드 등록이 열려 있지 않습니다/)).not.toBeNull();
    expect(
      within(card).getByRole("link", { name: "이용 가능 시점 문의하기" }).getAttribute("href"),
    ).toBe("/support");
    expect(within(card).queryByText(/카드를 등록해 주세요/)).toBeNull();
    expect(within(card).queryByRole("link", { name: "카드 등록" })).toBeNull();
  });

  it("결제 확인창을 연 뒤 카드가 바뀌거나 확인하지 못하면 결제를 보내지 않는다", async () => {
    const user = userEvent.setup();
    prePayment(true);
    openMockPaidPromotion();
    const posted = vi.fn();
    let unavailable = false;
    server.use(
      http.post("/api/subscriptions/first-payment", () => {
        posted();
        return undefined;
      }),
      http.get("/api/subscriptions/current", () =>
        unavailable ? mockErrors.maintenance() : undefined,
      ),
    );
    show();
    const card = await promotionCard();
    await confirmPlan(user, "프로");
    await user.click(
      await within(card).findByRole("checkbox", { name: /동의 문구를 확인했고 동의합니다/ }),
    );
    await user.click(within(card).getByRole("button", { name: "결제 조건 동의 기록" }));
    const pay = { name: "첫 결제 29,500원 결제하기" };
    const openDialog = async () => {
      await waitFor(() =>
        expect(within(card).getByRole("button", pay)).toHaveProperty("disabled", false),
      );
      await user.click(within(card).getByRole("button", pay));
      return screen.findByRole("dialog", { name: "첫 결제를 진행할까요?" });
    };

    // 확인창을 연 뒤 다른 탭에서 카드를 바꾼다.
    const first = await openDialog();
    const method = must(billingState.subscription.paymentMethod);
    billingState.subscription.paymentMethod = {
      ...method,
      cardLast4: "9876",
      registeredAt: new Date().toISOString(),
    };
    await user.click(within(first).getByRole("button", { name: "결제하기" }));
    expect(
      await within(card).findByText(/등록된 카드가 바뀌어 결제를 보내지 않았습니다/),
    ).not.toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(within(card).getByText(/결제 카드 .*9876/)).not.toBeNull();
    expect(posted).not.toHaveBeenCalled();

    // 카드를 확인하지 못해도 보내지 않는다.
    const second = await openDialog();
    expect(second.textContent).toContain("9876");
    unavailable = true;
    await user.click(within(second).getByRole("button", { name: "결제하기" }));
    expect(
      await within(card).findByText(
        /카드를 확인하지 못해 이번 결제 요청은 보내지 않았습니다/,
        undefined,
        {
          timeout: 5000,
        },
      ),
    ).not.toBeNull();
    expect(posted).not.toHaveBeenCalled();

    // 카드가 해제됐으면 확인창을 열지 않는다.
    unavailable = false;
    const replaced = billingState.subscription.paymentMethod;
    billingState.subscription.paymentMethod = null;
    await user.click(within(card).getByRole("button", pay));
    expect(
      await within(card).findByText(/등록된 카드가 없어 이번 결제 요청은 보내지 않았습니다/),
    ).not.toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(posted).not.toHaveBeenCalled();

    // 다시 확인되면 바뀐 카드로 한 번만 보낸다.
    billingState.subscription.paymentMethod = replaced;
    const third = await openDialog();
    await user.click(within(third).getByRole("button", { name: "결제하기" }));
    await waitFor(() => expect(posted).toHaveBeenCalledTimes(1));
  });

  it("진행 중이던 구독 조회의 옛 카드 응답으로 결제를 보내지 않고, 화면을 떠나면 새로 보내지 않는다", async () => {
    const user = userEvent.setup();
    prePayment(true);
    openMockPaidPromotion();
    const posted = vi.fn();
    const held: Array<() => void> = [];
    let hold = false;
    server.use(
      http.post("/api/subscriptions/first-payment", () => {
        posted();
        return undefined;
      }),
      http.get("/api/subscriptions/current", async () => {
        const snapshot = structuredClone(billingState.subscription);
        if (hold) await new Promise<void>((resolve) => held.push(resolve));
        return HttpResponse.json(snapshot);
      }),
    );
    const { queryClient, unmount } = show();
    const card = await promotionCard();
    await confirmPlan(user, "프로");
    await user.click(
      await within(card).findByRole("checkbox", { name: /동의 문구를 확인했고 동의합니다/ }),
    );
    await user.click(within(card).getByRole("button", { name: "결제 조건 동의 기록" }));
    const pay = { name: "첫 결제 29,500원 결제하기" };
    const openDialog = async () => {
      await waitFor(() =>
        expect(within(card).getByRole("button", pay)).toHaveProperty("disabled", false),
      );
      await user.click(within(card).getByRole("button", pay));
      return screen.findByRole("dialog", { name: "첫 결제를 진행할까요?" });
    };
    const first = await openDialog();

    // 옛 카드를 읽은 조회가 응답을 기다리는 사이 다른 탭에서 카드를 바꾼다.
    hold = true;
    void queryClient.invalidateQueries({ queryKey: ["billing", "subscription"] });
    await waitFor(() => expect(held).toHaveLength(1));
    hold = false;
    billingState.subscription.paymentMethod = {
      ...must(billingState.subscription.paymentMethod),
      cardLast4: "9876",
      registeredAt: new Date().toISOString(),
    };
    await user.click(within(first).getByRole("button", { name: "결제하기" }));
    expect(await within(card).findByText(/등록된 카드가 바뀌어/)).not.toBeNull();
    must(held[0])();
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(within(card).getByText(/결제 카드 .*9876/)).not.toBeNull();
    expect(posted).not.toHaveBeenCalled();

    // 카드를 확인하는 사이 화면을 떠난다.
    const second = await openDialog();
    hold = true;
    await user.click(within(second).getByRole("button", { name: "결제하기" }));
    await waitFor(() => expect(held).toHaveLength(2));
    unmount();
    const written = vi.spyOn(queryClient, "setQueryData");
    const cancelled = vi.spyOn(queryClient, "cancelQueries");
    must(held[1])();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(posted).not.toHaveBeenCalled();
    // 떠난 화면의 늦은 응답이 새 화면의 조회를 취소하거나 정보를 덮지 않는다.
    expect(written).not.toHaveBeenCalled();
    expect(cancelled).not.toHaveBeenCalled();
  });

  it("구독 정보를 다시 읽는 중에 결제해도 같은 카드이면 결제를 한 번 보낸다", async () => {
    const user = userEvent.setup();
    prePayment(true);
    openMockPaidPromotion();
    const posted = vi.fn();
    const held: Array<() => void> = [];
    let hold = false;
    server.use(
      http.post("/api/subscriptions/first-payment", () => {
        posted();
        return undefined;
      }),
      http.get("/api/subscriptions/current", async () => {
        const snapshot = structuredClone(billingState.subscription);
        if (hold) await new Promise<void>((resolve) => held.push(resolve));
        return HttpResponse.json(snapshot);
      }),
    );
    const { queryClient } = show();
    const card = await promotionCard();
    await confirmPlan(user, "프로");
    await user.click(
      await within(card).findByRole("checkbox", { name: /동의 문구를 확인했고 동의합니다/ }),
    );
    await user.click(within(card).getByRole("button", { name: "결제 조건 동의 기록" }));
    const pay = await within(card).findByRole("button", { name: "첫 결제 29,500원 결제하기" });
    await waitFor(() => expect(pay).toHaveProperty("disabled", false));
    await user.click(pay);
    const dialog = await screen.findByRole("dialog", { name: "첫 결제를 진행할까요?" });
    hold = true;
    void queryClient.invalidateQueries({ queryKey: ["billing", "subscription"] });
    await waitFor(() => expect(held).toHaveLength(1));
    hold = false;
    await user.click(within(dialog).getByRole("button", { name: "결제하기" }));
    await waitFor(() => expect(posted).toHaveBeenCalledTimes(1));
    must(held[0])();
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(posted).toHaveBeenCalledTimes(1);
  });

  it("카드를 확인하는 사이 로그인이 바뀌거나 화면이 더 새로운 카드를 받으면 결제를 보내지 않는다", async () => {
    const user = userEvent.setup();
    prePayment(true);
    openMockPaidPromotion();
    const posted = vi.fn();
    const held: Array<() => void> = [];
    let hold = false;
    server.use(
      http.post("/api/subscriptions/first-payment", () => {
        posted();
        return undefined;
      }),
      http.get("/api/subscriptions/current", async () => {
        const snapshot = structuredClone(billingState.subscription);
        if (hold) await new Promise<void>((resolve) => held.push(resolve));
        return HttpResponse.json(snapshot);
      }),
    );
    const { queryClient } = show();
    const card = await promotionCard();
    await confirmPlan(user, "프로");
    await user.click(
      await within(card).findByRole("checkbox", { name: /동의 문구를 확인했고 동의합니다/ }),
    );
    await user.click(within(card).getByRole("button", { name: "결제 조건 동의 기록" }));
    const pay = { name: "첫 결제 29,500원 결제하기" };
    const confirmPay = async () => {
      await waitFor(() =>
        expect(within(card).getByRole("button", pay)).toHaveProperty("disabled", false),
      );
      await user.click(within(card).getByRole("button", pay));
      const dialog = await screen.findByRole("dialog", { name: "첫 결제를 진행할까요?" });
      const before = held.length;
      hold = true;
      await user.click(within(dialog).getByRole("button", { name: "결제하기" }));
      await waitFor(() => expect(held).toHaveLength(before + 1));
      hold = false;
      return must(held[before]);
    };

    const releaseCard = await confirmPay();
    billingState.subscription.paymentMethod = {
      ...must(billingState.subscription.paymentMethod),
      cardLast4: "9876",
      registeredAt: new Date().toISOString(),
    };
    await act(() => queryClient.invalidateQueries({ queryKey: ["billing", "subscription"] }));
    releaseCard();
    expect(await within(card).findByText(/결제에 쓸 카드를 확인하지 못해/)).not.toBeNull();
    expect(within(card).getByText(/결제 카드 .*9876/)).not.toBeNull();

    const releaseSession = await confirmPay();
    const written = vi.spyOn(queryClient, "setQueryData");
    forgetConfirmedSessionPrincipalInTab("member");
    releaseSession();
    expect(await within(card).findByText(/결제에 쓸 카드를 확인하지 못해/)).not.toBeNull();
    expect(written).not.toHaveBeenCalled();
    expect(posted).not.toHaveBeenCalled();
  });

  it("카카오로만 가입한 대표에게 신청 전에 이메일 인증을 안내하고 인증하면 안내를 없앤다", async () => {
    prePayment(false);
    openMockPaidPromotion();
    const original = getMockMe();
    onTestFinished(() => setMockMe(original));
    setMockMe({ ...original, email: null, loginMethods: ["KAKAO"] });
    const { queryClient } = show();
    const link = await within(await promotionCard()).findByRole("link", {
      name: "이메일 인증하기",
    });
    expect(link.getAttribute("href")).toBe("/settings/login-methods");
    // 이메일 로그인이 있어도 인증 전이면 서버가 받지 않으므로 안내를 남긴다.
    setMockMe({ ...original, loginMethods: ["KAKAO", "EMAIL"], emailVerified: false });
    await act(() => queryClient.invalidateQueries({ queryKey: ["auth", "me"] }));
    expect(screen.getByRole("link", { name: "이메일 인증하기" })).not.toBeNull();
    setMockMe({ ...original, loginMethods: ["KAKAO", "EMAIL"] });
    await act(() => queryClient.invalidateQueries({ queryKey: ["auth", "me"] }));
    await waitFor(() => expect(screen.queryByRole("link", { name: "이메일 인증하기" })).toBeNull());
  });

  it("이메일로 가입한 대표에게는 이메일 인증을 안내하지 않는다", async () => {
    prePayment(false);
    openMockPaidPromotion();
    const { queryClient } = show();
    await promotionCard();
    await waitFor(() => expect(queryClient.getQueryData(["auth", "me"])).toBeDefined());
    expect(screen.queryByRole("link", { name: "이메일 인증하기" })).toBeNull();
  });

  it("뒤에서 상태를 다시 읽는 동안에도 요금제 선택 칸의 초점을 잃지 않고, 신청은 다 읽은 뒤에만 확정한다", async () => {
    prePayment(false);
    openMockPaidPromotion();
    const { queryClient } = show();
    const radio = await screen.findByRole("radio", { name: /^프로/ });
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    server.use(
      http.get("/api/subscriptions/launch-paid-promotion", async ({ request }) => {
        if (!new URL(request.url).searchParams.has("planCode")) await held;
      }),
    );
    radio.focus();
    void queryClient.invalidateQueries({
      queryKey: launchPaidPromotionKeys.status(null),
      exact: true,
    });
    await waitFor(() => expect(queryClient.isFetching()).toBeGreaterThan(0));
    expect(document.activeElement).toBe(radio);
    expect(radio.hasAttribute("disabled")).toBe(false);
    await userEvent.setup().click(radio);
    await waitFor(() =>
      expect(
        queryClient.getQueryData<LaunchPaidPromotion>(launchPaidPromotionKeys.status("PRO"))?.offer,
      ).toBeTruthy(),
    );
    expect(screen.queryByRole("button", { name: "이 요금제로 신청 확정" })).toBeNull();
    // 아직 모르는 것을 신청할 수 없다고 단정하지 않는다.
    expect(await screen.findByText("신청할 수 있는지 다시 확인하는 중입니다.")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "신청 조건 다시 확인" })).toBeNull();
    release();
    expect(await screen.findByRole("button", { name: "이 요금제로 신청 확정" })).not.toBeNull();
  });

  it("받아 둔 신청 조건의 재조회가 실패해도 같은 요금제를 다시 고르면 복구된다", async () => {
    const user = userEvent.setup();
    prePayment(true);
    openMockPaidPromotion();
    const { queryClient } = show();
    const card = await promotionCard();
    await user.click(within(card).getByRole("radio", { name: /프로/ }));
    await within(card).findByRole("button", { name: "이 요금제로 신청 확정" });
    let failing = true;
    server.use(
      http.get("/api/subscriptions/launch-paid-promotion", ({ request }) =>
        failing && new URL(request.url).search !== "" ? mockErrors.maintenance() : undefined,
      ),
    );
    await act(() =>
      queryClient.invalidateQueries({ queryKey: launchPaidPromotionKeys.status("PRO") }),
    );
    expect(await within(card).findByText(/신청 조건을 불러오지 못했습니다/)).not.toBeNull();
    failing = false;
    await user.click(within(card).getByRole("radio", { name: /프로/ }));
    expect(
      await within(card).findByRole("button", { name: "이 요금제로 신청 확정" }),
    ).not.toBeNull();
  });

  it("조건 불일치(CONSENT_TERMS_MISMATCH)면 안내하고 최신 조건을 다시 읽는다", async () => {
    const user = userEvent.setup();
    prePayment(true);
    openMockPaidPromotion();
    let reads = 0;
    server.use(
      http.get("/api/subscriptions/launch-paid-promotion", () => {
        reads += 1;
        return undefined;
      }),
      http.post("/api/subscriptions/launch-paid-promotion/contract", () =>
        errorResponse(409, "CONSENT_TERMS_MISMATCH", "조건이 다릅니다."),
      ),
    );
    show();
    const card = await promotionCard();
    await user.click(within(card).getByRole("radio", { name: /프로/ }));
    await within(card).findByText("신청 확정 문구");
    await user.click(within(card).getByRole("checkbox", { name: /신청 확정 문구를 확인했습니다/ }));
    const before = reads;
    await user.click(within(card).getByRole("button", { name: "이 요금제로 신청 확정" }));
    expect(await within(card).findByText(/최신 조건을 다시 불러왔으니/)).not.toBeNull();
    await waitFor(() => expect(reads).toBeGreaterThan(before));
    expect(
      (
        within(card).getByRole("checkbox", {
          name: /신청 확정 문구를 확인했습니다/,
        }) as HTMLInputElement
      ).checked,
    ).toBe(false);
  });

  it("첫 결제가 승인되지 않으면(PAYMENT_FAILED) 다시 결제하기 전에 결제 내역을 확인하게 한다", async () => {
    const user = userEvent.setup();
    prePayment(true);
    openMockPaidPromotion();
    show();
    await confirmPlan(user, "프로");
    const card = await promotionCard();
    await user.click(
      await within(card).findByRole("checkbox", { name: /동의 문구를 확인했고 동의합니다/ }),
    );
    await user.click(within(card).getByRole("button", { name: "결제 조건 동의 기록" }));
    await user.click(await within(card).findByRole("button", { name: /결제하기$/ }));
    server.use(
      http.post("/api/subscriptions/first-payment", async ({ request }) => {
        expect(await request.json()).toEqual({
          contractId: must(billingState.paidPromotion.contract).contractId,
          expectedPriceRevision: 1,
          expectedAmountWon: 29500,
        });
        return errorResponse(402, "PAYMENT_FAILED", "승인 거절");
      }),
    );
    const dialog = await screen.findByRole("dialog", { name: "첫 결제를 진행할까요?" });
    await user.click(within(dialog).getByRole("button", { name: "결제하기" }));
    const declined = await within(card).findByText(/카드사에서 결제를 승인하지 않았습니다/);
    expect(declined.textContent).toContain("결제 내역을 확인해 주세요");
    expect(declined.textContent).not.toContain("결제된 금액은 없습니다");
  });

  it("결제사 확인 중이면 확인 중 안내와 다시 확인 버튼을 보인다", async () => {
    const user = userEvent.setup();
    prePayment(true);
    openMockPaidPromotion(Date.now(), { nextPaymentResult: "VERIFYING" });
    show();
    await confirmPlan(user, "프로");
    const card = await promotionCard();
    await user.click(
      await within(card).findByRole("checkbox", { name: /동의 문구를 확인했고 동의합니다/ }),
    );
    await user.click(within(card).getByRole("button", { name: "결제 조건 동의 기록" }));
    await user.click(await within(card).findByRole("button", { name: /결제하기$/ }));
    const dialog = await screen.findByRole("dialog", { name: "첫 결제를 진행할까요?" });
    await user.click(within(dialog).getByRole("button", { name: "결제하기" }));
    expect(await within(card).findByText(/첫 결제 결과를 확인하고 있습니다/)).not.toBeNull();
    expect(within(card).getByRole("button", { name: "결제 결과 다시 확인" })).not.toBeNull();
    expect(
      within(card).getByRole("link", { name: "결제 확인 문의하기" }).getAttribute("href"),
    ).toBe("/support");
    expect(within(card).queryByRole("button", { name: /결제하기$/ })).toBeNull();
    expect(within(card).queryByRole("button", { name: "신청 철회" })).toBeNull();
  });

  it("무료 기간에는 무료 종료일과 정상 요금 재개 예정일을 확정 일정으로 보인다", async () => {
    const user = userEvent.setup();
    prePayment(true);
    openMockPaidPromotion();
    show();
    await confirmPlan(user, "프로");
    const card = await promotionCard();
    await user.click(
      await within(card).findByRole("checkbox", { name: /동의 문구를 확인했고 동의합니다/ }),
    );
    await user.click(within(card).getByRole("button", { name: "결제 조건 동의 기록" }));
    await within(card).findByRole("button", { name: /결제하기$/ });
    cleanup();
    // 첫 결제가 40일 전에 승인된 사무소로 바꾼다(할인 1개월이 지나 무료 기간).
    setMockPaidPromotion({ paidAtMs: Date.now() - 40 * DAY_MS });
    billingState.subscription = {
      ...billingState.subscription,
      status: "ACTIVE",
      nextChargeAt: null,
      nextChargeAmount: null,
    };
    show();
    const again = await promotionCard();
    expect(await within(again).findByText("무료 종료일")).not.toBeNull();
    // 구독 현황 머리줄은 프로모션 계약의 요금제와 정원을 보이고, 다음 결제일이 없으면 서버 날짜로 전환 동의 시점을 알린다.
    const statusCard = screen.getByRole("heading", { name: "구독 현황" }).closest("section");
    if (!statusCard) throw new Error("구독 현황 카드를 찾지 못했습니다");
    expect(within(statusCard).getByText(/프로 · 전체 사용자 최대 3명/)).not.toBeNull();
    expect(screen.queryByText("다음 결제 정보가 없습니다.")).toBeNull();
    expect(
      screen.getByText(/무료 기간은 .+까지이며, 정상 요금은 .+부터 전환 동의가 필요합니다/),
    ).not.toBeNull();
    // 좌석 약정이 없어도(LEGACY) 프로모션 정원을 서비스 이용 인원 카드에 보인다.
    expect(screen.queryByText("정액제 사용자 정원 계약은 아직 적용되지 않았습니다.")).toBeNull();
    expect(within(again).getByText("전환 동의 시 정상 요금 결제일")).not.toBeNull();
    // 할인 결제 기간의 끝과 무료 기간의 시작은 같은 시각이므로 날짜만 겹쳐 보이지 않게 시각과 "전까지"를 쓴다.
    const paid = within(again).getByText("할인 결제 기간").nextElementSibling?.textContent ?? "";
    expect(paid).toMatch(/(오전|오후) \d{1,2}:\d{2}부터 .+(오전|오후) \d{1,2}:\d{2} 전까지$/);
    expect(within(again).getAllByText("무료 기간").length).toBeGreaterThan(0);
    expect(within(again).getByLabelText("확정 일정")).not.toBeNull();
    expect(within(again).queryByRole("button", { name: "신청 철회" })).toBeNull();
    expect(
      within(again).getByText(/동의가 없으면 예정된 자동결제는 진행되지 않습니다/),
    ).not.toBeNull();
    expect(within(again).queryByRole("button", { name: "정상 요금 전환 동의 기록" })).toBeNull();
    // 철회된 계약은 정원·요금제와 전환 동의 안내에 쓰지 않는다.
    cleanup();
    const contract = billingState.paidPromotion.contract;
    if (!contract) throw new Error("시험 계약이 없다");
    setMockPaidPromotion({ contract: { ...contract, withdrawnAt: new Date().toISOString() } });
    show();
    const heading = await screen.findByRole("heading", { name: "구독 현황" });
    const withdrawnCard = heading.closest("section");
    if (!withdrawnCard) throw new Error("구독 현황 카드를 찾지 못했습니다");
    // 조회가 끝난 뒤에도 안내가 없어야 하므로 기본 문구가 보이고 요청이 정리될 시간을 둔다.
    await screen.findByText("다음 결제 정보가 없습니다.");
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(screen.queryByText(/무료 기간은 .+까지이며/)).toBeNull();
    expect(within(withdrawnCard).queryByText(/프로 · 전체 사용자 최대 3명/)).toBeNull();
  });

  it("첫 결제 전액 환불로 종료된 계약은 정상 요금 전환 동의를 요구하지 않고 종료 안내만 보인다", async () => {
    const user = userEvent.setup();
    prePayment(true);
    openMockPaidPromotion();
    show();
    await confirmPlan(user, "프로");
    await within(await promotionCard()).findByRole("button", { name: "결제 조건 동의 기록" });
    cleanup();
    setMockPaidPromotion({ paidAtMs: Date.now() - 40 * DAY_MS, closedByRefund: true });
    billingState.subscription = {
      ...billingState.subscription,
      status: "ENDED",
      isInReturnPeriod: true,
      canRetryPayment: true,
      readiness: { hasValidConsent: true, hasBillingKey: true },
      latestInvoice: { invoiceId: 501, status: "FAILED" },
      outstandingAmount: 59900,
      nextChargeAmount: null,
    };
    billingState.invoices = [buildInvoiceItem({ invoiceId: 501, status: "FAILED" })];
    const posts = vi.fn();
    server.use(
      http.post(/\/api\/subscriptions\/retry-payment(?:\/confirmed)?$/, () => {
        posts();
        return HttpResponse.error();
      }),
    );
    show();
    const card = await promotionCard();
    expect(
      await within(card).findByText(must(PROMOTION_UNAVAILABLE_COPY.CLOSED_BY_REFUND)),
    ).not.toBeNull();
    const retryButton = screen.queryByRole("button", { name: "다시 구독하기" });
    if (retryButton) await userEvent.setup().click(retryButton);
    expect(retryButton).toBeNull();
    expect(posts).not.toHaveBeenCalled();
    expect(screen.queryByRole("link", { name: "구독 구매 동의하기" })).toBeNull();
    expect(screen.queryByRole("link", { name: "구독 구매 동의" })).toBeNull();
    expect(within(card).queryByText(/전환 동의를 기록해 주세요/)).toBeNull();
    expect(within(card).queryByText(/예정된 자동결제는 진행되지 않습니다/)).toBeNull();
    expect(within(card).queryByRole("button", { name: "정상 요금 전환 동의 기록" })).toBeNull();
    expect(within(card).queryByRole("button", { name: "신청 철회" })).toBeNull();
  });

  it("정상가 전환 30일 안에 서버 문구를 보여 주고 동의만 기록한다", async () => {
    const user = userEvent.setup();
    prePayment(true);
    openMockPaidPromotion();
    show();
    await confirmPlan(user, "프로");
    await within(await promotionCard()).findByRole("button", { name: "결제 조건 동의 기록" });
    cleanup();
    setMockPaidPromotion({ paidAtMs: Date.now() - 100 * DAY_MS });
    billingState.subscription = { ...billingState.subscription, status: "ACTIVE" };
    const charge = vi.fn();
    server.use(
      http.post("/api/subscriptions/first-payment", () => {
        charge();
        return mockErrors.server();
      }),
    );
    show();
    const card = await promotionCard();
    const notice = within(card).getByRole("region", { name: "동의할 문구" });
    expect(notice.textContent).toContain("59,000원");
    expect(notice.textContent).toContain("등록한 카드");
    expect(notice.textContent).toContain("해지를 예약");
    const submit = within(card).getByRole("button", { name: "정상 요금 전환 동의 기록" });
    expect(submit).toHaveProperty("disabled", true);
    await user.click(within(card).getByRole("checkbox", { name: /정상 요금 전환일/ }));
    await user.click(submit);
    expect(await within(card).findByText("정상 요금 전환 동의가 기록되었습니다.")).not.toBeNull();
    expect(within(card).queryByRole("button", { name: "정상 요금 전환 동의 기록" })).toBeNull();
    expect(charge).not.toHaveBeenCalled();
  });

  it("전환 동의 기간 전에 다시 받는 결제 동의를 전환 동의라고 하지 않는다", async () => {
    const user = userEvent.setup();
    prePayment(true);
    openMockPaidPromotion();
    show();
    await confirmPlan(user, "프로");
    await within(await promotionCard()).findByRole("button", { name: "결제 조건 동의 기록" });
    cleanup();
    setMockPaidPromotion({ paidAtMs: Date.now() - 100 * DAY_MS });
    billingState.subscription = { ...billingState.subscription, status: "ACTIVE" };
    const current = must(await readLaunchPaidPromotion(null));
    const opensAt = new Date(Date.now() + 10 * DAY_MS).toISOString();
    server.use(
      http.get("/api/subscriptions/launch-paid-promotion", () =>
        HttpResponse.json({
          ...current,
          reconsentRequired: true,
          cardReady: true,
          // 서버는 전환 동의 기간 전이면 재동의 문구를 보낸다.
          consent: {
            ...must(current.consent),
            statementVersion: "FLAT_RATE_PAID_RECONSENT_V1",
            statement: "시험용 재동의 문구입니다.",
          },
          schedule: { ...must(current.schedule), renewalConsentOpensAt: opensAt },
        }),
      ),
    );
    show();
    const card = within(await promotionCard());
    expect(await card.findByRole("button", { name: "결제 조건 동의 기록" })).not.toBeNull();
    expect(card.queryByRole("button", { name: "정상 요금 전환 동의 기록" })).toBeNull();
    expect(card.getByText(/이전 결제 동의를 더 이상 쓸 수 없어/)).not.toBeNull();
  });

  it.each([
    [
      "느려도 서버가 전환 동의 문구를 주면",
      "LAUNCH_RENEWAL_CONSENT_V2",
      "",
      1,
      "정상 요금 전환 동의 기록",
    ],
    [
      "느려도 V1 서버가 재동의 이름으로 전환 동의 본문을 주면",
      "FLAT_RATE_PAID_RECONSENT_V1",
      "최초 정상 월 구독료 전환 동의. ",
      1,
      "정상 요금 전환 동의 기록",
    ],
    [
      "빨라도 서버가 재동의 문구를 주면",
      "FLAT_RATE_PAID_RECONSENT_V1",
      "",
      -1,
      "결제 조건 동의 기록",
    ],
  ])(
    "이 기기의 시계가 %s 그 동의로 안내한다",
    async (_name, statementVersion, head, days, button) => {
      const user = userEvent.setup();
      prePayment(true);
      openMockPaidPromotion();
      show();
      await confirmPlan(user, "프로");
      await within(await promotionCard()).findByRole("button", { name: "결제 조건 동의 기록" });
      cleanup();
      setMockPaidPromotion({ paidAtMs: Date.now() - 100 * DAY_MS });
      billingState.subscription = { ...billingState.subscription, status: "ACTIVE" };
      const current = must(await readLaunchPaidPromotion(null));
      const opensAt = new Date(Date.now() + days * DAY_MS).toISOString();
      server.use(
        http.get("/api/subscriptions/launch-paid-promotion", () =>
          HttpResponse.json({
            ...current,
            reconsentRequired: true,
            cardReady: true,
            consent: {
              ...must(current.consent),
              statementVersion,
              statement: `${head}시험용 결제 조건 문구입니다.`,
              checkItems: statementVersion.endsWith("_V2")
                ? [
                    { code: "CHECK_CONVERSION_V2", text: "정상 요금 전환을 확인했습니다." },
                    { code: "CHECK_REFUND_TERMS_V2", text: "환불 기준을 확인했습니다." },
                  ]
                : undefined,
            },
            schedule: { ...must(current.schedule), renewalConsentOpensAt: opensAt },
          }),
        ),
      );
      show();
      const card = within(await promotionCard());
      expect(await card.findByRole("button", { name: button })).not.toBeNull();
      expect(card.queryByText(/동의 항목을 확인할 수 없습니다/)).toBeNull();
    },
  );

  it("전환 동의 시작과 만료를 지나면 서버에서 새 일정을 읽고 이전 동의 입력을 남기지 않는다", async () => {
    const user = userEvent.setup();
    prePayment(true);
    openMockPaidPromotion();
    show();
    await confirmPlan(user, "프로");
    await within(await promotionCard()).findByRole("button", { name: "결제 조건 동의 기록" });
    cleanup();
    setMockPaidPromotion({ paidAtMs: Date.now() - 100 * DAY_MS });
    billingState.subscription = { ...billingState.subscription, status: "ACTIVE" };
    const current = must(await readLaunchPaidPromotion(null));
    const schedule = must(current.schedule);
    const consent = must(current.consent);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const start = Date.now() + 10_000;
    const end = start + 10_000;
    try {
      server.use(
        http.get("/api/subscriptions/launch-paid-promotion", () => {
          const open = Date.now() >= start && Date.now() < end;
          return HttpResponse.json({
            ...current,
            state: Date.now() >= end ? "NORMAL_BILLING" : "FREE_PERIOD",
            reconsentRequired: open,
            schedule: {
              ...schedule,
              renewalConsentOpensAt: new Date(start).toISOString(),
              renewalConsentExpiresAt: new Date(end).toISOString(),
            },
            consent: open ? consent : { ...consent, statement: null, statementHash: null },
          });
        }),
      );
      show();
      const card = within(await promotionCard());
      const button = { name: "정상 요금 전환 동의 기록" };
      expect(card.queryByRole("button", button)).toBeNull();
      await act(() => vi.advanceTimersByTimeAsync(10_100));
      expect(await card.findByRole("button", button)).toBeTruthy();
      await act(() => vi.advanceTimersByTimeAsync(10_100));
      expect(await card.findByText("정상 요금 전환 동의 미완료")).toBeTruthy();
      expect(card.queryByRole("button", button)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("전환 동의 시작을 지나 다시 읽지 못하면 동의는 받지 않고 마지막으로 확인한 기간과 요금을 남긴다", async () => {
    const user = userEvent.setup();
    prePayment(true);
    openMockPaidPromotion();
    show();
    await confirmPlan(user, "프로");
    await within(await promotionCard()).findByRole("button", { name: "결제 조건 동의 기록" });
    cleanup();
    setMockPaidPromotion({ paidAtMs: Date.now() - 100 * DAY_MS });
    billingState.subscription = { ...billingState.subscription, status: "ACTIVE" };
    const current = must(await readLaunchPaidPromotion(null));
    const schedule = must(current.schedule);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const start = Date.now() + 10_000;
    try {
      server.use(
        http.get("/api/subscriptions/launch-paid-promotion", () =>
          Date.now() >= start
            ? HttpResponse.error()
            : HttpResponse.json({
                ...current,
                state: "FREE_PERIOD",
                reconsentRequired: false,
                schedule: {
                  ...schedule,
                  renewalConsentOpensAt: new Date(start).toISOString(),
                  renewalConsentExpiresAt: new Date(start + DAY_MS).toISOString(),
                },
              }),
        ),
      );
      show();
      const card = within(await promotionCard());
      expect(card.getByText("무료 종료일")).not.toBeNull();
      expect(card.queryByText(/마지막으로 확인한 것입니다/)).toBeNull();
      await act(() => vi.advanceTimersByTimeAsync(10_100));
      expect(await card.findByText(/마지막으로 확인한 것입니다/)).not.toBeNull();
      // 기한과 동의하지 않을 때의 결과는 남긴다.
      expect(card.getByText(/전 ?까지 전환 동의를 기록해 주세요\./)).not.toBeNull();
      expect(card.getByText("무료 종료일")).not.toBeNull();
      expect(card.getByText("정상 월 이용료")).not.toBeNull();
      expect(card.queryByRole("button", { name: "정상 요금 전환 동의 기록" })).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ["전환 동의 전에 PC 시각이 빨라 이용 기간이 지난 것처럼 보여도", "open"],
    ["무료 기간이 끝났는데 프로모션을 읽지 못해도", "unread"],
    ["전환 동의를 기록한 뒤 구독을 다시 읽지 못해도", "consented"],
  ])(
    "%s 이용이 계속된다거나 자동결제가 없다고 단정하지 않는다",
    async (_, situation) => {
      const user = userEvent.setup();
      prePayment(true);
      openMockPaidPromotion();
      show();
      await confirmPlan(user, "프로");
      await within(await promotionCard()).findByRole("button", { name: "결제 조건 동의 기록" });
      cleanup();
      setMockPaidPromotion({ paidAtMs: Date.now() - 100 * DAY_MS });
      billingState.subscription = {
        ...billingState.subscription,
        status: "ACTIVE",
        nextChargeAt: null,
        currentPeriodEnd: new Date(Date.now() - 5 * 60_000).toISOString(),
      };
      if (situation === "unread") {
        server.use(
          http.get("/api/subscriptions/launch-paid-promotion", () => HttpResponse.error()),
        );
      }
      const { queryClient } = show();
      // 조회 실패가 확정된 뒤에도 문구가 남는지 본다.
      const failed = (key: readonly unknown[]) =>
        waitFor(() => expect(queryClient.getQueryState(key)?.status).toBe("error"), {
          timeout: 15_000,
        });
      const neutral = /현재 확인된 다음 결제일이 없습니다/;
      expect(await screen.findByText(neutral, {}, { timeout: 15_000 })).not.toBeNull();
      if (situation === "unread") {
        await failed(launchPaidPromotionKeys.status(null));
      } else {
        const card = within(await promotionCard());
        const submit = await card.findByRole("button", { name: "정상 요금 전환 동의 기록" });
        expect(card.getByText(/동의가 없으면 예정된 자동결제는 진행되지 않습니다/)).not.toBeNull();
        if (situation === "consented") {
          server.use(http.get("/api/subscriptions/current", () => HttpResponse.error()));
          await user.click(card.getByRole("checkbox", { name: /정상 요금 전환일/ }));
          await user.click(submit);
          expect(await card.findByText("정상 요금 전환 동의가 기록되었습니다.")).not.toBeNull();
          await failed(billingKeys.subscription);
        }
      }
      expect(screen.getByText(neutral)).not.toBeNull();
      expect(screen.queryByText(/이용은 계속|자동 ?결제가 없습니다/)).toBeNull();
    },
    30_000,
  );

  it("전환 동의 기간인데 서버가 동의를 받지 않으면 동의를 기록하라고 안내하지 않는다", async () => {
    const user = userEvent.setup();
    prePayment(true);
    openMockPaidPromotion();
    show();
    await confirmPlan(user, "프로");
    await within(await promotionCard()).findByRole("button", { name: "결제 조건 동의 기록" });
    cleanup();
    setMockPaidPromotion({ paidAtMs: Date.now() - 100 * DAY_MS });
    billingState.subscription = { ...billingState.subscription, status: "ACTIVE" };
    show();
    await within(await promotionCard()).findByText(/전환 동의를 기록해 주세요/);
    cleanup();

    const path = "/api/subscriptions/launch-paid-promotion";
    const current = LaunchPaidPromotionSchema.parse(
      await (await fetch(`${window.location.origin}${path}`)).json(),
    );
    server.use(
      http.get(path, () =>
        HttpResponse.json({
          ...current,
          reconsentRequired: false,
          consent: current.consent
            ? { ...current.consent, statement: null, statementHash: null }
            : null,
        }),
      ),
    );
    show();
    const card = within(await promotionCard());
    expect(await card.findByText("예정된 정상 요금 자동결제가 없습니다.")).not.toBeNull();
    expect(card.queryByText(/정상 요금 결제일$/)).toBeNull();
    expect(card.queryByText(/정상 요금 결제 시작$/)).toBeNull();
    expect(card.queryByText(/전환 동의를 기록해 주세요/)).toBeNull();
    expect(card.queryByRole("button", { name: "정상 요금 전환 동의 기록" })).toBeNull();
    expect(card.queryByText(/동의 문구를 불러오지 못했습니다/)).toBeNull();
    cleanup();

    window.__SAIRO_APP__ = { platform: "ios" };
    try {
      show();
      expect(await screen.findByText("예정된 정상 요금 자동결제가 없습니다.")).not.toBeNull();
      expect(screen.getByText("확정 일정")).not.toBeNull();
      expect(screen.queryByText(/정상 요금 결제 시작$/)).toBeNull();
      cleanup();
      server.resetHandlers();
      show();
      expect(await screen.findByText(/확인된 정상 요금 전환 동의 기록이 없습니다/)).not.toBeNull();
      expect(screen.getByText("전환 동의 시 정상 요금 결제 시작")).not.toBeNull();
      expect(screen.getByText(/무료 기간이 끝날 때 구독이 종료됩니다/)).not.toBeNull();
      expect(screen.queryByText(/전환 동의를 기록해 주세요/)).toBeNull();
      expect(screen.queryByRole("button", { name: "정상 요금 전환 동의 기록" })).toBeNull();
      cleanup();
      billingState.subscription = {
        ...billingState.subscription,
        cancellationEffectiveAt: new Date(Date.now() + 5 * DAY_MS).toISOString(),
      };
      show();
      expect(await screen.findByText("확정 일정")).not.toBeNull();
      expect(screen.queryByText(/정상 요금 결제 시작$/)).toBeNull();
      expect(screen.queryByText(/전환 동의 기간은/)).toBeNull();
    } finally {
      delete window.__SAIRO_APP__;
    }
  });

  it.each([
    ["ENDED", 10, /구독이 종료되어 앞으로의 프로모션 결제는/],
    ["SUSPENDED", 100, /구독 이용이 중단되어 앞으로의 프로모션 결제는/],
  ] as const)(
    "%s 구독에는 앞으로의 정상 요금과 전환 동의를 안내하지 않고 확정된 기간만 보인다",
    async (status, paidDaysAgo, lead) => {
      prePayment(true);
      openMockPaidPromotion();
      show();
      await confirmPlan(userEvent.setup(), "프로");
      await within(await promotionCard()).findByRole("button", { name: "결제 조건 동의 기록" });
      cleanup();
      setMockPaidPromotion({ paidAtMs: Date.now() - paidDaysAgo * DAY_MS });
      const active = billingState.subscription;
      billingState.subscription = { ...active, status: "ACTIVE" };
      show();
      const live = within(await promotionCard());
      expect(await live.findByText(/전환 동의 시 정상 요금 결제 시작/)).not.toBeNull();
      cleanup();

      billingState.subscription = { ...active, status };
      show();
      const card = within(await promotionCard());
      expect(await card.findByText(lead)).not.toBeNull();
      expect(card.getByText("할인 결제 기간", { selector: "dt" })).not.toBeNull();
      expect(card.queryByText(/정상 요금 결제/)).toBeNull();
      expect(card.queryByText(/전환 동의/)).toBeNull();
      expect(card.queryByText(/무료 기간이 이어지고/)).toBeNull();
    },
  );

  it("정상 요금을 낸 뒤 동의가 무효가 되면 다시 동의할 수 있고, 내기 전에는 전환 동의가 없다고만 알린다", async () => {
    const user = userEvent.setup();
    prePayment(true);
    openMockPaidPromotion();
    show();
    await confirmPlan(user, "프로");
    await within(await promotionCard()).findByRole("button", { name: "결제 조건 동의 기록" });
    cleanup();
    setMockPaidPromotion({ paidAtMs: Date.now() - 100 * DAY_MS });
    const current = must(await readLaunchPaidPromotion(null));
    const schedule = must(current.schedule);
    const startsAt = Date.now() - 2 * DAY_MS;
    const normal = (reconsentRequired: boolean, cardReady = true) =>
      server.use(
        http.get("/api/subscriptions/launch-paid-promotion", () =>
          HttpResponse.json({
            ...current,
            state: "NORMAL_BILLING",
            reconsentRequired,
            cardReady,
            schedule: {
              ...schedule,
              freePeriodEndsAt: new Date(startsAt).toISOString(),
              normalBillingStartsAt: new Date(startsAt).toISOString(),
              renewalConsentOpensAt: new Date(startsAt - 30 * DAY_MS).toISOString(),
              renewalConsentExpiresAt: new Date(startsAt).toISOString(),
              renewalConsentRecorded: false,
            },
          }),
        ),
      );
    const button = { name: "결제 조건 동의 기록" };
    const open = async (periodEnd: number, extra: Partial<SubscriptionCurrent> = {}) => {
      billingState.subscription = {
        ...billingState.subscription,
        status: "ACTIVE",
        currentPeriodEnd: new Date(periodEnd).toISOString(),
        cancellationEffectiveAt: null,
        ...extra,
      };
      show();
      return within(await promotionCard());
    };

    normal(true);
    let card = await open(startsAt + 30 * DAY_MS);
    expect(await card.findByRole("button", button)).not.toBeNull();
    expect(card.getByText(/이전 결제 동의를 더 이상 쓸 수 없어/)).not.toBeNull();
    expect(card.getByText("정상 요금 결제 시작")).not.toBeNull();
    expect(card.queryByText("정상 요금 전환 동의 미완료")).toBeNull();
    cleanup();

    normal(false);
    card = await open(startsAt + 30 * DAY_MS);
    expect(await card.findByText("정상 요금 결제 시작")).not.toBeNull();
    expect(card.queryByRole("button", button)).toBeNull();
    expect(card.queryByText(/유효한 정상 요금 전환 동의가 없어/)).toBeNull();
    cleanup();

    // 해지를 예약했거나 새 동의를 받을 수 없는 미납이면 소용없는 동의를 요청하지 않는다.
    const readiness = billingState.subscription.readiness;
    for (const extra of [
      { cancellationEffectiveAt: new Date(startsAt + 30 * DAY_MS).toISOString() },
      {
        status: "PAST_DUE_GRACE",
        readiness: { ...readiness, retryBlockedReason: "BILLING_DAY_CHANGED" },
      },
    ]) {
      normal(true);
      card = await open(startsAt + 30 * DAY_MS, extra);
      expect(await card.findByText("출시 프로모션 기간이 끝났습니다.")).not.toBeNull();
      expect(card.queryByRole("button", button)).toBeNull();
      expect(card.queryByText(/다시 동의가 필요합니다/)).toBeNull();
      cleanup();

      window.__SAIRO_APP__ = { platform: "ios" };
      try {
        // 앱의 카드는 이용내역만 보인다. 웹과 제목이 다르다.
        show();
        expect(await screen.findByRole("heading", { name: "프로모션 이용내역" })).not.toBeNull();
        expect(screen.queryByText(/현재 유효한 결제 동의가 없어/)).toBeNull();
      } finally {
        delete window.__SAIRO_APP__;
      }
      cleanup();
    }
    // 새 동의를 받으면 되는 미납은 고객지원이 아니라 같은 화면의 카드로 안내한다.
    for (const available of [true, false]) {
      normal(available);
      card = await open(startsAt + 30 * DAY_MS, {
        status: "PAST_DUE_GRACE",
        canRetryPayment: false,
        outstandingAmount: 59_000,
        readiness: {
          ...readiness,
          legacyPurchaseConsentAvailable: false,
          retryBlockedReason: "NEW_CONSENT_REQUIRED",
        },
      });
      const note = await screen.findByText(/결제 조건에 새로 동의해야 합니다/);
      await waitFor(() =>
        expect(note.textContent?.includes("아래 출시 프로모션에서")).toBe(available),
      );
      expect(Boolean(card.queryByRole("button", button))).toBe(available);
      expect(Boolean(screen.queryByRole("link", { name: "새 동의 방법 문의하기" }))).toBe(
        !available,
      );
      cleanup();
    }
    normal(true, false);
    card = await open(startsAt + 30 * DAY_MS, { readiness, status: "ACTIVE" });
    expect(await card.findByRole("link", { name: "결제 카드 등록" })).not.toBeNull();
    expect(card.queryByRole("button", button)).toBeNull();
    cleanup();

    // 아직 정상 요금을 내지 않았으면 지금 동의해도 지난 전환 동의를 대신하지 못한다.
    normal(true);
    card = await open(startsAt);
    expect(await card.findByText("출시 프로모션 무료 기간이 끝났습니다.")).not.toBeNull();
    expect(card.queryByRole("button", button)).toBeNull();
    expect(card.queryByText(/정상 요금 결제 시작$/)).toBeNull();
    cleanup();

    window.__SAIRO_APP__ = { platform: "ios" };
    try {
      billingState.subscription = {
        ...billingState.subscription,
        currentPeriodEnd: new Date(startsAt + 30 * DAY_MS).toISOString(),
      };
      show();
      expect(await screen.findByText(/현재 유효한 결제 동의가 없어/)).not.toBeNull();
      expect(screen.queryByRole("button", button)).toBeNull();
    } finally {
      delete window.__SAIRO_APP__;
    }
  });

  it("앱에서 프로모션을 신청할 수 있는 결제 전 사무소에는 일반 결제 기한에 구독이 끝난다고 하지 않는다", async () => {
    window.__SAIRO_APP__ = { platform: "ios" };
    try {
      prePayment(true);
      billingState.subscription = {
        ...billingState.subscription,
        currentPeriodEnd: "2099-03-01T00:00:00+09:00",
      };
      show();
      expect(await screen.findByText(/기한까지 결제되지 않으면 구독이 종료됩니다/)).not.toBeNull();
      cleanup();
      openMockPaidPromotion();
      const { queryClient } = show();
      expect(await screen.findByText(/앱에서는 구독 상태와 이용 내역을/)).not.toBeNull();
      await waitFor(() => expect(queryClient.isFetching()).toBe(0));
      expect(screen.queryByText(/기한까지 결제되지 않으면/)).toBeNull();
    } finally {
      delete window.__SAIRO_APP__;
    }
  });

  it("앱에서 프로모션을 확인하지 못하면 결제 기한을 말없이 빼지 않고 다시 확인하게 한다", async () => {
    window.__SAIRO_APP__ = { platform: "ios" };
    try {
      prePayment(true);
      billingState.subscription = {
        ...billingState.subscription,
        currentPeriodEnd: "2099-03-01T00:00:00+09:00",
      };
      server.use(
        http.get("/api/subscriptions/launch-paid-promotion", () => HttpResponse.error(), {
          once: true,
        }),
      );
      show();
      const retry = await screen.findByRole("button", { name: "기한 다시 확인" });
      expect(screen.getByText("결제 기한을 확인하지 못했습니다.")).not.toBeNull();
      expect(screen.queryByText(/기한까지 결제되지 않으면/)).toBeNull();
      await userEvent.setup().click(retry);
      expect(await screen.findByText(/기한까지 결제되지 않으면 구독이 종료됩니다/)).not.toBeNull();
      expect(screen.queryByText("결제 기한을 확인하지 못했습니다.")).toBeNull();
    } finally {
      delete window.__SAIRO_APP__;
    }
  });

  it.each([false, true])(
    "갱신 동의가 유효하지 않아도 발행된 청구서는 현재 구매 동의에 따라 별도 확인한다 (%s)",
    async (hasValidConsent) => {
      const user = userEvent.setup();
      prePayment(true);
      openMockPaidPromotion();
      show();
      await confirmPlan(user, "프로");
      await within(await promotionCard()).findByRole("button", { name: "결제 조건 동의 기록" });
      cleanup();
      setMockPaidPromotion({ paidAtMs: Date.now() - 130 * DAY_MS });
      billingState.subscription = {
        ...billingState.subscription,
        status: "PAST_DUE_GRACE",
        canRetryPayment: true,
        nextChargeAt: null,
        outstandingAmount: 59000,
        latestInvoice: { invoiceId: 47, status: "UNBILLED" },
        readiness: { hasBillingKey: true, hasValidConsent, cardRegistrationAvailable: true },
      };
      billingState.invoices = [
        buildInvoiceItem({
          invoiceId: 47,
          status: "UNBILLED",
          amount: 59000,
          consentAmountLimit: 59000,
        }),
      ];
      const posted = vi.fn();
      server.use(
        http.post("/api/subscriptions/retry-payment/confirmed", async ({ request }) => {
          posted(await request.json());
          return HttpResponse.error();
        }),
      );
      const { queryClient } = show();
      const card = within(await promotionCard());
      expect(await card.findByText("미납 청구 확인 필요")).not.toBeNull();
      expect(card.queryByText(/예정된 자동결제는 진행되지 않습니다/)).toBeNull();
      await waitFor(() => expect(queryClient.isFetching()).toBe(0));
      const button = await screen.findByRole("button", { name: "지금 재결제" });
      expect(button.getAttribute("aria-disabled")).toBe(hasValidConsent ? null : "true");
      await user.click(button);
      if (hasValidConsent)
        await waitFor(() => expect(posted).toHaveBeenCalledWith({ invoiceId: 47, amount: 59000 }));
      expect(posted).toHaveBeenCalledTimes(hasValidConsent ? 1 : 0);
    },
  );
  it.each([59000, null])(
    "첫 정상가 납부 후 카드 변경으로 전환 동의가 유효하지 않아도 다음 청구 일정을 우선한다 (%s)",
    async (nextChargeAmount) => {
      const user = userEvent.setup();
      prePayment(true);
      openMockPaidPromotion();
      show();
      await confirmPlan(user, "프로");
      await within(await promotionCard()).findByRole("button", { name: "결제 조건 동의 기록" });
      cleanup();
      setMockPaidPromotion({ paidAtMs: Date.now() - 160 * DAY_MS });
      billingState.subscription = {
        ...billingState.subscription,
        status: "ACTIVE",
        nextChargeAt: "2027-07-15T00:00:00+09:00",
        latestInvoice: { invoiceId: 47, status: "PAID" },
        nextChargeAmount,
        readiness: { hasBillingKey: true, hasValidConsent: true },
      };
      show();
      const card = within(await promotionCard());
      await card.findByText("다음 결제 예정");
      expect(
        card.queryByText(/예정된 자동결제는 진행되지 않습니다|정상 요금 전환 동의 미완료/),
      ).toBeNull();
      const schedule = await screen.findByText(/다음 결제일 2027-07-15/);
      expect(schedule.textContent).toContain(
        nextChargeAmount === null ? "금액 확인 필요" : "59,000원",
      );
      expect(screen.queryByRole("button", { name: "지금 재결제" })).toBeNull();
    },
  );
  it.each([
    ["미납", "PAST_DUE_GRACE", "FAILED", 59_000, "미납 청구 확인 필요"],
    ["결제 확인 중", "PAST_DUE_GRACE", "VERIFYING", 59_000, "결제 상태 확인 필요"],
    ["결제일이 막 지난 이용 중", "ACTIVE", "PAID", 0, "결제 상태 확인 필요"],
  ])(
    "지난 결제일을 다음 결제 예정으로 안내하지 않는다 (%s)",
    async (_, status, invoiceStatus, outstandingAmount, badge) => {
      const user = userEvent.setup();
      prePayment(true);
      openMockPaidPromotion();
      show();
      await confirmPlan(user, "프로");
      await within(await promotionCard()).findByRole("button", { name: "결제 조건 동의 기록" });
      cleanup();
      setMockPaidPromotion({ paidAtMs: Date.now() - 160 * DAY_MS });
      billingState.subscription = {
        ...billingState.subscription,
        status,
        nextChargeAt: new Date(Date.now() - DAY_MS).toISOString(),
        latestInvoice: { invoiceId: 47, status: invoiceStatus },
        outstandingAmount,
        readiness: { hasBillingKey: true, hasValidConsent: true },
      };
      show();
      const card = within(await promotionCard());
      await card.findByText(badge);
      expect(card.queryByText(/결제일이 됐다면 결제를 처리하는 중일 수 있습니다/) !== null).toBe(
        status === "ACTIVE",
      );
      expect(card.queryByText(/다음 결제 예정|다음 결제가 예정되어/)).toBeNull();
      expect(card.queryByText(/예정된 자동결제는 진행되지 않습니다/)).toBeNull();
    },
  );
  it("확인창을 열 때 다른 사무소의 구독이 오면 결제를 보내지 않는다", async () => {
    const user = userEvent.setup();
    prePayment(true);
    openMockPaidPromotion();
    show();
    await confirmPlan(user, "프로");
    const card = within(await promotionCard());
    await user.click(
      await card.findByRole("checkbox", { name: /동의 문구를 확인했고 동의합니다/ }),
    );
    await user.click(card.getByRole("button", { name: "결제 조건 동의 기록" }));
    const pay = await card.findByRole("button", { name: /결제하기$/ });
    const posted = vi.fn(() => HttpResponse.error());
    server.use(http.post("/api/subscriptions/first-payment", posted));
    billingState.subscription = { ...billingState.subscription, officeId: 99 };
    await user.click(pay);
    await card.findByText(/이번 결제 요청은 보내지 않았습니다/);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(posted).not.toHaveBeenCalled();
  });
  it("미동의로 전환 기한을 넘기면 청구 없음과 일반 재결제 차단을 표시한다", async () => {
    const user = userEvent.setup();
    prePayment(true);
    openMockPaidPromotion();
    show();
    await confirmPlan(user, "프로");
    await within(await promotionCard()).findByRole("button", { name: "결제 조건 동의 기록" });
    cleanup();
    setMockPaidPromotion({ paidAtMs: Date.now() - 130 * DAY_MS });
    billingState.subscription = {
      ...billingState.subscription,
      status: "ENDED",
      isInReturnPeriod: true,
      nextChargeAt: null,
    };
    show();
    const card = await promotionCard();
    expect(within(card).getByText("정상 요금 전환 동의 미완료")).not.toBeNull();
    expect(within(card).getByText(/예정된 자동결제는 진행되지 않습니다/)).not.toBeNull();
    expect(within(card).queryByRole("button", { name: "정상 요금 전환 동의 기록" })).toBeNull();
    expect(screen.queryByRole("button", { name: "다시 구독하기" })).toBeNull();
    expect(screen.queryByText(/다시 구독하려면 아래 준비를/)).toBeNull();
    expect(screen.getByRole("link", { name: "자료 내보내기 안내 보기" })).not.toBeNull();
    expect(screen.getByRole("link", { name: "다시 이용하는 방법 문의하기" })).toHaveProperty(
      "href",
      expect.stringContaining("/support"),
    );
  });

  it("다른 혜택 대상 사무소에는 대상이 아니라는 안내만 보이고 진행 중인 프로모션이 없으면 숨긴다", async () => {
    prePayment(true);
    openMockPaidPromotion(Date.now(), { ineligibleReason: "SPECIAL_TARGET" });
    show();
    const card = await promotionCard();
    expect(within(card).getByText(must(PROMOTION_UNAVAILABLE_COPY.SPECIAL_TARGET))).not.toBeNull();
    expect(within(card).queryByRole("radiogroup")).toBeNull();
    cleanup();
    setMockPaidPromotion({ ineligibleReason: null, policyStatus: "NOT_SCHEDULED" });
    show();
    await screen.findByRole("button", { name: "지금 결제" });
    expect(screen.queryByRole("heading", { name: "출시 프로모션" })).toBeNull();
  });

  it("서버가 다른 할인율·무료 개월을 주면 그 값을 그대로 보인다", async () => {
    prePayment(true);
    openMockPaidPromotion(Date.now(), { discountPercent: 30, freeMonths: 2 });
    show();
    const card = await promotionCard();
    expect(within(card).getByText("첫 결제 30% 할인, 이어서 2개월 무료")).not.toBeNull();
  });
});

/** 이전 구매 동의와 카드가 있어 일반 결제를 누를 수 있는 결제 전 구독. */
function readyPrePayment() {
  prePayment(true);
  billingState.subscription = {
    ...billingState.subscription,
    readiness: { hasValidConsent: true, hasBillingKey: true },
  };
}

function payButton() {
  return screen.getByRole("button", { name: "지금 결제" }) as HTMLButtonElement;
}

describe("결제 전 일반 결제와 프로모션 조회", () => {
  it("프로모션 조회가 끝나기 전에는 일반 결제를 막고 끝나면 연다", async () => {
    readyPrePayment();
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    // 조회를 붙잡아 두었다가 풀면 기본 모의 응답(기능 꺼짐)으로 넘어간다.
    server.use(
      http.get("/api/subscriptions/launch-paid-promotion", async () => {
        await gate;
        return undefined;
      }),
    );
    show();
    await screen.findByRole("button", { name: "지금 결제" });
    expect(payButton().disabled).toBe(true);
    expect(screen.getByText(/출시 프로모션 적용 여부를 확인하고 있습니다/)).not.toBeNull();
    release();
    await waitFor(() => expect(payButton().disabled).toBe(false));
    expect(screen.queryByText(/출시 프로모션 적용 여부를 확인하고 있습니다/)).toBeNull();
  });

  it("프로모션 조회가 실패하면 일반 결제를 막고 다시 확인해 성공하면 연다", async () => {
    const user = userEvent.setup();
    readyPrePayment();
    server.use(
      http.get("/api/subscriptions/launch-paid-promotion", () =>
        errorResponse(500, "INTERNAL_ERROR", "오류"),
      ),
    );
    show();
    expect(
      await screen.findByText(/출시 프로모션 적용 여부를 확인하지 못해 실제 결제 금액을/),
    ).not.toBeNull();
    expect(payButton().disabled).toBe(true);
    server.resetHandlers();
    await user.click(screen.getByRole("button", { name: "프로모션 다시 확인" }));
    await waitFor(() => expect(payButton().disabled).toBe(false));
    expect(screen.queryByRole("button", { name: "프로모션 다시 확인" })).toBeNull();
  });

  it.each([
    ["404", () => mockErrors.notFound()],
    ["403", () => errorResponse(403, "FORBIDDEN", "권한 없음")],
  ])(
    "프로모션 경로가 %s이면 '프로모션 없음'으로 보고 기존처럼 결제할 수 있다",
    async (_, reply) => {
      readyPrePayment();
      server.use(http.get("/api/subscriptions/launch-paid-promotion", reply));
      show();
      await waitFor(() => expect(payButton().disabled).toBe(false));
      expect(screen.queryByText(/출시 프로모션 적용 여부를 확인/)).toBeNull();
      expect(screen.queryByRole("heading", { name: "출시 프로모션" })).toBeNull();
    },
  );

  it("프로모션 신청이 가능하면 현재 정액 계약 없이 종전 금액으로 결제할 수 없다", async () => {
    readyPrePayment();
    billingState.subscription.nextChargeAmount = 39900;
    openMockPaidPromotion();
    show();
    await promotionCard();
    expect(await screen.findByText(/지금 출시 프로모션을 신청할 수 있습니다/)).not.toBeNull();
    // 종전 금액으로 결제할 단추 자체를 두지 않는다.
    expect(screen.queryByRole("button", { name: "지금 결제" })).toBeNull();
    expect(screen.queryByText(/39,900원/)).toBeNull();
  });
});

describe("첫 결제 실패 안내", () => {
  async function submitFirstPayment(
    reply: Parameters<typeof http.post>[1],
    after?: (ready: LaunchPaidPromotion) => LaunchPaidPromotion,
  ) {
    const user = userEvent.setup();
    prePayment(true);
    openMockPaidPromotion();
    const { queryClient } = show();
    await confirmPlan(user, "프로");
    const card = await promotionCard();
    await user.click(
      await within(card).findByRole("checkbox", { name: /동의 문구를 확인했고 동의합니다/ }),
    );
    await user.click(within(card).getByRole("button", { name: "결제 조건 동의 기록" }));
    await user.click(await within(card).findByRole("button", { name: /결제하기$/ }));
    if (after) {
      const ready = must(
        queryClient.getQueryData<LaunchPaidPromotion>(launchPaidPromotionKeys.status(null)),
      );
      server.use(
        http.get("/api/subscriptions/launch-paid-promotion", () => HttpResponse.json(after(ready))),
      );
    }
    server.use(http.post("/api/subscriptions/first-payment", reply));
    const dialog = await screen.findByRole("dialog", { name: "첫 결제를 진행할까요?" });
    await user.click(within(dialog).getByRole("button", { name: "결제하기" }));
    return { card, queryClient };
  }

  async function failFirstPayment(reply: Parameters<typeof http.post>[1]) {
    return (await submitFirstPayment(reply)).card;
  }

  it("구독 활성화 뒤 프로모션이 여전히 첫 결제 대기여도 결제를 한 번만 보낸다", async () => {
    const posted = vi.fn();
    const { queryClient } = await submitFirstPayment(
      () => {
        posted();
        billingState.subscription = buildSubscription({
          status: "ACTIVE",
          latestInvoice: { invoiceId: 47, status: "PAID" },
        });
        return HttpResponse.json({ status: "ACTIVE", invoiceId: 47, paymentStatus: "PAID" });
      },
      (ready) => ready,
    );

    await waitFor(() => expect(posted).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(queryClient.isMutating()).toBe(0));
    expect(queryClient.getQueryData(launchPaidPromotionKeys.status(null))).toMatchObject({
      state: "READY_FOR_FIRST_PAYMENT",
    });
    expect(screen.queryByRole("button", { name: /결제하기$/ })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(posted).toHaveBeenCalledTimes(1);
  });

  it.each(["환불 종료", "계약 없음", "철회"] as const)(
    "프로모션 결제 응답 유실 뒤 %s 상태에서는 구독 화면에서 결과를 재조회한다",
    async (reason) => {
      const posted = vi.fn();
      const { queryClient } = await submitFirstPayment(
        () => {
          posted();
          return HttpResponse.error();
        },
        (ready) => {
          if (reason === "환불 종료") return { ...ready, unavailableReason: "CLOSED_BY_REFUND" };
          if (reason === "계약 없음") return { ...ready, contract: null };
          return {
            ...ready,
            contract: { ...must(ready.contract), withdrawnAt: new Date().toISOString() },
          };
        },
      );
      await waitFor(() => expect(posted).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(queryClient.isMutating()).toBe(0));
      expect(screen.queryByRole("button", { name: /결제하기$/ })).toBeNull();
      const check = await screen.findByRole("button", { name: "결제 결과 다시 확인" });
      const invoices = vi.fn();
      server.use(
        http.get("/api/billing/invoices", () => {
          invoices();
          return undefined;
        }),
      );
      await userEvent.setup().click(check);
      await waitFor(() => expect(invoices).toHaveBeenCalledTimes(1));
      expect(posted).toHaveBeenCalledTimes(1);
    },
  );

  it("결제 전 카드 확인이 해지보다 늦게 끝나도 해지 전 구독으로 해지 결과를 정하지 않는다", async () => {
    const user = userEvent.setup();
    prePayment(true);
    openMockPaidPromotion();
    const { queryClient } = show();
    await confirmPlan(user, "프로");
    const card = await promotionCard();
    await user.click(
      await within(card).findByRole("checkbox", { name: /동의 문구를 확인했고 동의합니다/ }),
    );
    await user.click(within(card).getByRole("button", { name: "결제 조건 동의 기록" }));
    const pay = await within(card).findByRole("button", { name: /결제하기$/ });
    // 동의 뒤의 재조회가 모두 끝난 다음 누른다. 아래에서 붙잡는 것이 결제 카드의 직접 조회여야 한다.
    await waitFor(() => expect(queryClient.isFetching() + queryClient.isMutating()).toBe(0));
    const gate = Promise.withResolvers<void>();
    const promotionGate = Promise.withResolvers<void>();
    let phase: "before" | "failing" | "after" = "before";
    const held = vi.fn();
    const answered = vi.fn();
    server.use(
      http.get("/api/subscriptions/current", async () => {
        if (phase === "failing") return HttpResponse.error();
        if (phase === "after") return HttpResponse.json(billingState.subscription);
        const before = billingState.subscription;
        held();
        await gate.promise;
        answered();
        return HttpResponse.json(before);
      }),
      // 프로모션을 다시 읽는 중이라 결제 카드가 아직 화면에 남아 있다.
      http.get("/api/subscriptions/launch-paid-promotion", async () => {
        if (phase === "failing") await promotionGate.promise;
        return undefined;
      }),
    );
    // 카드 확인 조회를 보낸 뒤 응답을 기다리는 사이 해지한다.
    expect(held).not.toHaveBeenCalled();
    await user.click(pay);
    await waitFor(() => expect(held).toHaveBeenCalledTimes(1));
    expect(queryClient.isFetching({ queryKey: billingKeys.subscription })).toBe(0);
    phase = "failing";
    await user.click(screen.getByRole("button", { name: "결제하지 않고 해지" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "지금 해지" }),
    );
    expect(
      await screen.findByText(
        /언제 종료되는지는 아직 확인하지 못했습니다/,
        {},
        { timeout: 15_000 },
      ),
    ).not.toBeNull();

    expect(within(card).getByRole("button", { name: /결제하기$/ })).not.toBeNull();
    gate.resolve();
    await waitFor(() => expect(answered).toHaveBeenCalledTimes(1));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
    expect(screen.getByText(/언제 종료되는지는 아직 확인하지 못했습니다/)).not.toBeNull();
    expect(screen.queryByText(/해지 예약이 없습니다/)).toBeNull();
    expect(screen.queryByRole("button", { name: "결제하지 않고 해지" })).toBeNull();

    phase = "after";
    promotionGate.resolve();
    await user.click(await screen.findByRole("button", { name: "구독 현황 다시 확인" }));
    expect(await screen.findByText(/구독이 종료됐습니다\. 종료 후 30일/)).not.toBeNull();
  }, 30_000);

  it("프로모션 결제 전송 중 화면을 다시 열어도 잠금과 응답 유실 확인을 이어 간다", async () => {
    const user = userEvent.setup();
    prePayment(true);
    openMockPaidPromotion();
    const first = show();
    await confirmPlan(user, "프로");
    const card = await promotionCard();
    await user.click(
      await within(card).findByRole("checkbox", { name: /동의 문구를 확인했고 동의합니다/ }),
    );
    await user.click(within(card).getByRole("button", { name: "결제 조건 동의 기록" }));
    await user.click(await within(card).findByRole("button", { name: /결제하기$/ }));
    const gate = Promise.withResolvers<void>();
    const posts = vi.fn();
    server.use(
      http.post("/api/subscriptions/first-payment", async () => {
        posts();
        await gate.promise;
        return HttpResponse.error();
      }),
    );
    try {
      const dialog = await screen.findByRole("dialog", { name: "첫 결제를 진행할까요?" });
      await user.click(within(dialog).getByRole("button", { name: "결제하기" }));
      await waitFor(() => expect(posts).toHaveBeenCalledTimes(1));
      first.unmount();
      renderOffice(<SubscriptionScreen />, { role: "OWNER", queryClient: first.queryClient });
      const again = await promotionCard();
      const pay = await within(again).findByRole("button", { name: /첫 결제.*결제하기/ });
      expect(pay).toHaveProperty("disabled", true);
      await user.click(pay);
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.queryByRole("button", { name: "결제 결과 다시 확인" })).toBeNull();
    } finally {
      gate.resolve();
    }
    const result = await promotionCard();
    await within(result).findByText(PAYMENT_RESULT_UNKNOWN_COPY);
    expect(within(result).getByRole("button", { name: /첫 결제.*결제하기/ })).toHaveProperty(
      "disabled",
      true,
    );
    expect(within(result).getByRole("button", { name: "결제 결과 다시 확인" })).not.toBeNull();
    expect(posts).toHaveBeenCalledTimes(1);
  });

  it("연결이 끊기면 결제 여부를 단정하지 않고 상태를 다시 확인하라고 안내한다", async () => {
    const posted = vi.fn();
    const card = await failFirstPayment(() => {
      posted();
      return HttpResponse.error();
    });
    expect(await within(card).findByText(PAYMENT_RESULT_UNKNOWN_COPY)).not.toBeNull();
    expect(within(card).queryByText(/결제된 금액은 없습니다/)).toBeNull();
    expect(within(card).queryByText(/아직 결제되지 않았습니다/)).toBeNull();
    const invoices = vi.fn();
    server.use(
      http.get("/api/billing/invoices", () => {
        invoices();
        return undefined;
      }),
    );
    const user = userEvent.setup();
    expect(within(card).getByRole("button", { name: /첫 결제.*결제하기/ })).toHaveProperty(
      "disabled",
      true,
    );
    await user.click(within(card).getByRole("button", { name: "결제 결과 다시 확인" }));
    await waitFor(() => expect(invoices).toHaveBeenCalledOnce());
    expect(posted).toHaveBeenCalledOnce();
  });

  it.each([
    ["INVALID_TRANSITION", "결제 완료 청구서"],
    ["INVALID_TRANSITION", "미결제"],
    ["PAYMENT_VERIFYING", "결제 완료 청구서"],
    ["PAYMENT_VERIFYING", "미결제"],
  ])(
    "이미 처리된 결제에도 나오는 409는 새로 읽은 상태로만 확인을 끝낸다 (%s, %s)",
    async (code, found) => {
      const paid = found === "결제 완료 청구서";
      const card = await failFirstPayment(() => {
        if (paid)
          billingState.subscription = buildSubscription({
            ...billingState.subscription,
            latestInvoice: { invoiceId: 901, status: "PAID" },
          });
        return errorResponse(409, code, "상태 변경");
      });
      await within(card).findByText(
        code === "PAYMENT_VERIFYING" ? /아직 확정되지 않아/ : /이미 결제됐을 수 있으니/,
      );
      expect(within(card).queryByText(/결제된 금액은 없습니다/)).toBeNull();
      const pay = within(card).getByRole("button", { name: /첫 결제.*결제하기/ });
      // 앞선 시도가 확정되지 않아 거절됐으면 완료된 청구서가 보이지 않아도 잠금을 유지한다.
      const locked = paid || code === "PAYMENT_VERIFYING";
      await waitFor(() => expect(pay).toHaveProperty("disabled", locked));
      expect(within(card).queryAllByRole("button", { name: "결제 결과 다시 확인" })).toHaveLength(
        locked ? 1 : 0,
      );
    },
  );

  it.each([
    [402, "PAYMENT_METHOD_REQUIRED"],
    [409, "INVALID_TRANSITION"],
    [409, "PAYMENT_VERIFYING"],
  ])(
    "%i %s 뒤 구독을 새로 읽지 못하면 잠그고, 거절이면 다시 확인한 뒤에 푼다",
    async (status, code) => {
      let broken = false;
      const { card, queryClient } = await submitFirstPayment(() => {
        broken = true;
        server.use(
          http.get("/api/subscriptions/current", () =>
            broken ? errorResponse(500, "INTERNAL_ERROR", "오류") : undefined,
          ),
        );
        return errorResponse(status, code, "확인 필요");
      });
      const check = await within(card).findByRole("button", { name: "결제 결과 다시 확인" });
      const pay = () => within(card).getByRole("button", { name: /첫 결제.*결제하기/ });
      expect(pay()).toHaveProperty("disabled", true);
      broken = false;
      await userEvent.setup().click(check);
      if (code === "PAYMENT_VERIFYING") {
        await waitFor(() => expect(queryClient.isMutating()).toBe(0));
        await waitFor(() => expect(queryClient.isFetching()).toBe(0));
        expect(pay()).toHaveProperty("disabled", true);
        expect(within(card).getByText(/뒤늦게 승인될 수 있습니다/)).not.toBeNull();
        expect(
          within(card).getByRole("link", { name: "결제 확인 문의하기" }).getAttribute("href"),
        ).toBe("/support");
        return;
      }
      await waitFor(() => expect(pay()).toHaveProperty("disabled", false));
      expect(within(card).queryByRole("button", { name: "결제 결과 다시 확인" })).toBeNull();
    },
  );

  it.each(["200 확인 중", "응답 유실"] as const)(
    "프로모션 첫 결제가 %s이면 청구서가 실패로 바뀌어도 잠그고 해지와 철회에서 알린다",
    async (reply) => {
      const posted = vi.fn();
      const ready = () => billingState.subscription;
      const { card, queryClient } = await submitFirstPayment(
        () => {
          posted();
          billingState.subscription = buildSubscription({
            ...ready(),
            latestInvoice: { invoiceId: 47, status: "VERIFYING" },
          });
          return reply === "응답 유실"
            ? HttpResponse.error()
            : HttpResponse.json({
                status: "PRE_PAYMENT",
                invoiceId: 47,
                paymentStatus: "VERIFYING",
              });
        },
        (current) => current,
      );
      await waitFor(() => expect(posted).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(queryClient.isMutating()).toBe(0));
      billingState.subscription = buildSubscription({
        ...ready(),
        latestInvoice: { invoiceId: 47, status: "FAILED" },
      });
      await queryClient.invalidateQueries({ queryKey: billingKeys.subscription });
      const user = userEvent.setup();
      await user.click(await within(card).findByRole("button", { name: "결제 결과 다시 확인" }));
      await waitFor(() => expect(queryClient.isMutating()).toBe(0));
      await waitFor(() => expect(queryClient.isFetching()).toBe(0));
      const pay = within(card).getByRole("button", { name: /첫 결제.*결제하기/ });
      expect(pay).toHaveProperty("disabled", true);
      expect(within(card).getByText(/뒤늦게 승인될 수 있습니다/)).not.toBeNull();

      await user.click(within(card).getByRole("button", { name: "신청 철회" }));
      const withdraw = await screen.findByRole("dialog", { name: /철회할까요/ });
      expect(
        within(withdraw).getByText(/철회한 뒤에도 그 결제가 승인될 수 있습니다/),
      ).not.toBeNull();
      expect(within(withdraw).queryByText(/결제된 금액 없이/)).toBeNull();
      await user.click(within(withdraw).getByRole("button", { name: "취소" }));
      await user.click(screen.getByRole("button", { name: "구독 해지" }));
      const cancel = await screen.findByRole("dialog", { name: /해지하시겠습니까/ });
      expect(within(cancel).getByText(/해지한 뒤에도 그 결제가 승인될 수 있습니다/)).not.toBeNull();
      expect(posted).toHaveBeenCalledTimes(1);
    },
  );

  it("프로모션 첫 결제가 확인 중이다가 완료되면 단추를 누르지 않아도 알린다", async () => {
    const posted = vi.fn();
    const { queryClient } = await submitFirstPayment(() => {
      posted();
      billingState.subscription = buildSubscription({
        ...billingState.subscription,
        latestInvoice: { invoiceId: 47, status: "VERIFYING" },
      });
      return HttpResponse.json({
        status: "PRE_PAYMENT",
        invoiceId: 47,
        paymentStatus: "VERIFYING",
      });
    });
    await waitFor(() => expect(posted).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(queryClient.isMutating()).toBe(0));
    expect(screen.queryByText("청구서에서 결제 완료를 확인했습니다.")).toBeNull();
    billingState.subscription = buildSubscription({
      status: "ACTIVE",
      latestInvoice: { invoiceId: 47, status: "PAID" },
    });
    await queryClient.invalidateQueries({ queryKey: billingKeys.subscription });
    expect(await screen.findByText("청구서에서 결제 완료를 확인했습니다.")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "결제 결과 다시 확인" })).toBeNull();
    expect(posted).toHaveBeenCalledTimes(1);
  });

  it("서버 오류(500)도 결제 여부를 단정하지 않는다", async () => {
    const card = await failFirstPayment(() => errorResponse(500, "INTERNAL_ERROR", "오류"));
    expect(await within(card).findByText(PAYMENT_RESULT_UNKNOWN_COPY)).not.toBeNull();
    expect(within(card).queryByText(/결제된 금액은 없습니다/)).toBeNull();
  });

  it("인증된 이메일이 필요한 경우 발송 장애와 구분해 이메일 확인을 안내한다", () => {
    const missing = new ApiError(403, { code: "VERIFIED_EMAIL_REQUIRED", message: "x" });
    const unavailable = new ApiError(503, { code: "EMAIL_DELIVERY_UNAVAILABLE", message: "x" });
    expect(promotionErrorCopy(missing, "consent")).toContain("설정에서 이메일을 인증");
    expect(promotionErrorCopy(unavailable, "consent")).toContain("안내 이메일을 보낼 수 없습니다");
    expect(promotionErrorCopy(missing, "payment")).not.toContain("결제된 금액은 없습니다");
  });

  it("보내기 전에 거절된 코드에만 '이번 요청으로 결제된 금액은 없습니다'를 쓴다", () => {
    const fail = (status: number, code: string) => new ApiError(status, { code, message: "m" });
    for (const [status, code] of [
      [403, "FEATURE_NOT_OPEN"],
      [402, "PAYMENT_METHOD_REQUIRED"],
      [409, "BILLING_AMOUNT_UNSUPPORTED"],
    ] as const) {
      expect(promotionErrorCopy(fail(status, code), "payment"), code).toContain(
        "이번 요청으로 결제된 금액은 없습니다",
      );
    }
    for (const error of [
      // 결제사까지 간 요청이다. 이전 서버는 결제사의 모호한 응답에도 이 코드를 보내므로 청구되지 않았다고 단정하지 않는다.
      fail(402, "PAYMENT_FAILED"),
      new TypeError("Failed to fetch"),
      new DOMException("timeout", "TimeoutError"),
      fail(408, "REQUEST_TIMEOUT"),
      fail(500, "INTERNAL_ERROR"),
      fail(503, "SERVICE_UNAVAILABLE"),
      fail(400, "SOMETHING_NEW"),
      // 서버는 이미 승인된 결제에도 이 코드를 보낸다.
      fail(409, "INVALID_TRANSITION"),
    ]) {
      const copy = promotionErrorCopy(error, "payment");
      expect(copy, String(error)).not.toContain("결제된 금액은 없습니다");
    }
    expect(promotionErrorCopy(new TypeError("Failed to fetch"), "payment")).toBe(
      PAYMENT_RESULT_UNKNOWN_COPY,
    );
    expect(promotionErrorCopy(fail(408, "REQUEST_TIMEOUT"), "payment")).toBe(
      PAYMENT_RESULT_UNKNOWN_COPY,
    );
  });
});

describe("신청 마감 직후 안내 문구", () => {
  it("결제됐는지는 말하지 않고, 정상 요금 안내는 결제 전 사무소에만 한다", () => {
    const prePaymentCopy = applicationJustClosedCopy(true);
    expect(prePaymentCopy).toContain("신청 기간이 끝나 신청이 확정되지 않았습니다");
    expect(prePaymentCopy).toContain("정상 요금으로 이용하려면");
    expect(prePaymentCopy).not.toContain("결제된 금액은 없습니다");
    expect(prePaymentCopy).not.toContain("결제되지 않습니다");
    const otherCopy = applicationJustClosedCopy(false);
    expect(otherCopy).toContain("신청 기간이 끝나 신청이 확정되지 않았습니다");
    expect(otherCopy).not.toMatch(/결제|정상 요금/);
  });
});

describe("이용 불가 이유 안내", () => {
  it("서버의 14개 이유를 모두 한국어로 안내한다", () => {
    for (const reason of [
      "FEATURE_OFF",
      "NOT_SCHEDULED",
      "NOT_OPEN_YET",
      "APPLICATION_CLOSED",
      "CAPACITY_REACHED",
      "PAUSED",
      "ENDED",
      "REGISTRATION_NOT_VERIFIED",
      "ALREADY_CLAIMED",
      "SPECIAL_TARGET",
      "OTHER_BENEFIT",
      "SUBSCRIPTION_NOT_ELIGIBLE",
      "FIRST_PAYMENT_CLOSED",
      "WITHDRAWN",
    ]) {
      expect(PROMOTION_UNAVAILABLE_COPY[reason], reason).toMatch(/[가-힣]/);
    }
  });
});

describe("옛 일반 출시 혜택 안내와 함께 보일 때", () => {
  const launchPromotion = (body: Record<string, unknown>) =>
    http.get("/api/subscriptions/launch-promotion", () => HttpResponse.json(body));
  const ineligible = {
    eligibility: {
      status: "INELIGIBLE",
      offer: "NONE",
      freeMonths: 0,
      joinedAt: null,
      eligibleStartsAt: null,
      eligibleEndsAt: null,
    },
    currentTrialEndsAt: null,
  };
  const general = (currentTrialEndsAt: string | null) => ({
    eligibility: {
      status: "AWAITING_AVAILABILITY",
      offer: "GENERAL",
      freeMonths: 3,
      joinedAt: "2026-12-07T09:30:00+09:00",
      eligibleStartsAt: null,
      eligibleEndsAt: null,
    },
    currentTrialEndsAt,
  });

  it("프로모션 카드가 보이면 대상이 아니라는 옛 안내를 함께 보이지 않는다", async () => {
    prePayment(true);
    openMockPaidPromotion();
    server.use(launchPromotion(ineligible));
    show();
    expect(await screen.findByRole("heading", { name: "출시 프로모션" })).not.toBeNull();
    // 옛 안내 조회가 끝난 뒤에도 보이지 않아야 회귀를 잡는다.
    await waitFor(() => expect(screen.queryByText(/이번 출시 혜택 대상이 아니며/)).toBeNull());
    expect(screen.queryByRole("heading", { name: "출시 기념 혜택" })).toBeNull();
  });

  it("프로모션 카드가 보이면 적용된 무료 구독이 없는 옛 일반 N개월 무료 안내를 숨긴다", async () => {
    prePayment(true);
    openMockPaidPromotion();
    server.use(launchPromotion(general(null)));
    show();
    expect(await screen.findByRole("heading", { name: "출시 프로모션" })).not.toBeNull();
    await waitFor(() => expect(screen.queryByText("일반 출시 혜택 · 3개월 무료")).toBeNull());
    expect(screen.queryByRole("heading", { name: "출시 기념 혜택" })).toBeNull();
  });

  it("프로모션 카드가 보여도 실제 적용된 무료 구독 종료일 안내는 유지한다", async () => {
    prePayment(true);
    openMockPaidPromotion();
    server.use(launchPromotion(general("2027-07-15T14:30:00+09:00")));
    show();
    expect(await screen.findByRole("heading", { name: "출시 프로모션" })).not.toBeNull();
    expect(await screen.findByText("일반 출시 혜택 · 3개월 무료")).not.toBeNull();
    expect(screen.getByText("현재 구독의 무료 종료일").nextElementSibling?.textContent).toContain(
      "2027-07-15",
    );
  });

  it("프로모션 카드가 보여도 확정된 일반 혜택 기간 안내는 유지한다", async () => {
    prePayment(true);
    openMockPaidPromotion();
    server.use(
      launchPromotion({
        eligibility: {
          status: "PERIOD_CALCULATED",
          offer: "GENERAL",
          freeMonths: 3,
          joinedAt: "2026-12-07T09:30:00+09:00",
          eligibleStartsAt: "2026-12-07T09:30:00+09:00",
          eligibleEndsAt: "2027-03-07T09:30:00+09:00",
        },
        currentTrialEndsAt: null,
      }),
    );
    show();
    expect(await screen.findByRole("heading", { name: "출시 프로모션" })).not.toBeNull();
    expect(await screen.findByText("일반 출시 혜택 · 3개월 무료")).not.toBeNull();
    expect(screen.getByText("확인된 혜택 기간").nextElementSibling?.textContent).toContain(
      "2027-03-07",
    );
  });

  it("프로모션 카드가 다른 혜택 이용 중이라는 이용 불가 이유만 안내하면 옛 안내를 그대로 보인다", async () => {
    prePayment(true);
    openMockPaidPromotion(Date.now(), { ineligibleReason: "OTHER_BENEFIT" });
    server.use(launchPromotion(general(null)));
    show();
    expect(await screen.findByRole("heading", { name: "출시 프로모션" })).not.toBeNull();
    expect(await screen.findByText("일반 출시 혜택 · 3개월 무료")).not.toBeNull();
  });

  it("프로모션 카드가 보여도 별도 약정 혜택과 발급된 무료 이용권 안내는 유지한다", async () => {
    prePayment(true);
    openMockPaidPromotion();
    server.use(
      launchPromotion({
        eligibility: {
          status: "AWAITING_AVAILABILITY",
          offer: "INTERVIEW",
          freeMonths: 6,
          joinedAt: "2026-12-07T09:30:00+09:00",
          eligibleStartsAt: null,
          eligibleEndsAt: null,
        },
        currentTrialEndsAt: null,
      }),
    );
    show();
    expect(await screen.findByRole("heading", { name: "출시 프로모션" })).not.toBeNull();
    expect(await screen.findByText("별도 약정 혜택 · 6개월 무료")).not.toBeNull();
  });

  it("프로모션 카드가 없는 사무소에는 기존 안내를 그대로 보인다", async () => {
    prePayment(true);
    server.use(launchPromotion(ineligible));
    show();
    expect(await screen.findByText(/이번 출시 혜택 대상이 아니며/)).not.toBeNull();
    expect(screen.queryByRole("heading", { name: "출시 프로모션" })).toBeNull();
  });
});

describe("사무소 프로모션 단계 판정", () => {
  const live = (state: string, extra: Record<string, unknown> = {}) =>
    ({
      enabled: true,
      state,
      unavailableReason: null,
      contract: null,
      ...extra,
    }) as LaunchPaidPromotion;
  const contract = (withdrawnAt: string | null = null) => ({ contractId: "c1", withdrawnAt });
  // 카드 등록 화면은 첫 결제 전 단계에서만 일반 구매 닫힘 안내를 거두고, 구독 화면의 옛 안내 숨김은 첫 결제 이후 이용 단계까지 따른다.
  it.each([
    ["ELIGIBLE", true, true],
    ["CARD_REQUIRED", true, true],
    ["READY_FOR_CONSENT", true, true],
    ["READY_FOR_FIRST_PAYMENT", true, true],
    ["PAYMENT_VERIFYING", true, true],
    ["PAID_PERIOD", false, true],
    ["FREE_PERIOD", false, true],
    ["NORMAL_BILLING", false, true],
    ["NOT_AVAILABLE", false, false],
  ])("%s 단계: 첫 결제 전 %s, 카드 안내 중 %s", (state, preFirstPayment, actionable) => {
    const data = live(state, { contract: state === "NOT_AVAILABLE" ? null : contract() });
    expect(isPromotionPreFirstPayment(data)).toBe(preFirstPayment);
    expect(isPromotionCardActionable(data)).toBe(actionable);
  });

  it("철회된 신청과 환불로 종료된 신청은 어느 단계 값이어도 둘 다 거짓이다", () => {
    const withdrawn = live("ELIGIBLE", { contract: contract("2026-12-13T12:00:00+09:00") });
    expect(isPromotionPreFirstPayment(withdrawn)).toBe(false);
    expect(isPromotionCardActionable(withdrawn)).toBe(false);
    const refunded = live("FREE_PERIOD", {
      unavailableReason: "CLOSED_BY_REFUND",
      contract: contract(),
    });
    expect(isPromotionPreFirstPayment(refunded)).toBe(false);
    expect(isPromotionCardActionable(refunded)).toBe(false);
  });
});

describe("금액·개월 하드코딩 금지", () => {
  it("프로모션 화면 코드에는 첫 결제액·정상가·할인율 숫자를 적지 않는다", () => {
    const files = [
      "launch-paid-promotion-card.tsx",
      "paid-promotion-summary.tsx",
      "launch-promotion-preview.tsx",
      "launch-offer-catalog.tsx",
      "../model/launch-paid-promotion-copy.ts",
      "../api/launch-paid-promotion.api.ts",
    ];
    for (const file of files) {
      const source = readFileSync(path.join(__dirname, file), "utf8");
      expect(source, file).not.toMatch(/19,?500|29,?500|39,?500|39,?000|59,?000|79,?000|50%|3개월/);
    }
  });
});
