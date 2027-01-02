// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { errorResponse } from "@/mocks/error-responses";
import { resetMockPaidPromotions } from "@/mocks/handlers/ops-paid-promotions";
import {
  markMockStepUp,
  resetMockOpsSession,
  setMockOperatorRoles,
} from "@/mocks/handlers/ops-session";
import { server, startMockServer } from "@/mocks/server";
import { setStepUpHandler } from "@/shared/api/auth-events";
import { renderOpsScreen } from "../home/testing/render-ops-screen";
import { REPRESENTATIVE_REFUSED_COPY } from "../model/representative";
import type { OpsRole } from "../model/roles";
import {
  draftFromPolicy,
  emptyPaidPolicyDraft,
  seoulInstant,
  seoulParts,
  toPaidPolicyRequest,
  validWithdrawal,
} from "./launch-paid-promotion-api";
import type { PaidPolicyDraft } from "./launch-paid-promotion-api";
import { LaunchPaidPromotionScreen } from "./launch-paid-promotion-screen";

const ROOT = "/api/ops/launch-paid-promotion-policies";
const REPRESENTATIVE: OpsRole[] = ["OPS", "BILLING", "REPRESENTATIVE"];

let stop: () => void;
beforeAll(() => {
  stop = startMockServer();
  // 모의 정책은 2026-12-07 00:00(서울)부터 2027-01-01 00:00 전까지 신청을 받는다. 날짜만 고정해 신청 기간 안에서 시험한다.
  vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
  vi.setSystemTime(new Date("2026-12-08T00:00:00Z"));
});
afterEach(() => {
  cleanup();
  setStepUpHandler(null);
  server.resetHandlers();
  server.events.removeAllListeners();
  resetMockOpsSession();
  resetMockPaidPromotions();
});
afterAll(() => {
  vi.useRealTimers();
  stop();
});

function renderAs(roles: OpsRole[], operatorId = 1) {
  setMockOperatorRoles(roles);
  return renderOpsScreen(<LaunchPaidPromotionScreen />, roles, operatorId);
}

// 표 뼈대는 불러오는 중에도 보이므로 서버 기록(본인 제안 3번)이 실제로 보일 때까지 기다린다.
async function loaded() {
  const table = await screen.findByRole("table", { name: "정책 개정 기록" });
  await waitFor(() =>
    expect(
      within(table)
        .getAllByRole("cell")
        .some((cell) => cell.textContent === "3"),
    ).toBe(true),
  );
  return table;
}

function rowOf(id: number): HTMLElement {
  const table = screen.getByRole("table", { name: "정책 개정 기록" });
  const cell = within(table)
    .getAllByRole("cell")
    .find((item) => item.textContent === String(id));
  const row = cell?.closest("tr");
  if (!row) throw new Error(`${id}번 행을 찾을 수 없습니다.`);
  return row;
}

const VALID: PaidPolicyDraft = {
  ...emptyPaidPolicyDraft("LAUNCH_PAID_DEC_2026"),
  action: "SCHEDULE",
  effectiveDate: "2027-01-01",
  effectiveTime: "00:00",
  startsDate: "2027-01-01",
  startsTime: "00:00",
  endsDate: "2027-02-01",
  endsTime: "00:00",
  discountPercent: "50",
  freeMonths: "3",
  plans: ["BUSINESS", "PERSONAL"],
  capacity: "",
  deadlineDate: "",
  evidenceReference: " ops-2027-01 ",
  publicTitle: "  ",
  publicDescription: "",
  internalDescription: "내부 메모",
};

describe("정책 요청 검증 (서버 PolicyRequest 범위)", () => {
  it.each(["1", "3"])("무료 %s개월과 신청 마감의 서울 시각을 변경 없이 보낸다", (freeMonths) => {
    expect(toPaidPolicyRequest({ ...VALID, freeMonths })).toMatchObject({
      ok: true,
      request: {
        freeMonthsAfterFirstPayment: Number(freeMonths),
        applicationEndsAt: "2027-01-31T15:00:00Z",
      },
    });
  });
  it.each(["0", "2", "12"])(
    "지원하지 않는 무료 %s개월은 신규 제안을 막고 중지·종료는 허용한다",
    (freeMonths) => {
      for (const action of ["SCHEDULE", "REVISE", "RESUME", "EXTEND"] as const) {
        expect(toPaidPolicyRequest({ ...VALID, action, freeMonths })).toMatchObject({
          ok: false,
          message: expect.stringContaining("1개월 또는 3개월"),
        });
      }
      for (const action of ["PAUSE", "END"] as const) {
        expect(toPaidPolicyRequest({ ...VALID, action, freeMonths })).toMatchObject({ ok: true });
      }
    },
  );
  it("16개 필드를 서버 형식으로 만들고 요금제 순서와 공백을 서버 규칙대로 정리한다", () => {
    expect(toPaidPolicyRequest(VALID)).toEqual({
      ok: true,
      request: {
        programCode: "LAUNCH_PAID_DEC_2026",
        action: "SCHEDULE",
        effectiveAt: "2026-12-31T15:00:00Z",
        applicationStartsAt: "2026-12-31T15:00:00Z",
        applicationEndsAt: "2027-01-31T15:00:00Z",
        firstPaymentDiscountPercent: 50,
        freeMonthsAfterFirstPayment: 3,
        eligiblePlanCodes: ["PERSONAL", "BUSINESS"],
        capacity: null,
        firstPaymentDeadlineAt: null,
        excludeSpecialTargets: true,
        publicVisible: false,
        publicTitle: null,
        publicDescription: null,
        internalDescription: "내부 메모",
        evidenceReference: "ops-2027-01",
      },
    });
  });

  it.each<[string, Partial<PaidPolicyDraft>, RegExp]>([
    ["프로그램 코드 형식", { programCode: "launch" }, /프로그램 코드/],
    ["신청 마감이 시작보다 앞섬", { endsDate: "2026-12-31" }, /신청 마감은 신청 시작보다 뒤/],
    ["할인율 0", { discountPercent: "0" }, /1~90/],
    ["할인율 91", { discountPercent: "91" }, /1~90/],
    ["무료 13개월", { freeMonths: "13" }, /0~12/],
    ["무료 소수", { freeMonths: "1.5" }, /0~12/],
    ["요금제 없음", { plans: [] }, /대상 요금제/],
    ["정원 0", { capacity: "0" }, /1~100000/],
    ["정원 초과", { capacity: "100001" }, /1~100000/],
    ["첫 결제 기한이 마감 전", { deadlineDate: "2027-01-15" }, /첫 결제 기한은 신청 마감/],
    ["근거 코드 형식", { evidenceReference: "-bad" }, /내부 근거 코드/],
    ["공개 제목 81자", { publicTitle: "가".repeat(81) }, /고객 공개 제목은 80자/],
    ["공개 설명 501자", { publicDescription: "가".repeat(501) }, /고객 공개 설명은 500자/],
    ["내부 설명 1001자", { internalDescription: "가".repeat(1001) }, /내부 설명은 1000자/],
    ["제어 문자", { internalDescription: "탭\t문자" }, /제어 문자/],
  ])("%s이면 요청 전에 막는다", (_, patch, message) => {
    const result = toPaidPolicyRequest({ ...VALID, ...patch });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toMatch(message);
  });

  it("첫 결제 기한은 신청 마감과 같아도 된다", () => {
    const result = toPaidPolicyRequest({
      ...VALID,
      deadlineDate: "2027-02-01",
      deadlineTime: "00:00",
    });
    expect(result.ok && result.request.firstPaymentDeadlineAt).toBe("2027-01-31T15:00:00Z");
  });

  it("서버 시각을 서울 날짜·시각으로 나눈다", () => {
    expect(seoulParts("2026-12-31T15:00:00Z")).toEqual({ date: "2027-01-01", time: "00:00" });
  });

  it("서울 날짜·시각을 서버 응답과 같은 UTC 'Z' 시각으로 바꾸고 없는 날짜는 거절한다", () => {
    expect(seoulInstant("2027-01-01", "09:30")).toBe("2027-01-01T00:30:00Z");
    expect(seoulInstant("2027-02-30", "00:00")).toBeNull();
    expect(seoulInstant("2027-01-01", "24:00")).toBeNull();
  });

  it("적용 중인 조건을 옮긴 뒤 시각 칸을 그대로 두면 초·밀리초까지 원문 그대로 보낸다", () => {
    const view = {
      id: 9,
      programCode: "LAUNCH_PAID_DEC_2026",
      action: "SCHEDULE" as const,
      status: "APPROVED" as const,
      effectiveAt: "2026-12-06T15:00:00Z",
      applicationStartsAt: "2026-12-06T15:00:30.123456Z",
      applicationEndsAt: "2026-12-31T14:59:59.999Z",
      firstPaymentDiscountPercent: 50,
      freeMonthsAfterFirstPayment: 3,
      eligiblePlanCodes: ["PERSONAL", "PRO", "BUSINESS"] as PaidPolicyDraft["plans"],
      capacity: 500,
      firstPaymentDeadlineAt: "2027-01-07T14:59:59Z",
      excludeSpecialTargets: true,
      publicVisible: true,
      publicTitle: "출시 기념",
      publicDescription: null,
      internalDescription: null,
      evidenceReference: "seed-1",
      proposedAt: "2026-12-01T00:00:00Z",
      approvedAt: "2026-12-01T00:00:00Z",
      proposedByOperatorId: null,
      approvedByOperatorId: null,
    };
    const draft = {
      ...draftFromPolicy(view, "PAUSE"),
      effectiveDate: "2026-12-20",
      effectiveTime: "00:00",
      evidenceReference: "ops-pause-1",
    };
    const kept = toPaidPolicyRequest(draft);
    expect(kept.ok && kept.request.applicationStartsAt).toBe("2026-12-06T15:00:30.123456Z");
    expect(kept.ok && kept.request.applicationEndsAt).toBe("2026-12-31T14:59:59.999Z");
    expect(kept.ok && kept.request.firstPaymentDeadlineAt).toBe("2027-01-07T14:59:59Z");
    expect(kept.ok && kept.request.effectiveAt).toBe("2026-12-19T15:00:00Z");

    // 칸을 고치면 고친 값(분 단위)을 보낸다.
    const edited = toPaidPolicyRequest({ ...draft, endsDate: "2027-01-05", endsTime: "00:00" });
    expect(edited.ok && edited.request.applicationEndsAt).toBe("2027-01-04T15:00:00Z");
    expect(edited.ok && edited.request.applicationStartsAt).toBe("2026-12-06T15:00:30.123456Z");
  });

  it("계약 철회는 UUID와 500자 이내 사유가 있어야 한다", () => {
    expect(validWithdrawal("abc", "사유").ok).toBe(false);
    expect(validWithdrawal("11111111-1111-4111-8111-111111111111", " ").ok).toBe(false);
    expect(validWithdrawal("11111111-1111-4111-8111-111111111111", "가".repeat(501)).ok).toBe(
      false,
    );
    expect(validWithdrawal(" 11111111-1111-4111-8111-11111111111A ", " 요청 ")).toEqual({
      ok: true,
      contractId: "11111111-1111-4111-8111-11111111111a",
      note: "요청",
    });
  });
});

describe("출시 유료 프로모션 정책 화면", () => {
  it("읽기 역할이 없으면 접근 불가 안내를 보인다", () => {
    renderAs(["SUPPORT"]);
    expect(screen.getByRole("alert").textContent).toContain("운영담당, 결제담당");
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("지금 상태와 기준 개정, 발급 현황을 서버 값으로 보인다", async () => {
    renderAs(["BILLING"]);
    await loaded();
    expect(await screen.findByText("신청 받는 중")).toBeTruthy();
    const issuance = await screen.findByRole("region", { name: "발급 현황" });
    expect(within(issuance).getByText("12건")).toBeTruthy();
    expect(within(issuance).getByText("개인 5 / 3, 프로 4 / 3, 비즈니스 3 / 1")).toBeTruthy();
  });

  it("일반 결제담당은 다른 운영자의 제안만 승인하고 본인 제안은 다른 운영자의 승인을 기다린다", async () => {
    renderAs(["OPS", "BILLING"]);
    await loaded();
    expect(within(rowOf(2)).getByRole("button", { name: "2번 제안 승인" })).toBeTruthy();
    const own = within(rowOf(3));
    expect(own.getByText("독립 승인 대기")).toBeTruthy();
    expect(own.getByText("다른 운영자의 승인이 필요합니다.")).toBeTruthy();
    expect(own.queryByRole("button")).toBeNull();
    expect(screen.queryByText(/대표 단독 확정은/)).toBeNull();
  });

  it("운영담당만 있으면 제안은 할 수 있지만 승인과 계약 철회는 보이지 않는다", async () => {
    renderAs(["OPS"]);
    await loaded();
    expect(screen.getByRole("button", { name: "정책 변경 제안" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /제안 승인|대표 단독 확정/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "계약 철회" })).toBeNull();
    expect(within(rowOf(3)).getByText("결제담당의 승인이 필요합니다.")).toBeTruthy();
  });

  it("결제담당만 있으면 제안 양식이 없다", async () => {
    renderAs(["BILLING"]);
    await loaded();
    expect(screen.queryByRole("button", { name: "정책 변경 제안" })).toBeNull();
    expect(screen.getByRole("button", { name: "계약 철회" })).toBeTruthy();
  });

  it("대표는 본인 제안을 재인증 뒤 대표 단독 확정하고 응답의 제안자·승인자로 표시한다", async () => {
    const user = userEvent.setup();
    const sent: unknown[] = [];
    const stepUp = vi.fn(async () => {
      markMockStepUp();
      return true;
    });
    setStepUpHandler(stepUp);
    server.events.on("request:start", ({ request }) => {
      if (request.method === "POST" && request.url.endsWith(`${ROOT}/3/approve`)) {
        void request
          .clone()
          .json()
          .then((body) => sent.push(body));
      }
    });
    renderAs(REPRESENTATIVE);
    await loaded();
    const own = within(rowOf(3));
    expect(own.getByText("확정 대기")).toBeTruthy();
    expect(own.queryByText("독립 승인 대기")).toBeNull();
    expect(screen.getByRole("note").textContent).toContain("대표 단독 확정은");

    await user.click(own.getByRole("button", { name: "3번 제안 대표 단독 확정" }));
    const dialog = screen.getByRole("dialog", { name: "대표 단독 확정 확인" });
    expect(within(dialog).getByText(/본인이 제안한 내용을/)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "대표 단독 확정" }));

    expect(await screen.findByText(/3번 제안을 대표 단독 확정했습니다/)).toBeTruthy();
    expect(stepUp).toHaveBeenCalledOnce();
    await waitFor(() =>
      expect(within(rowOf(3)).getByText("승인 완료 · 대표 단독 확정")).toBeTruthy(),
    );
    expect(within(rowOf(3)).getByText("운영자 1 / 운영자 1")).toBeTruthy();
    expect(sent[0]).toMatchObject({
      programCode: "LAUNCH_PAID_DEC_2026",
      action: "REVISE",
      capacity: 300,
      eligiblePlanCodes: ["PERSONAL", "PRO", "BUSINESS"],
      evidenceReference: "ops-revise-2026-12",
    });
    server.events.removeAllListeners();
  });

  it("대표 역할만 있고 결제담당이 없으면 대표 단독 확정 버튼을 보이지 않는다", async () => {
    renderAs(["OPS", "REPRESENTATIVE"]);
    await loaded();
    expect(screen.queryByRole("button", { name: /대표 단독 확정/ })).toBeNull();
    expect(screen.getByRole("note").textContent).toContain("결제담당 역할도 함께 필요");
  });

  it("대표로 보였지만 서버가 본인 승인을 거절하면 거절을 그대로 알리고 승인으로 표시하지 않는다", async () => {
    const user = userEvent.setup();
    markMockStepUp();
    server.use(
      http.post(`${ROOT}/3/approve`, () =>
        errorResponse(403, "SELF_APPROVAL_FORBIDDEN", "본인 제안입니다."),
      ),
    );
    renderAs(REPRESENTATIVE);
    await loaded();
    await user.click(within(rowOf(3)).getByRole("button", { name: "3번 제안 대표 단독 확정" }));
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "대표 단독 확정" }),
    );
    expect(await screen.findByText(REPRESENTATIVE_REFUSED_COPY)).toBeTruthy();
    expect(within(rowOf(3)).queryByText(/승인 완료/)).toBeNull();
  });

  it("일반 운영자가 서버에서 본인 승인 거절을 받으면 일반 거절 문구를 보인다", async () => {
    const user = userEvent.setup();
    markMockStepUp();
    server.use(
      http.post(`${ROOT}/2/approve`, () =>
        errorResponse(403, "SELF_APPROVAL_FORBIDDEN", "본인 제안입니다."),
      ),
    );
    renderAs(["BILLING"]);
    await loaded();
    await user.click(screen.getByRole("button", { name: "2번 제안 승인" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "정책 승인" }));
    expect(
      await screen.findByText(/본인이 요청하거나 수혜하는 건은 직접 승인할 수 없습니다/),
    ).toBeTruthy();
  });

  it("재인증을 취소하면 승인하지 않고 본인 확인이 필요하다고 알린다", async () => {
    const user = userEvent.setup();
    setStepUpHandler(async () => false);
    renderAs(["BILLING"]);
    await loaded();
    await user.click(screen.getByRole("button", { name: "2번 제안 승인" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "정책 승인" }));
    expect(await screen.findByText(/본인 확인이 필요합니다/)).toBeTruthy();
    expect(within(rowOf(2)).getByText("독립 승인 대기")).toBeTruthy();
  });

  it("다른 운영자의 제안을 승인하면 일반 승인으로 표시한다", async () => {
    const user = userEvent.setup();
    markMockStepUp();
    renderAs(["BILLING"]);
    await loaded();
    await user.click(screen.getByRole("button", { name: "2번 제안 승인" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "정책 승인" }));
    expect(await screen.findByText(/2번 제안을 승인했습니다/)).toBeTruthy();
    await waitFor(() => expect(within(rowOf(2)).getByText("승인 완료")).toBeTruthy());
  });

  it("승인 본문이 제안과 다르면 다시 확인하라고 안내한다", async () => {
    const user = userEvent.setup();
    markMockStepUp();
    server.use(
      http.post(`${ROOT}/2/approve`, () =>
        errorResponse(409, "APPROVAL_INVALIDATED", "제안과 다릅니다."),
      ),
    );
    renderAs(["BILLING"]);
    await loaded();
    await user.click(screen.getByRole("button", { name: "2번 제안 승인" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "정책 승인" }));
    expect(await screen.findByText(/저장된 제안과 일치하지 않거나/)).toBeTruthy();
  });

  it("일시 중지를 고르면 적용 중인 조건을 채우고 재인증 뒤 제안을 등록한다", async () => {
    const user = userEvent.setup();
    setStepUpHandler(async () => {
      markMockStepUp();
      return true;
    });
    let body: unknown = null;
    server.events.on("request:start", ({ request }) => {
      if (request.method === "POST" && new URL(request.url).pathname === ROOT) {
        void request
          .clone()
          .json()
          .then((value) => {
            body = value;
          });
      }
    });
    renderAs(["OPS"]);
    await loaded();
    await user.selectOptions(screen.getByRole("combobox", { name: /조치/ }), "PAUSE");
    fireEvent.change(screen.getByLabelText(/적용 시작 날짜/), { target: { value: "2026-12-20" } });
    await user.type(screen.getByRole("textbox", { name: /내부 근거 코드/ }), "ops-pause-1");
    await user.click(screen.getByRole("button", { name: "정책 변경 제안" }));

    expect(
      await screen.findByText(/번 제안을 등록했습니다. 다른 운영자\(결제담당\)의 승인 전에는/),
    ).toBeTruthy();
    expect(body).toMatchObject({
      action: "PAUSE",
      effectiveAt: "2026-12-19T15:00:00Z",
      applicationStartsAt: "2026-12-06T15:00:00Z",
      applicationEndsAt: "2026-12-31T15:00:00Z",
      firstPaymentDiscountPercent: 50,
      freeMonthsAfterFirstPayment: 3,
      eligiblePlanCodes: ["PERSONAL", "PRO", "BUSINESS"],
      evidenceReference: "ops-pause-1",
    });
    server.events.removeAllListeners();
  });

  it("입력이 서버 범위를 벗어나면 요청 없이 안내한다", async () => {
    const user = userEvent.setup();
    const send = vi.fn(() => HttpResponse.json({}));
    server.use(http.post(ROOT, send));
    renderAs(["OPS"]);
    await loaded();
    await user.click(screen.getByRole("button", { name: "정책 변경 제안" }));
    expect(await screen.findByText("적용 시작 날짜와 시각을 입력해 주세요.")).toBeTruthy();
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    ["11111111-1111-4111-8111-111111111111", /사무소 101의 계약을 철회했습니다/],
    [
      "22222222-2222-4222-8222-222222222222",
      /첫 할인 결제가 이미 승인된 계약은 철회할 수 없습니다/,
    ],
    ["33333333-3333-4333-8333-333333333333", /결제가 진행 중이거나 결과를 확인하는 중/],
    ["44444444-4444-4444-8444-444444444444", /해당 계약을 찾을 수 없습니다/],
  ])("계약 %s 철회 결과를 서버 응답대로 알린다", async (contractId, message) => {
    const user = userEvent.setup();
    markMockStepUp();
    renderAs(["BILLING"]);
    await loaded();
    await user.type(screen.getByRole("textbox", { name: /계약 번호/ }), contractId);
    await user.type(screen.getByRole("textbox", { name: /철회 사유/ }), "대표 요청");
    await user.click(screen.getByRole("button", { name: "계약 철회" }));
    await user.click(
      within(screen.getByRole("dialog", { name: "계약 철회 확인" })).getByRole("button", {
        name: "계약 철회",
      }),
    );
    expect(await screen.findByText(message)).toBeTruthy();
  });

  it("서버가 기능을 열지 않았으면(404) 준비 전임을 알린다", async () => {
    server.use(http.get(ROOT, () => errorResponse(404, "RESOURCE_NOT_FOUND", "없음")));
    renderAs(["BILLING"]);
    expect(await screen.findByText(/기능이 아직 열려 있지 않습니다/)).toBeTruthy();
  });
});
