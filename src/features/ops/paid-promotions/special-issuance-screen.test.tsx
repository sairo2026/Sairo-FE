// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";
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
import { toIssuanceRequest } from "./special-issuance-api";
import { SpecialIssuanceScreen } from "./special-issuance-screen";

const ROOT = "/api/ops/special-promotion-issuance";

let stop: () => void;
beforeAll(() => {
  stop = startMockServer();
  vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
  vi.setSystemTime(new Date("2026-12-08T00:00:00Z"));
});
afterEach(() => {
  cleanup();
  setStepUpHandler(null);
  server.resetHandlers();
  resetMockOpsSession();
  resetMockPaidPromotions();
});
afterAll(() => {
  vi.useRealTimers();
  stop();
});

function renderAs(roles: OpsRole[]) {
  setMockOperatorRoles(roles);
  return renderOpsScreen(<SpecialIssuanceScreen />, roles, 1);
}

async function rowOf(id: number): Promise<HTMLElement> {
  const table = await screen.findByRole("table", { name: "중지·재개 기록" });
  let row: HTMLElement | null | undefined;
  await waitFor(() => {
    row = within(table)
      .getAllByRole("cell")
      .find((cell) => cell.textContent === String(id))
      ?.closest("tr");
    expect(row).toBeTruthy();
  });
  return row as HTMLElement;
}

describe("특별 혜택 발급 관리 화면", () => {
  it("지금 중지 상태와 시스템이 기록한 중지 개정을 보인다", async () => {
    renderAs(["BILLING"]);
    expect(await screen.findByText("중지 중")).toBeTruthy();
    expect(within(await rowOf(1)).getByText("적용됨 · 시스템 기록")).toBeTruthy();
  });

  it("일반 운영자는 본인 제안을 승인할 수 없고 다른 운영자의 승인을 기다린다", async () => {
    renderAs(["OPS", "BILLING"]);
    const row = within(await rowOf(2));
    expect(row.getByText("독립 승인 대기")).toBeTruthy();
    expect(row.getByText("다른 운영자의 승인이 필요합니다.")).toBeTruthy();
    expect(row.queryByRole("button")).toBeNull();
  });

  it("대표는 본인 제안을 재인증 뒤 대표 단독 확정한다", async () => {
    const user = userEvent.setup();
    setStepUpHandler(async () => {
      markMockStepUp();
      return true;
    });
    renderAs(["OPS", "BILLING", "REPRESENTATIVE"]);
    const row = within(await rowOf(2));
    expect(row.getByText("확정 대기")).toBeTruthy();
    await user.click(row.getByRole("button", { name: "2번 제안 대표 단독 확정" }));
    await user.click(
      within(screen.getByRole("dialog", { name: "대표 단독 확정 확인" })).getByRole("button", {
        name: "대표 단독 확정",
      }),
    );
    expect(await screen.findByText("2번 제안을 대표 단독 확정했습니다.")).toBeTruthy();
    await waitFor(async () =>
      expect(within(await rowOf(2)).getByText("승인 완료 · 대표 단독 확정")).toBeTruthy(),
    );
  });

  it("대표로 보였지만 서버가 거절하면 거절 사유를 보인다", async () => {
    const user = userEvent.setup();
    markMockStepUp();
    server.use(
      http.post(`${ROOT}/2/approve`, () =>
        errorResponse(403, "SELF_APPROVAL_FORBIDDEN", "본인 제안입니다."),
      ),
    );
    renderAs(["OPS", "BILLING", "REPRESENTATIVE"]);
    await user.click(within(await rowOf(2)).getByRole("button", { name: /대표 단독 확정/ }));
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "대표 단독 확정" }),
    );
    expect(await screen.findByText(REPRESENTATIVE_REFUSED_COPY)).toBeTruthy();
  });

  it("운영담당은 재개를 제안하고 근거 코드 형식을 요청 전에 확인한다", async () => {
    const user = userEvent.setup();
    markMockStepUp();
    renderAs(["OPS"]);
    await screen.findByText("중지 중");
    await user.click(screen.getByRole("button", { name: "제안 등록" }));
    expect(await screen.findByText("적용 시작 날짜와 시각을 입력해 주세요.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/적용 시작 날짜/), { target: { value: "2027-02-01" } });
    await user.type(screen.getByRole("textbox", { name: /내부 근거 코드/ }), "_bad");
    await user.click(screen.getByRole("button", { name: "제안 등록" }));
    expect(await screen.findByText(/내부 근거 코드는 영문·숫자로 시작/)).toBeTruthy();
    await user.clear(screen.getByRole("textbox", { name: /내부 근거 코드/ }));
    await user.type(screen.getByRole("textbox", { name: /내부 근거 코드/ }), "ops-resume-2");
    await user.click(screen.getByRole("button", { name: "제안 등록" }));
    expect(await screen.findByText(/3번 제안을 등록했습니다/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /승인|대표 단독 확정/ })).toBeNull();
  });

  it("적용 시작 시각을 서버 응답과 같은 UTC 'Z' 시각으로 보낸다", () => {
    const result = toIssuanceRequest({
      action: "RESUME",
      effectiveDate: "2027-02-01",
      effectiveTime: "09:00",
      evidenceReference: "ops-resume-2",
      internalDescription: "",
    });
    expect(result.ok && result.request.effectiveAt).toBe("2027-02-01T00:00:00Z");
  });

  it("읽기 역할이 없으면 접근 불가 안내를 보인다", () => {
    renderAs(["PRIVACY"]);
    expect(screen.getByRole("alert").textContent).toContain("운영담당, 결제담당");
  });
});
