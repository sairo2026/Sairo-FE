// @vitest-environment jsdom
import { act, cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { server, startMockServer } from "@/mocks/server";
import { renderOpsScreen } from "../home/testing/render-ops-screen";
import { specialIssuanceKey } from "../paid-promotions/special-issuance-api";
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
beforeEach(() => {
  server.use(
    http.get("/api/ops/special-promotion-issuance", () =>
      HttpResponse.json({ programCode: "SPECIAL_FREE", paused: false, revisions: [] }),
    ),
  );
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
  it("발급 상태 재조회에 실패하면 이전 허용 응답이 남아 있어도 신규 제안을 막는다", async () => {
    const user = userEvent.setup();
    const { queryClient } = renderOpsScreen(<LaunchPromotionTargetsScreen />, ["OPS"]);
    await screen.findByRole("button", { name: "특별 대상 제안" });
    server.use(
      http.get("/api/ops/special-promotion-issuance", () =>
        HttpResponse.json({ code: "INTERNAL_ERROR" }, { status: 500 }),
      ),
    );
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: specialIssuanceKey });
    });
    const retry = await screen.findByRole("button", { name: "발급 상태 다시 확인" });
    expect(screen.queryByRole("button", { name: "특별 대상 제안" })).toBeNull();
    server.use(
      http.get("/api/ops/special-promotion-issuance", () =>
        HttpResponse.json({ programCode: "SPECIAL_FREE", paused: false, revisions: [] }),
      ),
    );
    await user.click(retry);
    await screen.findByRole("button", { name: "특별 대상 제안" });
  });

  it("서버가 신규 발급을 중지하면 신규 제안만 막고 기존 제안 조회와 재확인은 유지한다", async () => {
    server.use(
      http.get("/api/ops/special-promotion-issuance", () =>
        HttpResponse.json({ programCode: "SPECIAL_FREE", paused: true, revisions: [] }),
      ),
      http.get("/api/ops/launch-promotion-targets/42", () => HttpResponse.json(proposed)),
    );
    const user = userEvent.setup();
    renderOpsScreen(<LaunchPromotionTargetsScreen />, ["OPS"]);
    expect(
      await screen.findByText(/특별 무료 혜택의 신규 제안이 일시 중지되었습니다/),
    ).not.toBeNull();
    expect(screen.queryByRole("button", { name: "특별 대상 제안" })).toBeNull();
    await user.type(screen.getByRole("textbox", { name: "제안 번호" }), "42");
    await user.click(screen.getByRole("button", { name: "조회" }));
    expect(await screen.findByRole("button", { name: "제안 재확인" })).not.toBeNull();
    expect(screen.queryByRole("button", { name: "특별 대상 제안" })).toBeNull();
  });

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
  it("운영담당은 이전 제안자의 역할이 회수된 제안을 같은 내용으로 재확인한다", async () => {
    let sent: unknown = null;
    server.use(
      http.get("/api/ops/launch-promotion-targets/42", () => HttpResponse.json(proposed)),
      http.post("/api/ops/launch-promotion-targets/42/reconfirm", async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json(proposed);
      }),
    );
    const user = userEvent.setup();
    renderOpsScreen(<LaunchPromotionTargetsScreen />, ["OPS"]);
    await user.type(await screen.findByRole("textbox", { name: "제안 번호" }), "42");
    await user.click(screen.getByRole("button", { name: "조회" }));
    await screen.findByText("독립 승인 대기");
    await fillIdentity(user);
    expect(screen.queryByRole("button", { name: "별도 승인" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "제안 재확인" }));
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "제안 재확인" }),
    );
    expect(await screen.findByText(/제안을 재확인했습니다/)).not.toBeNull();
    expect(sent).toEqual(identity);
  });

  it("서버가 제안 재확인을 아직 지원하지 않으면(404) 지원 전임을 알린다", async () => {
    server.use(
      http.get("/api/ops/launch-promotion-targets/42", () => HttpResponse.json(proposed)),
      http.post("/api/ops/launch-promotion-targets/42/reconfirm", () =>
        HttpResponse.json({ code: "RESOURCE_NOT_FOUND" }, { status: 404 }),
      ),
    );
    const user = userEvent.setup();
    renderOpsScreen(<LaunchPromotionTargetsScreen />, ["OPS"]);
    await user.type(await screen.findByRole("textbox", { name: "제안 번호" }), "42");
    await user.click(screen.getByRole("button", { name: "조회" }));
    await screen.findByText("독립 승인 대기");
    await fillIdentity(user);
    await user.click(screen.getByRole("button", { name: "제안 재확인" }));
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "제안 재확인" }),
    );
    expect(await screen.findByText(/서버가 아직 제안 재확인을 지원하지 않습니다/)).not.toBeNull();
    expect(screen.queryByText(/제안을 재확인했습니다/)).toBeNull();
  });

  it("제안 조회가 404이면 재확인 지원 전 문구가 아니라 대상을 찾을 수 없다고 알린다", async () => {
    server.use(
      http.get("/api/ops/launch-promotion-targets/42", () =>
        HttpResponse.json({ code: "RESOURCE_NOT_FOUND" }, { status: 404 }),
      ),
    );
    const user = userEvent.setup();
    renderOpsScreen(<LaunchPromotionTargetsScreen />, ["OPS"]);
    await user.type(await screen.findByRole("textbox", { name: "제안 번호" }), "42");
    await user.click(screen.getByRole("button", { name: "조회" }));
    expect(await screen.findByText(/대상을 찾을 수 없습니다/)).not.toBeNull();
    expect(screen.queryByText(/재확인을 지원하지 않습니다/)).toBeNull();
  });

  it("조회하지 않았거나 이미 승인된 제안에는 재확인 버튼이 없고, 서버가 거절하면 사유를 알린다", async () => {
    server.use(
      http.get("/api/ops/launch-promotion-targets/42", () => HttpResponse.json(proposed)),
      http.post("/api/ops/launch-promotion-targets/42/reconfirm", () =>
        HttpResponse.json({ code: "INVALID_TRANSITION" }, { status: 409 }),
      ),
    );
    const user = userEvent.setup();
    renderOpsScreen(<LaunchPromotionTargetsScreen />, ["OPS"]);
    await screen.findByRole("textbox", { name: "제안 번호" });
    expect(screen.queryByRole("button", { name: "제안 재확인" })).toBeNull();

    await user.type(screen.getByRole("textbox", { name: "제안 번호" }), "42");
    await user.click(screen.getByRole("button", { name: "조회" }));
    await screen.findByText("독립 승인 대기");
    await fillIdentity(user);
    await user.click(screen.getByRole("button", { name: "제안 재확인" }));
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "제안 재확인" }),
    );
    expect(await screen.findByText(/지금 상태에서는 할 수 없는 처리입니다/)).not.toBeNull();
    expect(screen.queryByText(/제안을 재확인했습니다/)).toBeNull();
  });
});
