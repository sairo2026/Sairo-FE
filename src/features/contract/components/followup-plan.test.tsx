// @vitest-environment jsdom
import { cleanup, screen, within } from "@testing-library/react";
import { http } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { currentYearMonth } from "@/features/settlement/model/metrics";
import { mockErrors } from "@/mocks/error-responses";
import { resetMockContractState } from "@/mocks/handlers/contract";
import {
  getMockContractExtraState,
  resetMockContractExtraState,
} from "@/mocks/handlers/contract-extra";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { FollowupScreen } from "./followup-screen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/contracts/9101/followups",
  useSearchParams: () => new URLSearchParams(),
}));

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockContractState();
  resetMockContractExtraState();
});

afterAll(() => stopServer());

const show = () => renderOffice(<FollowupScreen contractId={9101} />, { role: "OWNER" });

describe("계약 일정", () => {
  it("중도금·잔금·입주 날짜와 상태를 보여 주고 법정 기한이 아니라고 알린다", async () => {
    const month = currentYearMonth();
    getMockContractExtraState().followupPlans = {
      9101: {
        extendedTasksEnabled: true,
        items: [
          { kind: "INTERIM", sequenceNo: 1, dueDate: "2026-12-01", daysLeft: null, state: "DONE" },
          {
            kind: "INTERIM",
            sequenceNo: 2,
            dueDate: "2026-12-20",
            daysLeft: 3,
            state: "UPCOMING",
            taskStatus: "TODO",
          },
          { kind: "BALANCE", dueDate: "2027-01-10", daysLeft: -2, state: "OVERDUE" },
          { kind: "MOVE_IN", dueDate: null, state: "UNDATED" },
        ],
        settlementMonths: { agreedFee: month, leaseMaturity: "2999-01" },
      },
    };
    show();
    const list = await screen.findByRole("list", { name: "계약 일정 목록" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual([
      "중도금 1회차2026-12-01완료",
      "중도금 2회차2026-12-20 · 3일 남음 · 업무 미완료예정",
      "잔금2027-01-10 · 2일 지남날짜 지남",
      "입주날짜가 정해지지 않았습니다날짜 미정",
    ]);
    expect(screen.getByText(/법으로 정한 기한이 아닙니다/)).toBeTruthy();
    expect(screen.getByRole("link", { name: /월말결산$/ }).getAttribute("href")).toBe(
      `/settlements?month=${month}`,
    );
    // 아직 열 수 없는 달은 링크로 만들지 않는다.
    expect(screen.getByText(/2999년 01월 월말결산/).closest("a")).toBeNull();
  });

  it("잔금일이 서로 다르면 확인하라고 알린다", async () => {
    getMockContractExtraState().followupPlans = {
      9101: {
        balanceDateMismatch: true,
        items: [{ kind: "BALANCE", dueDate: "2027-01-10", daysLeft: 9, state: "UPCOMING" }],
      },
    };
    show();
    expect(await screen.findByText(/대금 예정표의 잔금일이 다릅니다/)).toBeTruthy();
    // 자동 업무가 꺼진 서버에서는 중도금과 입주 업무가 생긴다고 하지 않는다.
    expect(screen.queryByText(/할 일로 만들어지고/)).toBeNull();
  });

  it("일정 조회가 없는 서버에서는 지금 화면을 그대로 보여 준다", async () => {
    server.use(http.get("/api/contracts/9101/followup-plan", () => mockErrors.notFound()));
    show();
    expect(await screen.findByText("후속업무가 없습니다.")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "계약 일정" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("일정만 불러오지 못해도 후속업무는 그대로 보인다", async () => {
    server.use(http.get("/api/contracts/9101/followup-plan", () => mockErrors.forbidden()));
    show();
    expect(await screen.findByRole("button", { name: "계약 일정 다시 불러오기" })).toBeTruthy();
    expect(await screen.findByText("후속업무가 없습니다.")).toBeTruthy();
  });
});
