// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { buildSubscription } from "@/mocks/handlers/billing";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { FlatRatePaidConversionCard } from "./flat-rate-paid-conversion-card";

const PATH = "/api/subscriptions/flat-rate-paid-conversion";
const STATEMENT =
  "프로 정액 요금제(업무 이용 정원 3명)로 유료 이용을 직접 선택해 시작합니다. 첫 결제가 성공하기 전에는 유료 이용이 시작되지 않습니다.";
const checkItems = [
  { code: "FLAT_CONVERSION_RECURRING_V2", text: "서버 정기결제 조건 확인", sha256: "1".repeat(64) },
  {
    code: "FLAT_CONVERSION_REFUND_ACK_V2",
    text: "서버 해지·환불 조건 확인",
    sha256: "2".repeat(64),
  },
];
const base = {
  enabled: true,
  state: "READY_FOR_CONSENT",
  contractId: "018d7680-8fa2-7af1-8b91-d96dca04ef02",
  planCode: "PRO",
  planName: "프로",
  memberLimit: 3,
  monthlyAmountWon: 59000,
  vatAmountWon: 5364,
  vatIncluded: true,
  termsVersion: "TEST-V1",
  termsContentHash: "a".repeat(64),
  chargeNotBefore: "2027-03-14T00:00:00+09:00",
  cardReady: true,
  cardRegisteredAt: "2027-03-15T08:42:05.123456+09:00",
  statement: STATEMENT,
  statementHash: "c".repeat(64),
  statementVersion: "FLAT_RATE_PAID_CONVERSION_V2",
  contractKind: "GENERAL_FIRST_PAID",
  checkItems,
  consentedAt: null,
  firstPaymentAvailable: false,
  firstPaymentRequiresExplicitAction: true,
};

const sub = buildSubscription({ status: "PRE_PAYMENT" });

let stop: () => void;
beforeAll(() => {
  stop = startMockServer();
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
});
afterAll(() => stop());

function status(body: Record<string, unknown>) {
  server.use(http.get(PATH, () => HttpResponse.json({ ...base, ...body })));
}

async function settled(queryClient: { isFetching: () => number }) {
  await waitFor(() => expect(queryClient.isFetching()).toBe(0));
}

async function checkBoth(user: ReturnType<typeof userEvent.setup>) {
  for (const box of await screen.findAllByRole("checkbox")) await user.click(box);
}

describe("유료로 이어가기 카드", () => {
  it.each([
    ["기능이 꺼져 있을 때", { enabled: false, state: "NOT_AVAILABLE" }],
    ["해당하지 않는 사무소일 때", { state: "NOT_AVAILABLE" }],
    ["이미 유료 이용 중일 때", { state: "PAID" }],
  ])("%s 아무것도 보이지 않는다", async (_name, body) => {
    status(body);
    const { queryClient } = renderOffice(<FlatRatePaidConversionCard subscription={sub} />, {
      role: "OWNER",
    });
    await settled(queryClient);
    expect(queryClient.getQueryData(["billing", "flat-rate-paid-conversion"])).toBeDefined();
    expect(screen.queryByText("유료로 이어가기")).toBeNull();
  });

  it("일반 사무소가 자격 확인 중이면 확인 중이라고만 알리고 어떤 단추도 보이지 않는다", async () => {
    status({ state: "NOT_AVAILABLE", unavailableReason: "ELIGIBILITY_UNDER_REVIEW" });
    renderOffice(<FlatRatePaidConversionCard subscription={sub} />, { role: "OWNER" });
    expect(await screen.findByText(/사무소 자격을 확인하고 있습니다/)).not.toBeNull();
    expect(screen.getByText(/확인 중에는 청구와 결제가 시작되지 않습니다/)).not.toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("자격 확인 중 신호가 와도 이미 유료인 사무소에는 보이지 않는다", async () => {
    status({ state: "NOT_AVAILABLE", unavailableReason: "ELIGIBILITY_UNDER_REVIEW" });
    const active = buildSubscription({ status: "ACTIVE" });
    const { queryClient } = renderOffice(<FlatRatePaidConversionCard subscription={active} />, {
      role: "OWNER",
    });
    await settled(queryClient);
    expect(screen.queryByText("유료 이용 안내")).toBeNull();
    expect(screen.queryByText(/사무소 자격을 확인하고 있습니다/)).toBeNull();
  });

  it("대표가 아니어서 조회가 거절되어도 화면을 막지 않는다", async () => {
    server.use(http.get(PATH, () => HttpResponse.json({ code: "FORBIDDEN" }, { status: 403 })));
    const { queryClient } = renderOffice(<FlatRatePaidConversionCard subscription={sub} />, {
      role: "AGENT",
    });
    await settled(queryClient);
    expect(screen.queryByText("유료로 이어가기")).toBeNull();
  });

  it("무료 이용 중에는 선택할 수 없고 자동 결제가 없다는 안내만 보인다", async () => {
    status({ state: "FREE_PERIOD" });
    renderOffice(<FlatRatePaidConversionCard subscription={sub} />, { role: "OWNER" });
    expect(await screen.findByText("유료로 이어가기")).not.toBeNull();
    expect(screen.getByText(/자동으로 결제되지 않습니다/)).not.toBeNull();
    expect(
      screen.getByText(/무료 종료 뒤 30일 안에 선택하지 않으면 구독이 종료됩니다/),
    ).not.toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("선택 가능일을 모르면 날짜를 만들어 내지 않는다", async () => {
    status({ state: "FREE_PERIOD", chargeNotBefore: null });
    renderOffice(<FlatRatePaidConversionCard subscription={sub} />, { role: "OWNER" });
    expect(await screen.findByText(/무료 이용이 끝난 뒤에 선택할 수 있습니다/)).not.toBeNull();
  });

  it("카드가 필요하면 카드 등록으로 안내하되 결제되지 않는다고 알린다", async () => {
    status({ state: "CARD_REQUIRED", cardReady: false });
    renderOffice(<FlatRatePaidConversionCard subscription={sub} />, { role: "OWNER" });
    const link = await screen.findByRole("link", { name: "카드 등록" });
    expect(link.getAttribute("href")).toBe("/billing/card");
    expect(screen.getByText(/카드를 등록해도 결제되지/)).not.toBeNull();
    expect(screen.queryByRole("button", { name: /동의/ })).toBeNull();
  });

  it("체크가 둘로 나뉘어 하나만 선택해서는 동의를 기록할 수 없다", async () => {
    status({});
    const user = userEvent.setup();
    renderOffice(<FlatRatePaidConversionCard subscription={sub} />, { role: "OWNER" });
    const boxes = await screen.findAllByRole("checkbox");
    expect(boxes).toHaveLength(2);
    expect(
      screen.getByRole("checkbox", {
        name: "서버 해지·환불 조건 확인",
      }),
    ).toHaveProperty("checked", false);
    const button = screen.getByRole("button", { name: "유료 이어가기 동의 기록" });
    await user.click(boxes[1] as HTMLElement);
    expect(button).toHaveProperty("disabled", true);
    await user.click(boxes[0] as HTMLElement);
    expect(button).toHaveProperty("disabled", false);
    await user.click(boxes[1] as HTMLElement);
    expect(button).toHaveProperty("disabled", true);
  });

  it("동의하기 전에는 기록할 수 없고, 서버가 준 값을 그대로 되돌려 보내 동의를 기록한다", async () => {
    let calls = 0;
    status({});
    let sent: unknown = null;
    server.use(
      http.get(PATH, () =>
        HttpResponse.json(
          calls === 0
            ? base
            : {
                ...base,
                state: "CONSENTED",
                consentedAt: "2027-03-15T09:00:00+09:00",
                firstPaymentAvailable: true,
              },
        ),
      ),
      http.post(PATH, async ({ request }) => {
        expect(request.headers.get("Idempotency-Key")).toBeTruthy();
        sent = await request.json();
        calls += 1;
        return HttpResponse.json({
          ...base,
          state: "CONSENTED",
          consentedAt: "2027-03-15T09:00:00+09:00",
          firstPaymentAvailable: true,
        });
      }),
    );
    const user = userEvent.setup();
    renderOffice(<FlatRatePaidConversionCard subscription={sub} />, { role: "OWNER" });
    expect(await screen.findByText(STATEMENT)).not.toBeNull();
    const button = screen.getByRole("button", { name: "유료 이어가기 동의 기록" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    await checkBoth(user);
    await user.click(button);
    await waitFor(() => expect(sent).not.toBeNull());
    expect(sent).toEqual({
      contractId: base.contractId,
      termsVersion: "TEST-V1",
      termsContentHash: base.termsContentHash,
      expectedCardRegisteredAt: base.cardRegisteredAt,
      monthlyAmountWon: 59000,
      vatAmountWon: 5364,
      memberLimit: 3,
      statementHash: "c".repeat(64),
      confirmed: true,
      acknowledgedCheckItems: checkItems.map(({ code, sha256 }) => ({ code, sha256 })),
    });
    expect(
      await screen.findByText(/동의를 기록했습니다\. 동의만으로는 결제되지 않습니다/),
    ).not.toBeNull();
    expect(screen.queryByRole("button", { name: "유료 이어가기 동의 기록" })).toBeNull();
    // 결제는 이 카드에서 시작하지 않는다. 첫 결제 요청을 보내는 버튼이 없어야 한다.
    expect(screen.queryByRole("button", { name: /결제/ })).toBeNull();
  });

  it("일반 정액제의 카드 등록 시각이 없으면 동의를 막고 최신 결제수단을 다시 조회한다", async () => {
    let reads = 0;
    server.use(
      http.get(PATH, () => {
        reads += 1;
        return HttpResponse.json(reads === 1 ? { ...base, cardRegisteredAt: null } : base);
      }),
    );
    const user = userEvent.setup();
    renderOffice(<FlatRatePaidConversionCard subscription={sub} />, { role: "OWNER" });
    const retry = await screen.findByRole("button", { name: "결제수단 다시 확인" });
    expect(screen.queryByRole("checkbox")).toBeNull();
    await user.click(retry);
    const boxes = await screen.findAllByRole("checkbox");
    expect(boxes).toHaveLength(2);
    boxes.forEach((box) => expect(box).toHaveProperty("checked", false));
  });

  it("카드 등록 시각만 바뀌면 이전에 선택한 두 체크를 모두 초기화한다", async () => {
    status({});
    const user = userEvent.setup();
    const { queryClient } = renderOffice(<FlatRatePaidConversionCard subscription={sub} />, {
      role: "OWNER",
    });
    await checkBoth(user);
    const label = "유료 이어가기 동의 기록";
    expect(screen.getByRole("button", { name: label })).toHaveProperty("disabled", false);
    status({ cardRegisteredAt: "2027-03-15T08:43:05.123456+09:00" });
    await queryClient.invalidateQueries({ queryKey: ["billing", "flat-rate-paid-conversion"] });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: label })).toHaveProperty("disabled", true),
    );
    screen.getAllByRole("checkbox").forEach((box) => expect(box).toHaveProperty("checked", false));
  });

  it.each([
    ["CONSENT_TERMS_MISMATCH", /최신 내용과 달라/],
    ["PAYMENT_METHOD_REQUIRED", /사용할 수 있는 카드가 확인되지 않아/],
    ["OFFICE_SEAT_LIMIT_EXCEEDED", /정원을 넘어/],
    ["INVALID_TRANSITION", /최신 내용과 달라/],
  ])(
    "%s 거절이면 내용을 다시 읽고 동의 체크를 풀어 처음부터 다시 확인하게 한다",
    async (code, message) => {
      let reads = 0;
      server.use(
        http.get(PATH, () => {
          reads += 1;
          return HttpResponse.json(
            code === "PAYMENT_METHOD_REQUIRED" && reads > 1
              ? { ...base, state: "CARD_REQUIRED", cardReady: false }
              : base,
          );
        }),
        http.post(PATH, () => HttpResponse.json({ code }, { status: 409 })),
      );
      const user = userEvent.setup();
      renderOffice(<FlatRatePaidConversionCard subscription={sub} />, { role: "OWNER" });
      await checkBoth(user);
      await user.click(screen.getByRole("button", { name: "유료 이어가기 동의 기록" }));
      await waitFor(() => expect(reads).toBeGreaterThan(1));
      if (code === "PAYMENT_METHOD_REQUIRED") {
        // 카드가 사라졌다는 새 상태를 따라 카드 등록 안내로 바뀐다.
        expect(await screen.findByRole("link", { name: "카드 등록" })).not.toBeNull();
      } else {
        expect(await screen.findByText(message)).not.toBeNull();
        screen
          .getAllByRole("checkbox")
          .forEach((box) => expect((box as HTMLInputElement).checked).toBe(false));
      }
    },
  );

  it.each([
    ["이미 유료로 이용 중이면", buildSubscription({ status: "ACTIVE" })],
    ["구독이 끝났으면", buildSubscription({ status: "ENDED" })],
    [
      "결제 결과를 확인하는 중이면",
      buildSubscription({
        status: "PRE_PAYMENT",
        latestInvoice: { invoiceId: 1, status: "VERIFYING" },
      }),
    ],
  ])(
    "이어가기 조회가 낡았어도 %s 아직 결제되지 않았다는 안내를 보이지 않는다",
    async (_name, subscription) => {
      status({ state: "CONSENTED", firstPaymentAvailable: true });
      const { queryClient } = renderOffice(
        <FlatRatePaidConversionCard subscription={subscription} />,
        {
          role: "OWNER",
        },
      );
      await settled(queryClient);
      expect(queryClient.getQueryData(["billing", "flat-rate-paid-conversion"])).toMatchObject({
        state: "CONSENTED",
      });
      expect(screen.queryByText("유료로 이어가기")).toBeNull();
      expect(screen.queryByText(/동의를 기록했습니다/)).toBeNull();
    },
  );

  it("동의 완료 카드는 동의만으로는 결제되지 않는다고 알리고 결제 버튼을 두지 않는다", async () => {
    status({
      state: "CONSENTED",
      firstPaymentAvailable: true,
      consentedAt: "2027-03-15T09:00:00+09:00",
    });
    renderOffice(<FlatRatePaidConversionCard subscription={sub} />, { role: "OWNER" });
    expect(await screen.findByText(/동의만으로는 결제되지 않습니다/)).not.toBeNull();
    expect(screen.getByText("동의한 문구")).not.toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("유료 이용 중 대표가 바뀌어 동의가 필요하면 다시 동의를 받고 첫 결제 안내는 하지 않는다", async () => {
    let sent = 0;
    server.use(
      http.get(PATH, () => HttpResponse.json(base)),
      http.post(PATH, () => {
        sent += 1;
        return HttpResponse.json({ ...base, state: "PAID" });
      }),
    );
    const user = userEvent.setup();
    renderOffice(
      <FlatRatePaidConversionCard subscription={buildSubscription({ status: "ACTIVE" })} />,
      { role: "OWNER" },
    );
    expect(await screen.findByText(/대표가 바뀌어 이전 동의가 철회되었습니다/)).not.toBeNull();
    expect(screen.queryByText(/첫 결제는 이어서/)).toBeNull();
    expect(screen.getByRole("note").textContent).toMatch(/이미 유료로 이용 중인 사무소/);
    await checkBoth(user);
    await user.click(screen.getByRole("button", { name: "유료 이어가기 동의 기록" }));
    await waitFor(() => expect(sent).toBe(1));
    // 동의가 유효한 유료 사무소는 PAID이므로 카드가 사라진다.
    await waitFor(() => expect(screen.queryByText("유료로 이어가기")).toBeNull());
  });

  it("유료 이용 중이고 동의도 유효하면(PAID) 아무것도 보이지 않는다", async () => {
    status({ state: "PAID" });
    const { queryClient } = renderOffice(
      <FlatRatePaidConversionCard subscription={buildSubscription({ status: "ACTIVE" })} />,
      { role: "OWNER" },
    );
    await settled(queryClient);
    expect(screen.queryByText("유료로 이어가기")).toBeNull();
  });

  it("유료 이용 중에는 동의 완료 단계 안내를 보이지 않는다", async () => {
    status({ state: "CONSENTED", firstPaymentAvailable: true });
    const { queryClient } = renderOffice(
      <FlatRatePaidConversionCard subscription={buildSubscription({ status: "PAST_DUE_GRACE" })} />,
      { role: "OWNER" },
    );
    await settled(queryClient);
    expect(screen.queryByText(/동의를 기록했습니다/)).toBeNull();
  });

  it("알 수 없는 단계가 오면 아무것도 약속하지 않고 보이지 않는다", async () => {
    status({ state: "SOMETHING_NEW" });
    const { queryClient } = renderOffice(<FlatRatePaidConversionCard subscription={sub} />, {
      role: "OWNER",
    });
    await settled(queryClient);
    expect(screen.queryByText("유료로 이어가기")).toBeNull();
  });
});
