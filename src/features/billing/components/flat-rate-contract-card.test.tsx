// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { MOCK_LAUNCH_OFFER } from "@/mocks/handlers/billing";
import { forgetConfirmedSessionPrincipalInTab } from "@/shared/session/session-principal";
import { BillingPlansScreen } from "./billing-plans-screen";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { readAcceptedQuoteId, writeAcceptedQuoteId } from "../api/flat-rate-contract.api";
import { launchPaidPromotionKeys } from "../api/launch-paid-promotion.api";
import { FlatRateContractCard } from "./flat-rate-contract-card";

const PATH = "/api/subscriptions/flat-rate-contract";
const checkItems = [
  { code: "FLAT_CONTRACT_CONFIRM_V2", text: "서버 계약 조건 확인", sha256: "1".repeat(64) },
  { code: "FLAT_CONTRACT_REFUND_ACK_V2", text: "서버 해지·환불 조건 확인", sha256: "2".repeat(64) },
];
const offer = {
  kind: "GENERAL_FIRST_PAID",
  status: "AWAITING_CHARGE_APPROVAL",
  quoteId: "018d7680-8fa2-7af1-8b91-d96dca04eff1",
  planCode: "PRO",
  planName: "프로",
  priceRevision: 1,
  memberLimit: 3,
  occupiedSeats: 2,
  monthlyAmountWon: 59000,
  vatAmountWon: 5364,
  vatIncluded: true,
  termsVersion: "TEST-V1",
  termsContentHash: "a".repeat(64),
  termsUrl: "/legal/subscription-terms",
  firstChargeEligibleAt: "2027-03-14T00:00:00+09:00",
  statementVersion: "FLAT_RATE_CONTRACT_V2",
  statement:
    "월 59,000원(부가세 포함)으로 이용하는 데 동의합니다.\n결제는 별도 승인 뒤에 시작됩니다.",
  statementHash: "b".repeat(64),
  checkItems,
};
const contract = {
  contractId: "018d7680-8fa2-7af1-8b91-d96dca04ef02",
  kind: offer.kind,
  quoteId: offer.quoteId,
  planCode: "PRO",
  priceRevision: 1,
  memberLimit: 3,
  occupiedSeats: 2,
  monthlyAmountWon: 59000,
  vatAmountWon: 5364,
  vatIncluded: true,
  termsVersion: "TEST-V1",
  termsContentHash: offer.termsContentHash,
  statementVersion: offer.statementVersion,
  statement: offer.statement,
  statementHash: offer.statementHash,
  confirmedAt: "2026-12-20T10:00:00+09:00",
  firstChargeEligibleAt: offer.firstChargeEligibleAt,
  status: "AWAITING_CHARGE_APPROVAL",
  chargeEnabled: false,
};

const nextQuoteId = "018d7680-8fa2-7af1-8b91-d96dca04eff9";
const quote = {
  quoteId: nextQuoteId,
  planCode: "PRO",
  priceRevision: 1,
  memberLimit: 3,
  occupiedSeats: 2,
  displayedMonthlyAmountWon: 59000,
  vatIncluded: true,
  totalAmountWon: 59000,
  vatAmountWon: 5364,
  termsVersion: "TEST-V1",
  termsContentHash: "a".repeat(64),
  termsUrl: "/legal/subscription-terms",
  expiresAt: "2099-01-07T14:30:00+09:00",
  acceptedAt: null as string | null,
  acceptanceEnabled: true,
  chargeEnabled: false,
};

let stop: () => void;
beforeAll(() => {
  stop = startMockServer();
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  window.sessionStorage.clear();
});
afterAll(() => stop());

function status(body: Record<string, unknown>) {
  server.use(http.get(PATH, () => HttpResponse.json(body)));
}

async function checkBoth(user: ReturnType<typeof userEvent.setup>) {
  for (const box of await screen.findAllByRole("checkbox")) await user.click(box);
}

describe("유료 정액 계약 확정 카드", () => {
  it.each(["FLAT_RATE_CONTRACT_V1", "FLAT_RATE_CONTRACT_V2"])(
    "출시 무료 이용 계속 계약 %s는 서버 체크 목록 없이 기존 확인 한 항목을 유지한다",
    async (statementVersion) => {
      status({
        enabled: true,
        contract: null,
        offer: {
          ...offer,
          kind: "LAUNCH_TRIAL_CONTINUATION",
          statementVersion,
          checkItems: undefined,
        },
        chargeEnabled: false,
      });
      renderOffice(<FlatRateContractCard />, { role: "OWNER" });
      expect(await screen.findAllByRole("checkbox")).toHaveLength(1);
    },
  );

  it("확정 직전에 출시 프로모션이 열려 있거나 확인하지 못하면 정상 요금 계약을 보내지 않는다", async () => {
    const user = userEvent.setup();
    let unavailable = true;
    let posted = 0;
    status({ enabled: true, contract: null, offer, chargeEnabled: false });
    server.use(
      http.get("/api/subscriptions/launch-paid-promotion", () =>
        unavailable
          ? HttpResponse.json({ code: "INTERNAL_ERROR", message: "x" }, { status: 500 })
          : HttpResponse.json({
              enabled: true,
              state: "ELIGIBLE",
              cardReady: false,
              reconsentRequired: false,
              firstPaymentRequiresExplicitAction: true,
            }),
      ),
      http.post(PATH, () => {
        posted += 1;
        return HttpResponse.json(contract);
      }),
    );
    renderOffice(<FlatRateContractCard />, { role: "OWNER" });
    await checkBoth(user);
    await user.click(screen.getByRole("button", { name: "계약 내용 확정 기록" }));
    expect(
      await screen.findByText(/신청 가능 여부를 확인하지 못해 계약을 확정하지/),
    ).not.toBeNull();
    unavailable = false;
    await user.click(screen.getByRole("button", { name: "계약 내용 확정 기록" }));
    expect(await screen.findByText(/출시 프로모션이 열려 있어 정상 요금 계약을/)).not.toBeNull();
    expect(posted).toBe(0);
  });

  it("확정용 확인이 늦는 사이 화면이 신청 가능을 먼저 확인했거나 화면을 떠났으면 계약을 보내지 않는다", async () => {
    const user = userEvent.setup();
    const closed = {
      enabled: true,
      state: "NOT_AVAILABLE",
      cardReady: false,
      reconsentRequired: false,
      firstPaymentRequiresExplicitAction: true,
    };
    const held: Array<() => void> = [];
    let posted = 0;
    status({ enabled: true, contract: null, offer, chargeEnabled: false });
    server.use(
      http.get("/api/subscriptions/launch-paid-promotion", async () => {
        await new Promise<void>((resolve) => held.push(resolve));
        return HttpResponse.json(closed);
      }),
      http.post(PATH, () => {
        posted += 1;
        return HttpResponse.json(contract);
      }),
    );
    const { queryClient, unmount } = renderOffice(<FlatRateContractCard />, { role: "OWNER" });
    await checkBoth(user);
    await user.click(screen.getByRole("button", { name: "계약 내용 확정 기록" }));
    await waitFor(() => expect(held).toHaveLength(1));
    queryClient.setQueryData(launchPaidPromotionKeys.status(null), {
      ...closed,
      state: "ELIGIBLE",
    });
    held[0]?.();
    expect(await screen.findByText(/출시 프로모션이 열려 있어 정상 요금 계약을/)).not.toBeNull();

    queryClient.removeQueries({ queryKey: launchPaidPromotionKeys.all });
    await user.click(screen.getByRole("button", { name: "계약 내용 확정 기록" }));
    await waitFor(() => expect(held).toHaveLength(2));
    unmount();
    held[1]?.();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(posted).toBe(0);
  });

  it("계약을 보낸 뒤 로그인이 바뀌면 이전 사무소의 계약 기록을 저장하지 않는다", async () => {
    const user = userEvent.setup();
    let release: (() => void) | undefined;
    status({ enabled: true, contract: null, offer, chargeEnabled: false });
    server.use(
      http.post(PATH, async () => {
        await new Promise<void>((resolve) => (release = resolve));
        return HttpResponse.json(contract);
      }),
    );
    const { queryClient } = renderOffice(<FlatRateContractCard />, { role: "OWNER" });
    await checkBoth(user);
    await user.click(screen.getByRole("button", { name: "계약 내용 확정 기록" }));
    await waitFor(() => expect(release).toBeDefined());
    const written = vi.spyOn(queryClient, "setQueryData");
    forgetConfirmedSessionPrincipalInTab("member");
    release?.();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(written).not.toHaveBeenCalled();
    expect(screen.queryByText("확정한 문구")).toBeNull();
  });

  it("견적 수락과 계약 확정은 한 번에 하나만 진행하고 새 견적으로만 계약한다", async () => {
    const user = userEvent.setup();
    const held: Array<() => void> = [];
    let hold = false;
    const posted: string[] = [];
    const accepting: Array<() => void> = [];
    let releasePost: (() => void) | undefined;
    writeAcceptedQuoteId(offer.quoteId);
    server.use(
      http.get("/api/public/launch-offer", () =>
        HttpResponse.json({ ...MOCK_LAUNCH_OFFER, quoteAcceptanceEnabled: true }),
      ),
      http.get("/api/subscriptions/launch-paid-promotion", async () => {
        if (hold) await new Promise<void>((resolve) => held.push(resolve));
        return HttpResponse.json({
          enabled: true,
          state: "NOT_AVAILABLE",
          cardReady: false,
          reconsentRequired: false,
          firstPaymentRequiresExplicitAction: true,
        });
      }),
      http.post("/api/subscriptions/flat-rate-quotes", () =>
        HttpResponse.json(quote, { status: 201 }),
      ),
      http.post(`/api/subscriptions/flat-rate-quotes/${nextQuoteId}/accept`, async () => {
        await new Promise<void>((resolve) => accepting.push(resolve));
        return HttpResponse.json({ ...quote, acceptedAt: "2026-12-29T09:30:00+09:00" });
      }),
      http.get(PATH, ({ request }) =>
        HttpResponse.json({
          enabled: true,
          contract: null,
          offer: { ...offer, quoteId: new URL(request.url).searchParams.get("quoteId") },
          chargeEnabled: false,
        }),
      ),
      http.post(PATH, async ({ request }) => {
        posted.push(((await request.json()) as { quoteId: string }).quoteId);
        await new Promise<void>((resolve) => (releasePost = resolve));
        return HttpResponse.json({ code: "INTERNAL_ERROR", message: "x" }, { status: 500 });
      }),
    );
    renderOffice(<BillingPlansScreen />, { role: "OWNER" });
    const confirm = await screen.findByRole("button", { name: "계약 내용 확정 기록" });
    await user.click(await screen.findByRole("button", { name: "프로 견적 보기" }));
    await screen.findByRole("button", { name: "견적 수락 기록" });
    for (const box of screen.getAllByRole("checkbox")) await user.click(box);
    const acceptButton = () => screen.getByRole("button", { name: "견적 수락 기록" });
    const off = (button: HTMLElement) =>
      (button as HTMLButtonElement).disabled || button.getAttribute("aria-disabled") === "true";

    // 계약을 확인하고 보내는 동안에는 다른 견적을 수락할 수 없다.
    hold = true;
    await user.click(confirm);
    await waitFor(() => expect(held).toHaveLength(1));
    await waitFor(() => expect(off(acceptButton())).toBe(true));
    await user.click(acceptButton());
    expect(accepting).toHaveLength(0);
    held[0]?.();
    await waitFor(() => expect(posted).toEqual([offer.quoteId]));
    expect(off(acceptButton())).toBe(true);
    releasePost?.();

    // 견적을 수락하는 동안에는 이전 견적으로 계약할 수 없다.
    hold = false;
    await waitFor(() => expect(off(acceptButton())).toBe(false));
    await user.click(acceptButton());
    await waitFor(() => expect(accepting).toHaveLength(1));
    const previous = screen.getByRole("button", { name: "계약 내용 확정 기록" });
    await waitFor(() => expect(off(previous)).toBe(true));
    await user.click(previous);
    accepting[0]?.();
    await screen.findByText("견적 수락을 기록했습니다. 결제는 진행되지 않았습니다.");
    expect(posted).toEqual([offer.quoteId]);

    // 수락을 마치면 새 견적으로 계약한다.
    await waitFor(() => expect(screen.getAllByRole("checkbox")).toHaveLength(2));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "계약 내용 확정 기록" })).not.toBe(previous),
    );
    await checkBoth(user);
    await user.click(screen.getByRole("button", { name: "계약 내용 확정 기록" }));
    await waitFor(() => expect(posted).toEqual([offer.quoteId, nextQuoteId]));
    releasePost?.();
  });

  it("수락 응답이 오기 전에 화면을 떠났다가 돌아와도 이전 견적으로 계약하지 않는다", async () => {
    const user = userEvent.setup();
    let accept: (() => void) | undefined;
    const posted: string[] = [];
    writeAcceptedQuoteId(offer.quoteId);
    server.use(
      http.get("/api/public/launch-offer", () =>
        HttpResponse.json({ ...MOCK_LAUNCH_OFFER, quoteAcceptanceEnabled: true }),
      ),
      http.get("/api/subscriptions/launch-paid-promotion", () =>
        HttpResponse.json({
          enabled: true,
          state: "NOT_AVAILABLE",
          cardReady: false,
          reconsentRequired: false,
          firstPaymentRequiresExplicitAction: true,
        }),
      ),
      http.post("/api/subscriptions/flat-rate-quotes", () =>
        HttpResponse.json(quote, { status: 201 }),
      ),
      http.post(`/api/subscriptions/flat-rate-quotes/${nextQuoteId}/accept`, async () => {
        await new Promise<void>((resolve) => (accept = resolve));
        return HttpResponse.json({ ...quote, acceptedAt: "2026-12-29T09:30:00+09:00" });
      }),
      http.get(PATH, ({ request }) =>
        HttpResponse.json({
          enabled: true,
          contract: null,
          offer: { ...offer, quoteId: new URL(request.url).searchParams.get("quoteId") },
          chargeEnabled: false,
        }),
      ),
      http.post(PATH, async ({ request }) => {
        posted.push(((await request.json()) as { quoteId: string }).quoteId);
        return HttpResponse.json(contract);
      }),
    );
    const { queryClient, unmount } = renderOffice(<BillingPlansScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "프로 견적 보기" }));
    const button = await screen.findByRole("button", { name: "견적 수락 기록" });
    for (const box of screen.getAllByRole("checkbox")) await user.click(box);
    await user.click(button);
    await waitFor(() => expect(accept).toBeDefined());
    unmount();

    renderOffice(<BillingPlansScreen />, { role: "OWNER", queryClient });
    const previous = await screen.findByRole("button", { name: "계약 내용 확정 기록" });
    await checkBoth(user);
    await user.click(previous);
    expect(posted).toEqual([]);
    accept?.();
    await waitFor(() => expect(readAcceptedQuoteId()).toBe(nextQuoteId));
    await waitFor(() => expect(previous.isConnected).toBe(false));
    await screen.findByRole("button", { name: "계약 내용 확정 기록" });
    await checkBoth(user);
    await user.click(screen.getByRole("button", { name: "계약 내용 확정 기록" }));
    await waitFor(() => expect(posted).toEqual([nextQuoteId]));
  });

  it("기록만 보이는 상태에서는 확정 양식을 숨기고 확정한 계약은 보인다", async () => {
    status({ enabled: true, contract: null, offer, chargeEnabled: false });
    const { queryClient, unmount } = renderOffice(<FlatRateContractCard recordOnly />, {
      role: "OWNER",
    });
    await waitFor(() =>
      expect(queryClient.getQueryData(["billing", "flat-rate-contract", "none"])).toBeDefined(),
    );
    expect(screen.queryByRole("button", { name: "계약 내용 확정 기록" })).toBeNull();
    unmount();
    status({ enabled: true, contract, offer: null, chargeEnabled: false });
    renderOffice(<FlatRateContractCard recordOnly />, { role: "OWNER" });
    expect(await screen.findByText("확정한 문구")).not.toBeNull();
  });

  it("V2에 필수 확인 항목이 없으면 구버전 확인으로 진행하지 않는다", async () => {
    status({
      enabled: true,
      contract: null,
      offer: { ...offer, checkItems: [] },
      chargeEnabled: false,
    });
    renderOffice(<FlatRateContractCard />, { role: "OWNER" });
    expect(await screen.findByText(/확인 항목 전체를 불러온 뒤/)).not.toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("button", { name: "계약 내용 확정 기록" })).toBeNull();
  });

  it("서버가 기능을 열지 않았고 확정 기록도 없으면 아무것도 보이지 않는다", async () => {
    status({ enabled: false, contract: null, offer: null, chargeEnabled: false });
    const { container, queryClient } = renderOffice(<FlatRateContractCard />, { role: "OWNER" });
    // 응답을 받아 처리한 뒤에 비어 있는지 확인한다. 요청이 나가는 순간에는 어떤 경우에도 비어 있다.
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(queryClient.getQueryData(["billing", "flat-rate-contract", "none"])).toMatchObject({
      enabled: false,
    });
    expect(screen.queryByText("유료 정액 계약 확정")).toBeNull();
    expect(container.querySelector("section, h2")).toBeNull();
  });

  it("기능이 열려 있어도 확정할 내용이 없으면 보이지 않고 조회 오류도 화면을 막지 않는다", async () => {
    status({ enabled: true, contract: null, offer: null, chargeEnabled: false });
    const first = renderOffice(<FlatRateContractCard />, { role: "OWNER" });
    await waitFor(() => expect(first.queryClient.isFetching()).toBe(0));
    expect(screen.queryByText("유료 정액 계약 확정")).toBeNull();
    cleanup();

    server.use(http.get(PATH, () => HttpResponse.json({ code: "FORBIDDEN" }, { status: 403 })));
    const second = renderOffice(<FlatRateContractCard />, { role: "OWNER" });
    await waitFor(() => expect(second.queryClient.isFetching()).toBe(0));
    expect(screen.queryByText("유료 정액 계약 확정")).toBeNull();
  });

  it("체크가 둘로 나뉘어 하나만 선택해서는 확정할 수 없다", async () => {
    status({ enabled: true, contract: null, offer, chargeEnabled: false });
    const user = userEvent.setup();
    renderOffice(<FlatRateContractCard />, { role: "OWNER" });
    const boxes = await screen.findAllByRole("checkbox");
    expect(boxes).toHaveLength(2);
    expect(
      screen.getByRole("checkbox", {
        name: "서버 해지·환불 조건 확인",
      }),
    ).toHaveProperty("checked", false);
    const button = screen.getByRole("button", { name: "계약 내용 확정 기록" });
    await user.click(boxes[0] as HTMLElement);
    expect(button).toHaveProperty("disabled", true);
    await user.click(boxes[0] as HTMLElement);
    await user.click(boxes[1] as HTMLElement);
    expect(button).toHaveProperty("disabled", true);
    await user.click(boxes[0] as HTMLElement);
    expect(button).toHaveProperty("disabled", false);
  });

  it("동의하기 전에는 확정할 수 없고, 서버가 준 내용을 그대로 되돌려 보내 확정한다", async () => {
    status({ enabled: true, contract: null, offer, chargeEnabled: false });
    let sent: unknown = null;
    server.use(
      http.post(PATH, async ({ request }) => {
        expect(request.headers.get("Idempotency-Key")).toBeTruthy();
        sent = await request.json();
        // 실제 서버처럼 확정한 뒤의 조회에는 확정 기록을 돌려준다.
        status({ enabled: true, contract, offer: null, chargeEnabled: false });
        return HttpResponse.json(contract);
      }),
    );
    const user = userEvent.setup();
    renderOffice(<FlatRateContractCard />, { role: "OWNER" });
    expect(await screen.findByText(/월 59,000원\(부가세 포함\)으로 이용/)).not.toBeNull();
    expect(screen.getByText("현재 2명 · 최대 3명")).not.toBeNull();
    const button = screen.getByRole("button", { name: "계약 내용 확정 기록" });
    expect(button).toHaveProperty("disabled", true);

    await checkBoth(user);
    await user.click(button);

    expect(await screen.findByText(/계약 내용 확정을 기록했습니다/)).not.toBeNull();
    expect(screen.getByText(/이 확정만으로는 결제되지 않습니다/)).not.toBeNull();
    // 계약 상태는 확정 뒤의 결제 결과를 담지 않는다. 다시 열어도 청구가 없었다고 하지 않는다.
    expect(document.body.textContent).not.toMatch(/시작되지 않았/);
    expect(sent).toEqual({
      quoteId: offer.quoteId,
      termsVersion: "TEST-V1",
      termsContentHash: offer.termsContentHash,
      monthlyAmountWon: 59000,
      vatAmountWon: 5364,
      memberLimit: 3,
      firstChargeEligibleAt: "2027-03-14T00:00:00+09:00",
      statementHash: offer.statementHash,
      confirmed: true,
      acknowledgedCheckItems: checkItems.map(({ code, sha256 }) => ({ code, sha256 })),
    });
    expect(screen.queryByRole("button", { name: "계약 내용 확정 기록" })).toBeNull();
  });

  it("이미 확정한 기록은 기능이 꺼져 있어도 읽기 전용으로 보여 주고 청구를 시작했다고 말하지 않는다", async () => {
    status({
      enabled: false,
      contract: { ...contract, kind: "LAUNCH_TRIAL_CONTINUATION" },
      offer: null,
      chargeEnabled: false,
    });
    renderOffice(<FlatRateContractCard />, { role: "OWNER" });
    expect(await screen.findByText("확정한 문구")).not.toBeNull();
    expect(screen.getByText(/계약 내용 확정을 기록했습니다/)).not.toBeNull();
    expect(screen.queryByRole("button", { name: "계약 내용 확정 기록" })).toBeNull();
    expect(screen.getByText("출시 무료 이용 이후 유료 이용")).not.toBeNull();
  });

  it("일반 사무소 첫 유료 후보는 확정만으로 유료가 시작되지 않는다고 알린다", async () => {
    status({
      enabled: true,
      contract: {
        ...contract,
        kind: "GENERAL_FIRST_PAID",
        status: "AWAITING_PAID_ELIGIBILITY_APPROVAL",
        firstChargeEligibleAt: null,
      },
      offer: null,
      chargeEnabled: false,
    });
    renderOffice(<FlatRateContractCard />, { role: "OWNER" });
    expect(
      await screen.findByText(/이 확정만으로는 유료 이용이 시작되거나 결제되지 않습니다/),
    ).not.toBeNull();
    expect(screen.getByText("정해지지 않음")).not.toBeNull();
  });

  it("가격·약관 개정으로 새 견적이 필요하면 카드가 사라지지 않고 새 견적을 안내한다", async () => {
    status({
      enabled: true,
      contract: null,
      offer: null,
      chargeEnabled: false,
      newQuoteRequired: true,
    });
    renderOffice(<FlatRateContractCard />, { role: "OWNER" });
    expect(
      await screen.findByText(/가격이나 약관이 바뀌어 이전에 받은 견적으로는 확정할 수 없습니다/),
    ).not.toBeNull();
    expect(screen.getByText(/새 견적을 받아도 청구와 결제는 시작되지 않습니다/)).not.toBeNull();
    expect(screen.queryByRole("button", { name: "계약 내용 확정 기록" })).toBeNull();
  });

  it("새 견적 신호가 없으면 기존처럼 아무것도 보이지 않는다", async () => {
    status({ enabled: true, contract: null, offer: null, chargeEnabled: false });
    const { queryClient } = renderOffice(<FlatRateContractCard />, { role: "OWNER" });
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(screen.queryByText("유료 정액 계약 확정")).toBeNull();
  });

  it("현재 가격표로 다시 낸 견적이면 예전 안내 금액과 함께 새 견적임을 알린다", async () => {
    status({
      enabled: true,
      contract: null,
      offer: {
        ...offer,
        kind: "LAUNCH_TRIAL_CONTINUATION",
        statementVersion: "FLAT_RATE_CONTRACT_V2",
        checkItems: undefined,
        currentPriceRequote: true,
        freePeriodEnded: true,
        trialQuoteMonthlyAmountWon: 49000,
      },
      chargeEnabled: false,
    });
    renderOffice(<FlatRateContractCard />, { role: "OWNER" });
    expect(await screen.findByText("이전에 안내한 월 이용료")).not.toBeNull();
    expect(screen.getByText(/현재 가격표로 다시 낸 견적입니다/)).not.toBeNull();
    expect(screen.getByText(/무료 이용 기간은 이미 끝났습니다/)).not.toBeNull();
    expect(screen.getByRole("button", { name: "계약 내용 확정 기록" })).not.toBeNull();
  });

  it("내용이 달라졌다는 서버 거절이면 동의를 풀고 다시 읽어 다시 확인하게 한다", async () => {
    let reads = 0;
    server.use(
      http.get(PATH, () => {
        reads += 1;
        return HttpResponse.json({ enabled: true, contract: null, offer, chargeEnabled: false });
      }),
      http.post(PATH, () => HttpResponse.json({ code: "INVALID_REQUEST" }, { status: 400 })),
    );
    const user = userEvent.setup();
    renderOffice(<FlatRateContractCard />, { role: "OWNER" });
    await checkBoth(user);
    await user.click(screen.getByRole("button", { name: "계약 내용 확정 기록" }));
    expect(await screen.findByText(/최신 내용과 달라 확정하지 못했습니다/)).not.toBeNull();
    await waitFor(() => expect(reads).toBe(2));
    screen.getAllByRole("checkbox").forEach((box) => expect(box).toHaveProperty("checked", false));
    expect(screen.getByRole("button", { name: "계약 내용 확정 기록" })).toHaveProperty(
      "disabled",
      true,
    );
  });
  it("수락한 견적 번호가 있으면 그 번호로 확정할 내용을 읽는다", async () => {
    let requested: string | null = null;
    server.use(
      http.get(PATH, ({ request }) => {
        requested = new URL(request.url).searchParams.get("quoteId");
        return HttpResponse.json({ enabled: true, contract: null, offer, chargeEnabled: false });
      }),
    );
    renderOffice(<FlatRateContractCard quoteId={offer.quoteId} />, { role: "OWNER" });
    expect(await screen.findByText(/월 59,000원\(부가세 포함\)으로 이용/)).not.toBeNull();
    expect(requested).toBe(offer.quoteId);
  });

  it.each([
    "INVALID_TRANSITION",
    "OFFICE_SEAT_LIMIT_EXCEEDED",
    "RESOURCE_NOT_FOUND",
    "CONSENT_TERMS_MISMATCH",
  ])("서버가 %s로 거절해도 동의를 풀고 다시 읽어 다시 확인하게 한다", async (code) => {
    let reads = 0;
    server.use(
      http.get(PATH, () => {
        reads += 1;
        return HttpResponse.json({ enabled: true, contract: null, offer, chargeEnabled: false });
      }),
      http.post(PATH, () => HttpResponse.json({ code }, { status: 409 })),
    );
    const user = userEvent.setup();
    renderOffice(<FlatRateContractCard />, { role: "OWNER" });
    await checkBoth(user);
    await user.click(screen.getByRole("button", { name: "계약 내용 확정 기록" }));
    expect(await screen.findByText(/최신 내용과 달라 확정하지 못했습니다/)).not.toBeNull();
    await waitFor(() => expect(reads).toBe(2));
    screen.getAllByRole("checkbox").forEach((box) => expect(box).toHaveProperty("checked", false));
  });
  it("거절 뒤 다시 읽었더니 확정할 내용이 없어져도 카드가 말없이 사라지지 않고 이유를 남긴다", async () => {
    let posted = false;
    server.use(
      http.get(PATH, () =>
        HttpResponse.json({
          enabled: true,
          contract: null,
          offer: posted ? null : offer,
          chargeEnabled: false,
        }),
      ),
      http.post(PATH, () => {
        posted = true;
        return HttpResponse.json({ code: "OFFICE_SEAT_LIMIT_EXCEEDED" }, { status: 409 });
      }),
    );
    const user = userEvent.setup();
    renderOffice(<FlatRateContractCard />, { role: "OWNER" });
    await checkBoth(user);
    await user.click(screen.getByRole("button", { name: "계약 내용 확정 기록" }));
    expect(await screen.findByText(/지금은 확정할 수 있는 내용이 없습니다/)).not.toBeNull();
    expect(screen.queryByRole("button", { name: "계약 내용 확정 기록" })).toBeNull();
  });
});

describe("수락한 견적 번호 기억", () => {
  it("형식이 맞는 번호만 기억하고 읽는다", () => {
    expect(readAcceptedQuoteId()).toBeUndefined();
    writeAcceptedQuoteId("not-a-uuid");
    expect(readAcceptedQuoteId()).toBeUndefined();
    writeAcceptedQuoteId(offer.quoteId);
    expect(readAcceptedQuoteId()).toBe(offer.quoteId);
    window.sessionStorage.setItem("sairo:accepted-flat-rate-quote", "<script>");
    expect(readAcceptedQuoteId()).toBeUndefined();
  });
});
