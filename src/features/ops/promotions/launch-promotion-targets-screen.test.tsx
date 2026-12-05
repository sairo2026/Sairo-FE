// @vitest-environment jsdom
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { server, startMockServer } from "@/mocks/server";
import { renderOpsScreen } from "../home/testing/render-ops-screen";
import { LaunchPromotionTargetsScreen } from "./launch-promotion-targets-screen";

const proposed = {
  id: 42,
  policyVersion: "TEST-LAUNCH",
  offer: "INTERVIEW",
  status: "PROPOSED",
  proposedAt: "2026-12-05T06:15:00Z",
  approvedAt: null,
};
const identity = {
  registrationAuthority: "검증용 등록 관청",
  realEstateLicenseNumber: "TEST-42",
  offer: "INTERVIEW",
  evidenceReference: "fixture-42",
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

async function fillIdentity(user: ReturnType<typeof userEvent.setup>) {
  await user.type(
    await screen.findByRole("textbox", { name: "등록 관청" }),
    identity.registrationAuthority,
  );
  await user.type(
    screen.getByRole("textbox", { name: "개설등록번호" }),
    identity.realEstateLicenseNumber,
  );
  await user.type(
    screen.getByRole("textbox", { name: "내부 근거 코드" }),
    identity.evidenceReference,
  );
}

describe("운영자 특별 프로모션 대상", () => {
  it("운영담당은 신원 근거를 제안하고 독립 승인 전에는 지급으로 표시하지 않는다", async () => {
    server.use(
      http.post("/api/ops/launch-promotion-targets", async ({ request }) => {
        expect(await request.json()).toEqual(identity);
        return HttpResponse.json(proposed, { status: 201 });
      }),
    );
    const user = userEvent.setup();
    renderOpsScreen(<LaunchPromotionTargetsScreen />, ["OPS"]);
    await fillIdentity(user);
    await user.click(screen.getByRole("button", { name: "특별 대상 제안" }));
    expect(await screen.findByText("독립 승인 대기")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "별도 승인" })).toBeNull();
    expect(screen.getByRole("textbox", { name: "개설등록번호" })).toHaveProperty("value", "");
  });

  it("결제담당은 확인한 제안만 별도 승인하며 서버의 독립 승인 거절을 표시한다", async () => {
    server.use(
      http.get("/api/ops/launch-promotion-targets/42", () => HttpResponse.json(proposed)),
      http.post("/api/ops/launch-promotion-targets/42/approve", async ({ request }) => {
        expect(await request.json()).toEqual(identity);
        return HttpResponse.json({ code: "SELF_APPROVAL_FORBIDDEN" }, { status: 403 });
      }),
    );
    const user = userEvent.setup();
    renderOpsScreen(<LaunchPromotionTargetsScreen />, ["BILLING"]);
    await user.type(await screen.findByRole("textbox", { name: "제안 번호" }), "42");
    await user.click(screen.getByRole("button", { name: "조회" }));
    await fillIdentity(user);
    expect(screen.queryByRole("button", { name: "특별 대상 제안" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "별도 승인" }));
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "특별 대상 승인" }),
    );
    expect(await screen.findByText(/직접 승인할 수 없습니다/)).not.toBeNull();
    expect(screen.getByText("독립 승인 대기")).not.toBeNull();
  });
});
