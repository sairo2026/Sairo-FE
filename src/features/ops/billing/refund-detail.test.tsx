// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { errorResponse, mockErrors } from "@/mocks/error-responses";
import { resetMockOpsBilling } from "@/mocks/handlers/ops-billing";
import {
  markMockStepUp,
  resetMockOpsSession,
  setMockOperatorRoles,
} from "@/mocks/handlers/ops-session";
import { server, startMockServer } from "@/mocks/server";
import { renderOpsScreen } from "../home/testing/render-ops-screen";
import type { OpsRole } from "../model/roles";
import { RefundDetailScreen } from "./refund-detail";
import { WithdrawalOriginalRegistration } from "./withdrawal-original-registration";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/ops/billing/refunds/2",
  useSearchParams: () => new URLSearchParams(),
}));

it("승인된 사건 보관 일정의 기준 시각과 ID만 전송한다", async () => {
  const originals = "/api/ops/refund-requests/5/legal-withdrawal/originals";
  const schedule = {
    id: "d0a1b2c3-d4e5-46f7-89a0-b1c2d3e4f5a6",
    basis: "BUSINESS_CONTRACT",
    recordKind: "DECISION",
    anchorAt: "2026-11-01T09:00:00.123456+09:00",
    maximumDays: 90,
    basisOriginalId: "e0a1b2c3-d4e5-46f7-89a0-b1c2d3e4f5a6",
    policyVersion: "isolated-1",
    syntheticOnly: true,
  };
  const saved = vi.fn(async ({ request }: { request: Request }) => {
    expect(await request.json()).toEqual({
      source: "SERVICE_AMOUNT_SNAPSHOT",
      occurredAt: schedule.anchorAt,
      sourceExtract: "Synthetic service statement",
      retentionClass: "BUSINESS_DOCUMENTED",
      retentionScheduleId: schedule.id,
      minimizationConfirmed: true,
    });
    return HttpResponse.json({
      id: "f0a1b2c3-d4e5-46f7-89a0-b1c2d3e4f5a6",
      kind: "DECISION",
      source: "SERVICE_AMOUNT_SNAPSHOT",
      occurredAt: schedule.anchorAt,
      recordedAt: "2026-11-02T00:00:00Z",
      recordedBy: 1,
      digest: "a".repeat(64),
      retentionClass: "BUSINESS_DOCUMENTED",
      retentionDueAt: "2027-01-30T00:00:00Z",
    });
  });
  server.use(
    http.get(`${originals}/retention-schedules`, () => HttpResponse.json([schedule])),
    http.post(originals, saved),
  );
  const close = vi.fn();
  const user = userEvent.setup();
  renderOpsScreen(
    <WithdrawalOriginalRegistration
      refundId={5}
      appReceivedAt="2026-11-01T09:00:00+09:00"
      onClose={close}
    />,
    ["BILLING"],
    1,
  );
  await user.selectOptions(screen.getByLabelText("근거 출처"), "SERVICE_AMOUNT_SNAPSHOT");
  await user.selectOptions(screen.getByLabelText("근거 보관 분류"), "BUSINESS_DOCUMENTED");
  expect(screen.queryByLabelText(/보관 기한/)).toBeNull();
  expect(screen.queryByLabelText(/근거 발생 시각/)).toBeNull();
  await screen.findByRole("option", { name: /업무 계약.*최대 90일/ });
  await user.selectOptions(screen.getByLabelText("이 사건의 승인된 보관 일정"), schedule.id);
  await user.type(screen.getByLabelText("확인에 필요한 발췌"), "Synthetic service statement");
  await user.click(screen.getByRole("checkbox"));
  await user.click(screen.getByRole("button", { name: /^근거 등록$/ }));
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(saved).toHaveBeenCalledOnce();
});

const REVIEWING_SERVICE_FAILURE = {
  refundId: 5,
  officeId: 9,
  invoiceId: 5,
  reasonCode: "SERVICE_FAILURE",
  reasonEventType: "SERVICE_INCIDENT",
  reasonEventId: "inc-4",
  requestedAt: "2026-11-01T09:00:00+09:00",
  status: "REVIEWING",
  entitlementAmount: 11000,
  previousRefundAmount: 0,
  reservedAmount: 0,
  refundAmount: null,
  reviewedByOperatorId: null,
  reviewedByOperatorName: null,
  reviewedAt: null,
  rejectionReason: null,
  pgRefundId: null,
  resolvedAt: null,
};

let stopServer: () => void;
beforeAll(() => {
  stopServer = startMockServer();
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockOpsSession();
  resetMockOpsBilling();
});
afterAll(() => stopServer());

function renderDetail(refundId: number, roles: OpsRole[] = ["BILLING"]) {
  setMockOperatorRoles(roles);
  return renderOpsScreen(<RefundDetailScreen refundId={refundId} />, roles);
}

function isBlocked(element: HTMLElement) {
  return element.hasAttribute("disabled") || element.getAttribute("aria-disabled") === "true";
}

describe("법정 청약철회의 독립 검토", () => {
  const endpoint = "/api/ops/refund-requests/5";
  const determination = {
    channel: "WRITTEN",
    effectiveDate: "2026-11-01",
    receiptEvidenceId: "05d279df-340b-40fa-8cdb-e85c9ecfa2b0",
    decision: "DIVISIBLE_UNPROVIDED",
    decisionEvidenceId: "b77f7981-ced9-4e98-a50a-163212249da1",
    refundDueDate: "2026-11-04",
    calendarEvidenceId: "5c3b1ace-14e5-498c-9564-b633f8139473",
    providedAmount: 4000,
    unprovidedAmount: 7000,
  };
  const evidence = {
    id: 5,
    operatorId: 1,
    recordedAt: "2026-11-01T10:00:00+09:00",
    determination,
  };

  function serveLegalRefund(record: typeof evidence | null) {
    server.use(
      http.get(endpoint, () =>
        HttpResponse.json({
          ...REVIEWING_SERVICE_FAILURE,
          reasonCode: "LEGAL_WITHDRAWAL",
          reasonEventType: "USER_REQUEST",
          reasonEventId: null,
        }),
      ),
      http.get(`${endpoint}/legal-withdrawal`, () =>
        HttpResponse.json({
          refundId: 5,
          assigneeOperatorId: 1,
          appReceivedAt: "2026-11-01T09:00:00+09:00",
          evidence: record,
          pgRequestStartedAt: null,
          refundConfirmedAt: null,
          refundStatus: "REVIEWING",
        }),
      ),
    );
  }

  it.each([null, evidence])("근거가 없거나 내가 근거를 기록했으면 검토를 막는다", (record) => {
    serveLegalRefund(record);
    renderDetail(5);
    return screen.findByText("법정 청약철회").then(() => {
      expect(isBlocked(screen.getByRole("button", { name: /^승인$/ }))).toBe(true);
      expect(isBlocked(screen.getByRole("button", { name: /^거절$/ }))).toBe(true);
      expect(screen.getByRole("button", { name: "근거 선택 및 판정 기록" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "근거 검토 확인" })).toBeNull();
      expect(screen.queryByLabelText("접수 근거 번호")).toBeNull();
    });
  });

  it("다른 운영자가 확인한 미제공 부분을 표시하고 별도 운영자에게 승인만 제공한다", async () => {
    const review = vi.fn(() => HttpResponse.json({ refundId: 5, status: "APPROVED" }));
    const originals = [
      {
        id: determination.receiptEvidenceId,
        kind: "RECEIPT",
        source: "WRITTEN_EXTRACT",
        digest: "a".repeat(64),
      },
      {
        id: determination.decisionEvidenceId,
        kind: "DECISION",
        source: "SERVICE_AMOUNT_SNAPSHOT",
        digest: "b".repeat(64),
      },
      {
        id: determination.calendarEvidenceId,
        kind: "CALENDAR",
        source: "APPROVED_CALENDAR_VERSION",
        digest: "c".repeat(64),
      },
    ];
    const reviewed = vi.fn(async ({ request }: { request: Request }) => {
      expect(await request.json()).toEqual({
        determinationId: evidence.id,
        digests: originals.map((original) => original.digest),
      });
      return new HttpResponse(null, { status: 204 });
    });
    serveLegalRefund(evidence);
    server.use(
      http.post(`${endpoint}/review`, review),
      http.post(`${endpoint}/legal-withdrawal/originals/review`, reviewed),
      http.get(`${endpoint}/legal-withdrawal/originals/:id`, ({ params }) => {
        const original = originals.find(({ id }) => id === params.id);
        if (!original) return mockErrors.notFound();
        return HttpResponse.json({
          original: {
            ...original,
            occurredAt: "2026-11-01T00:00:00Z",
            recordedAt: "2026-11-01T01:00:00Z",
            recordedBy: 1,
            retentionClass: "TRANSACTION",
            retentionDueAt: "2031-11-01T00:00:00Z",
          },
          sourceExtract: "격리된 검토 근거 예시",
        });
      }),
    );
    const user = userEvent.setup();
    renderOpsScreen(<RefundDetailScreen refundId={5} />, ["BILLING"], 2);
    expect(await screen.findByText("미제공 부분 환급")).toBeTruthy();
    expect(screen.getByText("2026-11-04")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "근거 선택 및 판정 기록" })).toBeNull();
    expect(isBlocked(screen.getByRole("button", { name: /^승인$/ }))).toBe(true);
    for (const label of ["접수 근거 보기", "서비스·금액 판정 근거 보기", "영업일 산정 근거 보기"]) {
      await user.click(screen.getByRole("button", { name: label }));
      const original = await screen.findByRole("dialog", { name: "이 사건의 근거 원본" });
      expect(within(original).getByText("격리된 검토 근거 예시")).toBeTruthy();
      await user.click(within(original).getByRole("button", { name: "내용 확인" }));
      expect(screen.queryByText("격리된 검토 근거 예시")).toBeNull();
    }
    await user.click(screen.getByRole("button", { name: "근거 검토 확인" }));
    expect(await screen.findByText("현재 판정의 근거 검토가 기록되었습니다.")).toBeTruthy();
    expect(reviewed).toHaveBeenCalledOnce();
    expect(isBlocked(screen.getByRole("button", { name: /^승인$/ }))).toBe(false);
    expect(isBlocked(screen.getByRole("button", { name: /^거절$/ }))).toBe(true);
    await user.click(screen.getByRole("button", { name: /^승인$/ }));
    const confirmation = screen.getByRole("dialog", { name: "환불 검토 승인" });
    expect(within(confirmation).queryByLabelText("환불 사유 사건 ID")).toBeNull();
    expect(review).not.toHaveBeenCalled();
  });
});

describe("환불 상세 표시", () => {
  it("권리액과 기환불과 예약액과 사건 정보를 보인다", async () => {
    renderDetail(2);
    expect(await screen.findByText("사건별 환불 권리액")).toBeTruthy();
    expect(screen.getByText("기환불 누계")).toBeTruthy();
    expect(screen.getByText("처리 중 예약액")).toBeTruthy();
    expect(screen.getByText("사건 종류").parentElement?.textContent).toContain("청구서");
    expect(screen.queryByText("INVOICE")).toBeNull();
    expect(screen.getByText("att-77")).toBeTruthy();
    expect(screen.getByText("중복 결제")).toBeTruthy();
  });

  it("PG 환불 참조 번호는 마스킹된 값만 보인다", async () => {
    renderDetail(6);
    expect(await screen.findByText("ab12********")).toBeTruthy();
    expect(screen.getByText("환불 완료", { selector: "span" })).toBeTruthy();
  });

  it("청구서 번호로 청구서 상세에 연결된다", async () => {
    renderDetail(2);
    await screen.findByText("사건별 환불 권리액");
    const link = screen.getByRole("link", { name: "1" });
    expect(link.getAttribute("href")).toBe("/ops/billing/invoices/1");
  });

  it("환불 신청과 대사와 청구서 탭으로 이동할 수 있다", async () => {
    renderDetail(2);
    await screen.findByText("사건별 환불 권리액");
    const nav = screen.getByRole("navigation", { name: "결제 화면 이동" });
    expect(within(nav).getByRole("link", { name: "대사" })).toBeTruthy();
    expect(within(nav).getByRole("link", { name: "환불" }).getAttribute("aria-current")).toBe(
      "page",
    );
  });

  it("이미 완료된 환불에는 처리 버튼이 없다", async () => {
    renderDetail(6);
    await screen.findByText("사건별 환불 권리액");
    expect(screen.queryByRole("button", { name: "승인" })).toBeNull();
    expect(screen.queryByRole("button", { name: "환불 실행" })).toBeNull();
    expect(screen.getByText("더 처리할 수 있는 작업이 없습니다.")).toBeTruthy();
  });

  it("PG 확인 중인 환불은 취소 재요청 없이 결과 확인과 수동 완료만 할 수 있다", async () => {
    renderDetail(8);
    expect(await screen.findByText(/PG 취소 결과를 확인하는 중입니다/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "환불 실행" })).toBeNull();
    expect(screen.queryByRole("button", { name: "다시 열기" })).toBeNull();
    expect(screen.getByRole("button", { name: "결과 확인" })).toBeTruthy();
    expect(isBlocked(screen.getByRole("button", { name: "수동 완료" }))).toBe(false);
    expect(
      screen.getByText(
        /자동 확인이 안 되면 PG 관리자 화면의 취소 내역을 확인해 수동 완료로 닫아 주세요/,
      ),
    ).toBeTruthy();
    expect(screen.queryByText("더 처리할 수 있는 작업이 없습니다.")).toBeNull();
  });

  it("내가 승인한 정책 외 보상이 확인 중이면 결과 확인이 꺼지고 이유를 안내한다", async () => {
    server.use(
      http.get("/api/ops/refund-requests/3", () =>
        HttpResponse.json({
          ...REVIEWING_SERVICE_FAILURE,
          refundId: 3,
          reasonCode: "POLICY_COMPENSATION",
          reasonEventType: "POLICY_COMPENSATION",
          reasonEventId: "case-3",
          status: "VERIFYING",
          refundAmount: 5000,
          reviewedByOperatorId: 1,
          reviewedByOperatorName: "운영 김사이",
          reviewedAt: "2026-11-02T09:00:00+09:00",
          pgRefundId: "cd34********",
        }),
      ),
    );
    renderDetail(3);
    expect(await screen.findByText(/PG 취소 결과를 확인하는 중입니다/)).toBeTruthy();
    expect(isBlocked(screen.getByRole("button", { name: "결과 확인" }))).toBe(true);
    expect(isBlocked(screen.getByRole("button", { name: "수동 완료" }))).toBe(true);
    expect(
      screen.getByText(
        /정책 외 보상은 검토 승인한 운영자가 결과를 확인하거나 수동 완료할 수 없습니다/,
      ),
    ).toBeTruthy();
  });

  it("다른 운영자가 승인한 확인 중 환불에는 결과 확인을 막는 안내가 없다", async () => {
    renderDetail(8);
    expect(await screen.findByText(/PG 취소 결과를 확인하는 중입니다/)).toBeTruthy();
    expect(isBlocked(screen.getByRole("button", { name: "결과 확인" }))).toBe(false);
    expect(screen.queryByText(/결과를 확인할 수 없습니다/)).toBeNull();
  });

  it("확인 중인 환불의 결과 확인은 실행 요청으로 PG 결과를 받아 완료를 알린다", async () => {
    const user = userEvent.setup();
    markMockStepUp();
    let calls = 0;
    server.use(
      http.post("/api/ops/refund-requests/8/execute", () => {
        calls += 1;
        return HttpResponse.json({ refundId: 8, status: "COMPLETED", failureReason: null });
      }),
    );
    renderDetail(8);
    await user.click(await screen.findByRole("button", { name: "결과 확인" }));
    const dialog = screen.getByRole("dialog", { name: "환불 결과를 확인하시겠습니까?" });
    await user.click(within(dialog).getByRole("button", { name: "결과 확인" }));
    expect(await screen.findByText("환불을 완료했습니다.")).toBeTruthy();
    expect(calls).toBe(1);
  });

  it("모의 서버에서 결과 확인으로 확정되지 않으면 확인 중 안내를 보이고 상태를 그대로 둔다", async () => {
    const user = userEvent.setup();
    markMockStepUp();
    renderDetail(8);
    await user.click(await screen.findByRole("button", { name: "결과 확인" }));
    const dialog = screen.getByRole("dialog", { name: "환불 결과를 확인하시겠습니까?" });
    await user.click(within(dialog).getByRole("button", { name: "결과 확인" }));
    expect(await screen.findByText(/PG가 아직 취소 결과를 주지 않았습니다/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "수동 완료" })).toBeTruthy();
  });

  it("확인 중인 환불은 취소 내역 근거와 확인으로 수동 완료하고 요청 본문이 맞다", async () => {
    const user = userEvent.setup();
    markMockStepUp();
    let body: unknown = null;
    server.use(
      http.post("/api/ops/refund-requests/8/resolve-manually", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ refundId: 8, status: "COMPLETED" });
      }),
    );
    renderDetail(8);
    await user.click(await screen.findByRole("button", { name: "수동 완료" }));
    const dialog = screen.getByRole("dialog", { name: "확인 중인 환불 수동 완료" });
    expect(within(dialog).getByText(/자동 확인으로 결과를 확정하지 못한 환불/)).toBeTruthy();
    const submit = within(dialog).getByRole("button", { name: "수동 완료" });
    await user.type(within(dialog).getByLabelText(/PG 취소 근거/), "TOSS-CANCEL-8");
    await user.type(within(dialog).getByLabelText(/직접 처리한 사유/), "취소 내역 확인");
    expect(isBlocked(submit)).toBe(true);
    await user.click(
      within(dialog).getByRole("checkbox", {
        name: /PG 관리자 화면에서 이 환불의 취소 내역을 확인했습니다/,
      }),
    );
    await user.click(submit);
    expect(await screen.findByText("수동 처리로 환불을 완료했습니다.")).toBeTruthy();
    expect(body).toEqual({
      reference: "TOSS-CANCEL-8",
      reason: "취소 내역 확인",
      pgCancelConfirmed: true,
    });
  });

  it("모의 서버에서 확인 중인 환불을 수동 완료하면 환불 완료가 되고 버튼이 사라진다", async () => {
    const user = userEvent.setup();
    markMockStepUp();
    renderDetail(8);
    await user.click(await screen.findByRole("button", { name: "수동 완료" }));
    const dialog = screen.getByRole("dialog", { name: "확인 중인 환불 수동 완료" });
    await user.type(within(dialog).getByLabelText(/PG 취소 근거/), "TOSS-CANCEL-8");
    await user.type(within(dialog).getByLabelText(/직접 처리한 사유/), "취소 내역 확인");
    await user.click(within(dialog).getByRole("checkbox"));
    await user.click(within(dialog).getByRole("button", { name: "수동 완료" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "수동 완료" })).toBeNull());
    expect(screen.queryByRole("button", { name: "결과 확인" })).toBeNull();
    expect(screen.getByText("환불 완료", { selector: "span" })).toBeTruthy();
  });

  it("거절된 환불은 거절 사유를 보인다", async () => {
    renderDetail(9);
    expect(await screen.findByText("환불 대상 기간이 아닙니다.")).toBeTruthy();
  });

  it("없는 환불은 찾을 수 없음 화면을 보인다", async () => {
    renderDetail(999);
    expect(await screen.findByText("페이지를 찾을 수 없습니다")).toBeTruthy();
  });

  it("결제담당이 아니면 접근 불가 안내를 보인다", () => {
    renderDetail(2, ["SUPPORT"]);
    expect(screen.getByText("이 화면을 볼 수 있는 운영 역할이 아닙니다")).toBeTruthy();
  });

  it("429는 요청 한도 안내를 보인다", async () => {
    server.use(http.get("/api/ops/refund-requests/2", () => mockErrors.rateLimited(5)));
    renderDetail(2);
    expect(await screen.findByText("요청이 너무 많습니다")).toBeTruthy();
  });
});

describe("환불 검토", () => {
  it("검토 중인 환불을 승인하면 실행 단계로 넘어간다", async () => {
    const user = userEvent.setup();
    renderDetail(2);
    await screen.findByText("사건별 환불 권리액");
    await user.click(screen.getByRole("button", { name: "승인" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "승인" }));
    expect(await screen.findByText("환불 검토를 승인했습니다.")).toBeTruthy();
    expect(await screen.findByRole("button", { name: "환불 실행" })).toBeTruthy();
  });

  it("사건 ID 없이 접수된 환불은 사건 ID를 채워야 승인할 수 있다", async () => {
    const user = userEvent.setup();
    renderDetail(1);
    await screen.findByText("사건별 환불 권리액");
    expect(screen.getByText(/사건 ID가 비어 있습니다/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "승인" }));
    const dialog = screen.getByRole("dialog");
    const confirm = within(dialog).getByRole("button", { name: "승인" });
    expect(isBlocked(confirm)).toBe(true);
    await user.type(within(dialog).getByLabelText(/환불 사유 사건 ID/), "sub-cancel-3");
    expect(isBlocked(confirm)).toBe(false);
    await user.click(confirm);
    expect(await screen.findByText("환불 검토를 승인했습니다.")).toBeTruthy();
    await waitFor(() => expect(screen.getByText("sub-cancel-3")).toBeTruthy());
  });

  it("사건 ID가 있는 환불은 사건 ID 입력 없이 승인한다", async () => {
    const user = userEvent.setup();
    renderDetail(2);
    await screen.findByText("사건별 환불 권리액");
    await user.click(screen.getByRole("button", { name: "승인" }));
    expect(within(screen.getByRole("dialog")).queryByLabelText(/환불 사유 사건 ID/)).toBeNull();
  });

  it("보상 사유의 환불은 환불 금액을 정해 승인할 수 있고 다른 사유에는 입력이 없다", async () => {
    const user = userEvent.setup();
    let sent: Record<string, unknown> = {};
    server.use(
      http.post("/api/ops/refund-requests/5/review", async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({
          refundId: 5,
          status: "APPROVED",
          reviewedAt: new Date().toISOString(),
          rejectionReason: null,
          refundAmount: 5000,
          entitlementAmount: 11000,
          previousRefundAmount: 0,
          reservedAmount: 5000,
        });
      }),
    );
    renderDetail(2);
    await screen.findByText("사건별 환불 권리액");
    await user.click(screen.getByRole("button", { name: "승인" }));
    expect(within(screen.getByRole("dialog")).queryByLabelText("환불 금액(선택)")).toBeNull();
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "취소" }));
    cleanup();
    server.use(
      http.get("/api/ops/refund-requests/5", () =>
        HttpResponse.json({ ...REVIEWING_SERVICE_FAILURE }),
      ),
    );
    renderDetail(5);
    await screen.findByText("사건별 환불 권리액");
    await user.click(screen.getByRole("button", { name: "승인" }));
    await user.type(screen.getByLabelText("환불 금액(선택)"), "5000");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "승인" }));
    await screen.findByText("환불 검토를 승인했습니다.");
    expect(sent).toMatchObject({ decision: "APPROVE", amount: 5000 });
  });

  it("검토 메모를 함께 보낸다", async () => {
    const user = userEvent.setup();
    let sent: unknown = null;
    server.use(
      http.post("/api/ops/refund-requests/2/review", async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json({
          refundId: 2,
          status: "APPROVED",
          reviewedAt: new Date().toISOString(),
          rejectionReason: null,
          refundAmount: 33000,
          entitlementAmount: 33000,
          previousRefundAmount: 0,
          reservedAmount: 33000,
        });
      }),
    );
    renderDetail(2);
    await screen.findByText("사건별 환불 권리액");
    await user.click(screen.getByRole("button", { name: "승인" }));
    await user.type(screen.getByLabelText("검토 메모(선택)"), "이중청구 확인됨");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "승인" }));
    await screen.findByText("환불 검토를 승인했습니다.");
    expect(sent).toMatchObject({ decision: "APPROVE", note: "이중청구 확인됨" });
  });

  it("거절은 사유가 있어야 하고 거절하면 거절됨으로 바뀐다", async () => {
    const user = userEvent.setup();
    renderDetail(2);
    await screen.findByText("사건별 환불 권리액");
    await user.click(screen.getByRole("button", { name: "거절" }));
    const dialog = screen.getByRole("dialog");
    const confirm = within(dialog).getByRole("button", { name: "거절" });
    expect(isBlocked(confirm)).toBe(true);
    await user.type(within(dialog).getByLabelText("거절 사유"), "환불 대상이 아닙니다.");
    await user.click(confirm);
    expect(await screen.findByText("환불 검토를 거절했습니다.")).toBeTruthy();
    await waitFor(() =>
      expect(screen.getByText("더 처리할 수 있는 작업이 없습니다.")).toBeTruthy(),
    );
  });

  it("이미 검토가 끝난 환불의 검토는 409로 안내한다", async () => {
    const user = userEvent.setup();
    server.use(
      http.post("/api/ops/refund-requests/2/review", () =>
        errorResponse(409, "INVALID_TRANSITION", "허용되지 않는 전이입니다."),
      ),
    );
    renderDetail(2);
    await screen.findByText("사건별 환불 권리액");
    await user.click(screen.getByRole("button", { name: "승인" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "승인" }));
    expect(await screen.findByText(/이미 처리되었거나/)).toBeTruthy();
  });

  it("검토 요청의 400 오류는 서버 메시지를 보인다", async () => {
    const user = userEvent.setup();
    server.use(
      http.post("/api/ops/refund-requests/2/review", () =>
        mockErrors.validation([
          { field: "reasonEventId", code: "INVALID_VALUE", message: "사건 ID를 확인해 주세요." },
        ]),
      ),
    );
    renderDetail(2);
    await screen.findByText("사건별 환불 권리액");
    await user.click(screen.getByRole("button", { name: "승인" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "승인" }));
    expect(
      await screen.findByText("올바르지 않은 값입니다. 입력한 내용을 확인해 주세요."),
    ).toBeTruthy();
  });

  it("검토 요청이 403이면 권한 안내를 보인다", async () => {
    const user = userEvent.setup();
    server.use(http.post("/api/ops/refund-requests/2/review", () => mockErrors.forbidden()));
    renderDetail(2);
    await screen.findByText("사건별 환불 권리액");
    await user.click(screen.getByRole("button", { name: "승인" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "승인" }));
    expect(await screen.findByText("이 처리를 할 수 있는 운영 역할이 아닙니다.")).toBeTruthy();
  });

  it("정책 외 보상은 승인한 운영자가 실행할 수 없다는 안내를 검토 단계에서 보인다", async () => {
    server.use(
      http.get("/api/ops/refund-requests/2", () =>
        HttpResponse.json({
          refundId: 2,
          officeId: 42,
          invoiceId: 1,
          reasonCode: "POLICY_COMPENSATION",
          reasonEventType: "POLICY_COMPENSATION",
          reasonEventId: "case-1",
          requestedAt: "2026-11-01T09:00:00+09:00",
          status: "REVIEWING",
          entitlementAmount: 10000,
          previousRefundAmount: 0,
          reservedAmount: 0,
          refundAmount: 10000,
          reviewedByOperatorId: null,
          reviewedByOperatorName: null,
          reviewedAt: null,
          rejectionReason: null,
          pgRefundId: null,
          resolvedAt: null,
        }),
      ),
    );
    renderDetail(2);
    expect(await screen.findByText(/승인한 운영자는 이 건을 실행할 수 없습니다/)).toBeTruthy();
  });
});

describe("환불 실행", () => {
  it("실행 전 5분 재인증 안내와 되돌릴 수 없다는 안내를 보인다", async () => {
    renderDetail(4);
    expect(await screen.findByText(/5분 이내 재인증이 필요합니다/)).toBeTruthy();
    expect(screen.getByText(/되돌릴 수 없고/)).toBeTruthy();
  });

  it("다른 운영자가 승인한 정책 외 보상은 실행해 완료한다", async () => {
    const user = userEvent.setup();
    markMockStepUp();
    renderDetail(4);
    await screen.findByText("사건별 환불 권리액");
    await user.click(screen.getByRole("button", { name: "환불 실행" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "환불 실행" }));
    expect(await screen.findByText("환불을 완료했습니다.")).toBeTruthy();
    await waitFor(() => expect(screen.getByText("ef56********")).toBeTruthy());
  });

  it("내가 승인한 정책 외 보상은 실행 버튼이 꺼지고 안내한다", async () => {
    renderDetail(3);
    await screen.findByText("사건별 환불 권리액");
    expect(isBlocked(screen.getByRole("button", { name: "환불 실행" }))).toBe(true);
    expect(screen.getByText(/직접 실행할 수 없습니다/)).toBeTruthy();
  });

  it("대표 결제담당은 본인이 승인한 정책 외 보상도 대표 단독으로 실행한다", async () => {
    const user = userEvent.setup();
    markMockStepUp();
    renderDetail(3, ["BILLING", "REPRESENTATIVE"]);
    await screen.findByText("사건별 환불 권리액");
    expect(screen.queryByText(/직접 실행할 수 없습니다/)).toBeNull();
    expect(screen.getAllByText(/대표 단독/).length).toBeGreaterThan(0);
    const execute = screen.getByRole("button", { name: "환불 실행" });
    expect(isBlocked(execute)).toBe(false);
    await user.click(execute);
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "환불 실행" }));
    expect(await screen.findByText("환불을 완료했습니다.")).toBeTruthy();
  });

  it("대표로 보였지만 서버가 본인 승인 건 실행을 거절하면 대표 권한 확인을 안내한다", async () => {
    const user = userEvent.setup();
    markMockStepUp();
    server.use(
      http.post("/api/ops/refund-requests/3/execute", () =>
        errorResponse(403, "SELF_APPROVAL_FORBIDDEN", "본인 승인 건입니다."),
      ),
    );
    renderDetail(3, ["BILLING", "REPRESENTATIVE"]);
    await screen.findByText("사건별 환불 권리액");
    await user.click(screen.getByRole("button", { name: "환불 실행" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "환불 실행" }));
    expect(await screen.findByText(/서버가 대표 단독 확정을 받지 않았습니다/)).toBeTruthy();
  });

  it("내가 승인했어도 정책 외 보상이 아니면 실행할 수 있다", async () => {
    renderDetail(5);
    await screen.findByText("사건별 환불 권리액");
    expect(isBlocked(screen.getByRole("button", { name: "환불 실행" }))).toBe(false);
    expect(screen.queryByText(/직접 실행할 수 없습니다/)).toBeNull();
  });

  it("서버가 자기 실행을 막으면 안내한다", async () => {
    const user = userEvent.setup();
    markMockStepUp();
    server.use(
      http.post("/api/ops/refund-requests/4/execute", () =>
        errorResponse(403, "SELF_APPROVAL_FORBIDDEN", "본인 승인 건입니다."),
      ),
    );
    renderDetail(4);
    await screen.findByText("사건별 환불 권리액");
    await user.click(screen.getByRole("button", { name: "환불 실행" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "환불 실행" }));
    expect(await screen.findByText(/직접 실행할 수 없습니다/)).toBeTruthy();
  });

  it("재인증 없이 실행하면 재인증 필요 안내를 보인다", async () => {
    const user = userEvent.setup();
    renderDetail(4);
    await screen.findByText("사건별 환불 권리액");
    await user.click(screen.getByRole("button", { name: "환불 실행" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "환불 실행" }));
    expect(
      await screen.findByText(
        "중요한 작업이라 본인 확인이 필요합니다. 확인을 마친 뒤 이어서 진행해 주세요.",
      ),
    ).toBeTruthy();
  });

  it("PG 결과가 불확실하면 확인 중으로 안내한다", async () => {
    const user = userEvent.setup();
    markMockStepUp();
    server.use(
      http.post("/api/ops/refund-requests/4/execute", () =>
        HttpResponse.json({ refundId: 4, status: "VERIFYING", failureReason: null }),
      ),
    );
    renderDetail(4);
    await screen.findByText("사건별 환불 권리액");
    await user.click(screen.getByRole("button", { name: "환불 실행" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "환불 실행" }));
    expect(await screen.findByText(/PG가 아직 취소 결과를 주지 않았습니다/)).toBeTruthy();
  });

  it("환불이 실패하면 실패 사유를 보인다", async () => {
    const user = userEvent.setup();
    markMockStepUp();
    server.use(
      http.post("/api/ops/refund-requests/4/execute", () =>
        HttpResponse.json({ refundId: 4, status: "FAILED", failureReason: "취소 가능 기간 초과" }),
      ),
    );
    renderDetail(4);
    await screen.findByText("사건별 환불 권리액");
    await user.click(screen.getByRole("button", { name: "환불 실행" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "환불 실행" }));
    expect(await screen.findByText(/환불이 실패했습니다. 사유: 취소 가능 기간 초과/)).toBeTruthy();
  });

  it("실행 요청의 409는 새로 고침 안내를 보인다", async () => {
    const user = userEvent.setup();
    markMockStepUp();
    server.use(
      http.post("/api/ops/refund-requests/4/execute", () =>
        errorResponse(409, "INVALID_TRANSITION", "허용되지 않는 전이입니다."),
      ),
    );
    renderDetail(4);
    await screen.findByText("사건별 환불 권리액");
    await user.click(screen.getByRole("button", { name: "환불 실행" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "환불 실행" }));
    expect(await screen.findByText(/이미 처리되었거나/)).toBeTruthy();
  });

  it("같은 청구서에 확인 중인 환불이 있으면 새 실행의 409를 안내한다", async () => {
    const user = userEvent.setup();
    markMockStepUp();
    renderDetail(2);
    await screen.findByText("사건별 환불 권리액");
    await user.click(screen.getByRole("button", { name: "승인" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "승인" }));
    await user.click(await screen.findByRole("button", { name: "환불 실행" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "환불 실행" }));
    expect(
      await screen.findByText(/같은 청구서에 처리 중이거나 PG 취소 결과를 확인 중인 환불이 있어/),
    ).toBeTruthy();
    expect(screen.queryByText("환불을 완료했습니다.")).toBeNull();
  });

  it("실행 요청의 429는 요청 한도 안내를 보인다", async () => {
    const user = userEvent.setup();
    markMockStepUp();
    server.use(http.post("/api/ops/refund-requests/4/execute", () => mockErrors.rateLimited(30)));
    renderDetail(4);
    await screen.findByText("사건별 환불 권리액");
    await user.click(screen.getByRole("button", { name: "환불 실행" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "환불 실행" }));
    expect(await screen.findByText(/요청이 너무 많습니다/)).toBeTruthy();
  });

  it("실행 대화상자를 취소하면 요청하지 않는다", async () => {
    const user = userEvent.setup();
    markMockStepUp();
    let called = false;
    server.use(
      http.post("/api/ops/refund-requests/4/execute", () => {
        called = true;
        return mockErrors.server();
      }),
    );
    renderDetail(4);
    await screen.findByText("사건별 환불 권리액");
    await user.click(screen.getByRole("button", { name: "환불 실행" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "취소" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(called).toBe(false);
  });
});
