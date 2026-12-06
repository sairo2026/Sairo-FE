// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { FlatRatePaidConversionCard } from "./flat-rate-paid-conversion-card";

const PATH = "/api/subscriptions/flat-rate-paid-conversion";
const STATEMENT =
  "프로 정액 요금제(업무 이용 정원 3명)로 유료 이용을 직접 선택해 시작합니다. 첫 결제가 성공하기 전에는 유료 이용이 시작되지 않습니다.";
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
  chargeNotBefore: "2027-03-14T00:00:00+09:00",
  cardReady: true,
  cardEnvironment: "TEST",
  statement: STATEMENT,
  statementHash: "c".repeat(64),
  statementVersion: "FLAT_RATE_PAID_CONVERSION_V1",
  consentedAt: null,
  firstPaymentAvailable: false,
  firstPaymentRequiresExplicitAction: true,
};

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

describe("유료로 이어가기 카드", () => {
  it.each([
    ["기능이 꺼져 있을 때", { enabled: false, state: "NOT_AVAILABLE" }],
    ["해당하지 않는 사무소일 때", { state: "NOT_AVAILABLE" }],
    ["이미 유료 이용 중일 때", { state: "PAID" }],
  ])("%s 아무것도 보이지 않는다", async (_name, body) => {
    status(body);
    const { queryClient } = renderOffice(<FlatRatePaidConversionCard />, { role: "OWNER" });
    await settled(queryClient);
    expect(queryClient.getQueryData(["billing", "flat-rate-paid-conversion"])).toBeDefined();
    expect(screen.queryByText("유료로 이어가기")).toBeNull();
  });

  it("대표가 아니어서 조회가 거절되어도 화면을 막지 않는다", async () => {
    server.use(http.get(PATH, () => HttpResponse.json({ code: "FORBIDDEN" }, { status: 403 })));
    const { queryClient } = renderOffice(<FlatRatePaidConversionCard />, { role: "AGENT" });
    await settled(queryClient);
    expect(screen.queryByText("유료로 이어가기")).toBeNull();
  });

  it("무료 이용 중에는 선택할 수 없고 자동 결제가 없다는 안내만 보인다", async () => {
    status({ state: "FREE_PERIOD" });
    renderOffice(<FlatRatePaidConversionCard />, { role: "OWNER" });
    expect(await screen.findByText("유료로 이어가기")).not.toBeNull();
    expect(screen.getByText(/자동으로 결제되지 않습니다/)).not.toBeNull();
    expect(
      screen.getByText(/무료 종료 뒤 30일 안에 선택하지 않으면 구독이 종료됩니다/),
    ).not.toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("선택 가능일을 모르면 날짜를 만들어 내지 않는다", async () => {
    status({ state: "FREE_PERIOD", chargeNotBefore: null });
    renderOffice(<FlatRatePaidConversionCard />, { role: "OWNER" });
    expect(await screen.findByText(/무료 이용이 끝난 뒤에 선택할 수 있습니다/)).not.toBeNull();
  });

  it("카드가 필요하면 카드 등록으로 안내하되 결제되지 않는다고 알린다", async () => {
    status({ state: "CARD_REQUIRED", cardReady: false });
    renderOffice(<FlatRatePaidConversionCard />, { role: "OWNER" });
    const link = await screen.findByRole("link", { name: "카드 등록" });
    expect(link.getAttribute("href")).toBe("/billing/card");
    expect(screen.getByText(/카드를 등록해도 결제되지/)).not.toBeNull();
    expect(screen.queryByRole("button", { name: /동의/ })).toBeNull();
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
    renderOffice(<FlatRatePaidConversionCard />, { role: "OWNER" });
    expect(await screen.findByText(STATEMENT)).not.toBeNull();
    const button = screen.getByRole("button", { name: "유료 이어가기 동의 기록" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByRole("checkbox"));
    await user.click(button);
    await waitFor(() => expect(sent).not.toBeNull());
    expect(sent).toEqual({
      contractId: base.contractId,
      termsVersion: "TEST-V1",
      monthlyAmountWon: 59000,
      vatAmountWon: 5364,
      memberLimit: 3,
      statementHash: "c".repeat(64),
      confirmed: true,
    });
    expect(
      await screen.findByText(/동의를 기록했습니다\. 결제는 아직 시작되지 않았습니다/),
    ).not.toBeNull();
    expect(screen.queryByRole("button", { name: "유료 이어가기 동의 기록" })).toBeNull();
    // 결제는 이 카드에서 시작하지 않는다. 첫 결제 요청을 보내는 버튼이 없어야 한다.
    expect(screen.queryByRole("button", { name: /결제/ })).toBeNull();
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
      renderOffice(<FlatRatePaidConversionCard />, { role: "OWNER" });
      await user.click(await screen.findByRole("checkbox"));
      await user.click(screen.getByRole("button", { name: "유료 이어가기 동의 기록" }));
      await waitFor(() => expect(reads).toBeGreaterThan(1));
      if (code === "PAYMENT_METHOD_REQUIRED") {
        // 카드가 사라졌다는 새 상태를 따라 카드 등록 안내로 바뀐다.
        expect(await screen.findByRole("link", { name: "카드 등록" })).not.toBeNull();
      } else {
        expect(await screen.findByText(message)).not.toBeNull();
        expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
      }
    },
  );

  it("알 수 없는 단계가 오면 아무것도 약속하지 않고 보이지 않는다", async () => {
    status({ state: "SOMETHING_NEW" });
    const { queryClient } = renderOffice(<FlatRatePaidConversionCard />, { role: "OWNER" });
    await settled(queryClient);
    expect(screen.queryByText("유료로 이어가기")).toBeNull();
  });
});
