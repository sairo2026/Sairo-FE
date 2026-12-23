// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { mockErrors } from "@/mocks/error-responses";
import { server, startMockServer } from "@/mocks/server";
import { setStepUpHandler } from "@/shared/api/auth-events";
import { renderOpsScreen } from "../home/testing/render-ops-screen";
import { InternalTestOfficesScreen } from "./internal-test-offices";

const path = "/api/ops/billing/internal-test-offices";
const office = {
  officeId: 42,
  internalTest: true,
  recordedAt: "2026-12-12T11:42:00Z",
  reason: "합성 시험 자료 확인",
};

let stopServer: () => void;
beforeAll(() => {
  stopServer = startMockServer();
});
afterEach(() => {
  cleanup();
  setStepUpHandler(null);
  server.resetHandlers();
});
afterAll(() => stopServer());

async function enterClassification() {
  const user = userEvent.setup();
  await screen.findByText("내부 시험으로 분류된 사무소가 없습니다.");
  await user.type(screen.getByLabelText("사무소 ID"), "42");
  await user.type(screen.getByLabelText("분류 사유"), ` ${office.reason} `);
  await user.click(screen.getByRole("button", { name: "분류 검토" }));
  return user;
}

it("결제 역할이 없으면 분류 목록을 요청하지 않는다", () => {
  const get = vi.fn(() => HttpResponse.json([office]));
  server.use(http.get(path, get));

  renderOpsScreen(<InternalTestOfficesScreen />, ["SUPPORT"]);

  expect(screen.getByRole("alert").textContent).toContain(
    "이 화면을 볼 수 있는 운영 역할이 아닙니다",
  );
  expect(get).not.toHaveBeenCalled();
});

it("숫자와 함께 입력한 기호를 지우지 않고 유효하지 않은 사무소 ID로 안내한다", async () => {
  const post = vi.fn(() => HttpResponse.json(office));
  server.use(
    http.get(path, () => HttpResponse.json([])),
    http.post(`${path}/42/classify`, post),
  );
  renderOpsScreen(<InternalTestOfficesScreen />, ["BILLING"]);

  const user = userEvent.setup();
  await screen.findByText("내부 시험으로 분류된 사무소가 없습니다.");
  const field = screen.getByLabelText("사무소 ID");
  await user.type(field, "-42");
  await user.type(screen.getByLabelText("분류 사유"), office.reason);
  await user.click(screen.getByRole("button", { name: "분류 검토" }));
  expect(field).toHaveProperty("value", "-42");
  expect(await screen.findByText("유효한 사무소 ID를 입력해 주세요.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "분류 확정" })).toBeNull();
  expect(post).not.toHaveBeenCalled();
});

it("확인 뒤 서버 재인증을 거쳐 사유만 전송하고 분류 목록을 갱신한다", async () => {
  const requests: unknown[] = [];
  let authorized = false;
  let listed = false;
  setStepUpHandler(async () => {
    authorized = true;
    return true;
  });
  server.use(
    http.get(path, () => HttpResponse.json(listed ? [office] : [])),
    http.post(`${path}/42/classify`, async ({ request }) => {
      requests.push(await request.json());
      if (!authorized) return mockErrors.stepUpRequired();
      listed = true;
      return HttpResponse.json(office);
    }),
  );
  renderOpsScreen(<InternalTestOfficesScreen />, ["BILLING"]);

  const user = await enterClassification();
  expect(document.activeElement?.textContent).toContain("사무소 ID 42에 내부 시험 분류를 적용");
  await user.keyboard("{Tab}");
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "취소" }));
  await user.keyboard("{Enter}");
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "분류 검토" }));
  await user.keyboard("{Enter}");
  expect(requests).toEqual([]);
  await user.click(screen.getByRole("button", { name: "분류 확정" }));

  expect(await screen.findByText("사무소 ID 42의 내부 시험 분류를 완료했습니다.")).toBeTruthy();
  expect(await screen.findByText("사무소 42 · 내부 시험")).toBeTruthy();
  expect(requests).toEqual([{ reason: office.reason }, { reason: office.reason }]);
});

it("서버 오류가 나면 결과를 모르는 같은 사무소에 다시 전송하지 않는다", async () => {
  const post = vi.fn(() => mockErrors.server());
  server.use(
    http.get(path, () => HttpResponse.json([])),
    http.post(`${path}/42/classify`, post),
  );
  renderOpsScreen(<InternalTestOfficesScreen />, ["BILLING"]);

  const user = await enterClassification();
  await user.click(screen.getByRole("button", { name: "분류 확정" }));
  expect((await screen.findByRole("alert")).textContent).toContain(
    "분류 결과를 확인하지 못했습니다",
  );
  expect(screen.getByLabelText("사무소 ID")).toHaveProperty("value", "42");

  await user.click(screen.getByRole("button", { name: "분류 검토" }));
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("직전 요청 결과"));
  expect(post).toHaveBeenCalledOnce();
});
