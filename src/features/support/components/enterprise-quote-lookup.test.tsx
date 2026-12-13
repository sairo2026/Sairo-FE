// @vitest-environment jsdom
import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { errorResponse } from "@/mocks/error-responses";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { EnterpriseQuoteLookup } from "./enterprise-quote-lookup";

let stop: () => void;
beforeAll(() => {
  stop = startMockServer();
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
});
afterAll(() => stop());

const STATUS = "/api/enterprise-leads/23";
const ACCEPT = `${STATUS}/quotes/17/accept`;
const FIRST_HASH = "a".repeat(64);
const NEXT_HASH = "b".repeat(64);
const TRACKING = "test-only-tracking-key";
const READY = {
  leadId: 23,
  status: "QUOTED",
  quoteId: 17,
  quoteVersion: 3,
  quoteAmount: 150000,
  quoteExpiresAt: "2099-12-20T18:00:00+09:00",
  quoteAcceptanceOpen: true,
  quoteTermsHash: FIRST_HASH,
  quoteTerms: {
    officeCount: 2,
    seatCount: 8,
    taxAmount: 13636,
    deliveryDueAt: "2099-12-21",
    paymentMethod: "BANK_TRANSFER",
    serviceScope: "원본 검수와 자료 이전",
    refundTerms: "검수 전 요청은 전액 환불",
    copyVersion: "ENTERPRISE_QUOTE_ACCEPTANCE_V1",
    checkItems: [
      { code: "SERVICE_SCOPE_CONFIRMED", text: "서버의 서비스 범위를 확인했습니다." },
      { code: "REFUND_TERMS_ACKNOWLEDGED", text: "서버의 환불 조건을 확인했습니다." },
    ],
  },
  createdAt: "2026-12-13T08:00:00+09:00",
  updatedAt: "2026-12-13T09:00:00+09:00",
  version: 5,
};

async function openStatus() {
  const user = userEvent.setup();
  renderOffice(<EnterpriseQuoteLookup />);
  await user.click(screen.getByText("접수한 도입 문의 확인"));
  await user.type(await screen.findByRole("textbox", { name: /접수 번호/ }), "23");
  await user.type(screen.getByRole("textbox", { name: /접수 확인 코드/ }), TRACKING);
  await user.click(screen.getByRole("button", { name: "처리 상태 조회" }));
  return user;
}

async function checkItems(user: Awaited<ReturnType<typeof openStatus>>) {
  await user.click(await screen.findByLabelText("서버의 서비스 범위를 확인했습니다."));
  await user.click(screen.getByLabelText("서버의 환불 조건을 확인했습니다."));
}

describe("도입 문의 상태와 견적 수락", () => {
  it("서버가 준 두 항목을 모두 확인한 뒤 버전과 원문 해시를 보낸다", async () => {
    const payloads: unknown[] = [];
    server.use(
      http.get(STATUS, ({ request }) => {
        expect(request.headers.get("X-Tracking-Key")).toBe(TRACKING);
        expect(new URL(request.url).search).toBe("");
        return HttpResponse.json(READY);
      }),
      http.post(ACCEPT, async ({ request }) => {
        expect(request.headers.get("X-Tracking-Key")).toBe(TRACKING);
        payloads.push(await request.json());
        return HttpResponse.json({ ...READY, status: "ACCEPTED" });
      }),
    );
    const user = await openStatus();
    expect(await screen.findByText(READY.quoteTerms.serviceScope)).toBeTruthy();
    expect(screen.getByText(READY.quoteTerms.refundTerms)).toBeTruthy();
    const service = screen.getByRole<HTMLInputElement>("checkbox", {
      name: "서버의 서비스 범위를 확인했습니다.",
    });
    const refund = screen.getByRole<HTMLInputElement>("checkbox", {
      name: "서버의 환불 조건을 확인했습니다.",
    });
    const accept = screen.getByRole<HTMLButtonElement>("button", { name: "견적 수락 기록" });
    expect(service.checked).toBe(false);
    expect(refund.checked).toBe(false);
    await user.click(service);
    expect(accept.disabled).toBe(true);
    await user.click(refund);
    await user.click(accept);
    expect(await screen.findByText("견적 수락이 기록되었습니다.")).toBeTruthy();
    expect(payloads).toEqual([
      {
        acknowledgedQuoteVersion: 3,
        acknowledgedQuoteTermsHash: FIRST_HASH,
        confirmed: true,
        refundTermsAcknowledged: true,
      },
    ]);
  });

  it("이전 서버의 조회 결과는 보여 주고 근거 없는 온라인 수락은 표시하지 않는다", async () => {
    server.use(
      http.get(STATUS, () =>
        HttpResponse.json({ ...READY, quoteAcceptanceOpen: undefined, quoteTerms: undefined }),
      ),
    );
    await openStatus();
    expect(await screen.findByText("현재 온라인 견적 수락을 이용할 수 없습니다.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "견적 수락 기록" })).toBeNull();
  });

  it("견적 내용이 바뀐 경우 다시 조회하고 이전 체크를 해제한다", async () => {
    let changed = false;
    server.use(
      http.get(STATUS, () =>
        HttpResponse.json(
          changed ? { ...READY, quoteVersion: 4, quoteTermsHash: NEXT_HASH } : READY,
        ),
      ),
      http.post(ACCEPT, () => {
        changed = true;
        return errorResponse(409, "VERSION_CONFLICT", "견적이 변경되었습니다.");
      }),
    );
    const user = await openStatus();
    await checkItems(user);
    await user.click(screen.getByRole("button", { name: "견적 수락 기록" }));
    expect(await screen.findByText(/최신 견적을 확인하고/)).toBeTruthy();
    expect(
      screen.getByRole<HTMLInputElement>("checkbox", {
        name: "서버의 서비스 범위를 확인했습니다.",
      }).checked,
    ).toBe(false);
    expect(
      screen.getByRole<HTMLInputElement>("checkbox", {
        name: "서버의 환불 조건을 확인했습니다.",
      }).checked,
    ).toBe(false);
  });

  it("수락 응답이 유실되면 상태를 읽고 같은 수락 요청을 다시 보내지 않는다", async () => {
    let writes = 0;
    let reads = 0;
    server.use(
      http.get(STATUS, () => {
        reads++;
        return HttpResponse.json(writes ? { ...READY, status: "ACCEPTED" } : READY);
      }),
      http.post(ACCEPT, () => {
        writes++;
        return HttpResponse.error();
      }),
    );
    const user = await openStatus();
    await checkItems(user);
    await user.click(screen.getByRole("button", { name: "견적 수락 기록" }));
    expect(await screen.findByText("견적 수락이 기록되었습니다.")).toBeTruthy();
    expect(writes).toBe(1);
    expect(reads).toBe(2);
  });
});
