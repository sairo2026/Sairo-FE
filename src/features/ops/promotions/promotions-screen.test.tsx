// @vitest-environment jsdom
import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { errorResponse, mockErrors } from "@/mocks/error-responses";
import { resetMockOpsSession, setMockOperatorRoles } from "@/mocks/handlers/ops-session";
import { server, startMockServer } from "@/mocks/server";
import { renderOpsScreen } from "../home/testing/render-ops-screen";
import type { OpsRole } from "../model/roles";
import { OpsPromotionsScreen } from "./promotions-screen";

let stopServer: () => void;
beforeAll(() => {
  stopServer = startMockServer();
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockOpsSession();
});
afterAll(() => stopServer());

function renderPromotions() {
  setMockOperatorRoles(["BILLING"]);
  return renderOpsScreen(<OpsPromotionsScreen />, ["BILLING"]);
}

describe("운영 무료 프로모션 목록", () => {
  it("세션 만료 시 오류 원인과 운영자 로그인 이동을 함께 보인다", async () => {
    server.use(
      http.get("/api/ops/promotions/campaigns", () => mockErrors.unauthenticated()),
      http.get("/api/ops/promotions/grants", () => mockErrors.unauthenticated()),
    );
    renderPromotions();
    expect(
      await screen.findAllByText("로그인이 필요합니다. 로그인한 뒤 다시 시도해 주세요."),
    ).toHaveLength(2);
    const links = screen.getAllByRole("link", { name: "운영자 로그인" });
    expect(links).toHaveLength(2);
    expect(links.every((link) => link.getAttribute("href") === "/ops/login")).toBe(true);
  });

  it("서버 오류는 기존 문구로 안내하고 로그인 이동은 보이지 않는다", async () => {
    server.use(
      http.get("/api/ops/promotions/campaigns", () => mockErrors.server()),
      http.get("/api/ops/promotions/grants", () => mockErrors.server()),
    );
    renderPromotions();
    expect(await screen.findByText("캠페인을 불러오지 못했습니다.")).toBeTruthy();
    expect(await screen.findByText("지급 내역을 불러오지 못했습니다.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "운영자 로그인" })).toBeNull();
  });

  describe("캠페인 활성화 실패 안내", () => {
    const draft = {
      id: 31,
      name: "봄맞이",
      code: "SPRING_2027",
      startsAt: "2027-03-01T00:00:00Z",
      endsAt: "2027-03-31T00:00:00Z",
      freeMonths: 1,
      status: "DRAFT",
      maxOffices: null,
      creatorId: 1,
      selfRedeemable: false,
    };

    async function activateWith(roles: OpsRole[], response: () => Response) {
      const user = userEvent.setup();
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
      setMockOperatorRoles(roles);
      server.use(
        http.get("/api/ops/promotions/campaigns", () => HttpResponse.json([draft])),
        http.get("/api/ops/promotions/grants", () => HttpResponse.json([])),
        http.post("/api/ops/promotions/campaigns/31/activate", response),
      );
      renderOpsScreen(<OpsPromotionsScreen />, roles);
      await user.click(await screen.findByRole("button", { name: "승인·활성화" }));
      const message = String(confirm.mock.calls[0]?.[0] ?? "");
      confirm.mockRestore();
      return message;
    }

    it("일반 결제담당이 본인 작성 캠페인을 활성화하다 409를 받으면 다른 결제담당이 필요하다고 안내한다", async () => {
      const message = await activateWith(["BILLING"], () =>
        errorResponse(409, "INVALID_TRANSITION", "x"),
      );
      expect(message).toContain("본인이 작성한 캠페인은 서버가 활성화를 거절합니다");
      expect(await screen.findByText(/작성자 본인은 활성화할 수 없어 다른 결제담당/)).toBeTruthy();
    });

    it("대표가 본인 작성 캠페인을 대표 단독 확정하다 409를 받으면 대표 권한 확인을 안내한다", async () => {
      const message = await activateWith(["BILLING", "REPRESENTATIVE"], () =>
        errorResponse(409, "INVALID_TRANSITION", "x"),
      );
      expect(message).toContain("대표 단독 확정으로 활성화합니까");
      expect(await screen.findByText(/서버가 활성화를 받지 않았습니다/)).toBeTruthy();
    });

    it("403은 상태 충돌과 구분해 권한 부족으로 안내한다", async () => {
      await activateWith(["BILLING"], () => mockErrors.forbidden());
      expect(await screen.findByText(/활성화할 권한이 없습니다/)).toBeTruthy();
      expect(screen.queryByText(/작성자 본인은/)).toBeNull();
    });
  });

  it("재인증 요구와 권한 부족은 세션 만료로 오인하지 않는다", async () => {
    server.use(
      http.get("/api/ops/promotions/campaigns", () => mockErrors.stepUpRequired()),
      http.get("/api/ops/promotions/grants", () => mockErrors.forbidden()),
    );
    renderPromotions();
    expect(await screen.findByText("캠페인을 불러오지 못했습니다.")).toBeTruthy();
    expect(await screen.findByText("지급 내역을 불러오지 못했습니다.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "운영자 로그인" })).toBeNull();
  });
});
