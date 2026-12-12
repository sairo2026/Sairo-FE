// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { server, startMockServer } from "@/mocks/server";
import { mockEnterpriseLeadNotice } from "@/mocks/handlers/support";
import { errorResponse } from "@/mocks/error-responses";
import { renderOffice } from "@/shared/testing/office-render";
import { EnterpriseInquiryForm } from "./enterprise-inquiry-form";

let stop: () => void;
beforeAll(() => {
  stop = startMockServer();
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
});
afterAll(() => stop());

async function fillInquiry(user: ReturnType<typeof userEvent.setup>) {
  await waitFor(() =>
    expect(screen.getByLabelText<HTMLInputElement>(/회사 또는 사무소 이름/).disabled).toBe(false),
  );
  await user.type(screen.getByLabelText(/회사 또는 사무소 이름/), "시험 사무소");
  await user.type(screen.getByLabelText(/담당자 이름/), "시험 담당자");
  await user.type(screen.getByLabelText(/담당자 이메일/), "sales@example.test");
  await user.type(screen.getByLabelText(/연락처/), "01012345678");
  await user.type(screen.getByLabelText(/사무소 또는 지점 수/), "2");
  await user.type(screen.getByLabelText(/예상 사용자 수/), "15");
  await user.type(screen.getByLabelText(/문의 내용/), "도입과 자료 이전을 문의합니다.");
  await user.click(screen.getByRole("checkbox", { name: /자료 이전이 필요/ }));
}

it("개인정보 고지를 확인한 뒤 버전·해시를 보내고 서버가 발급한 접수 번호와 코드를 표시한다", async () => {
  const received = vi.fn();
  server.use(
    http.post("/api/enterprise-leads", async ({ request }) => {
      received(await request.json());
      return HttpResponse.json(
        {
          leadId: 21,
          trackingKey: "fixture",
          status: "RECEIVED",
          createdAt: "test",
          updatedAt: "test",
          version: 1,
        },
        { status: 201 },
      );
    }),
  );
  const user = userEvent.setup();
  renderOffice(<EnterpriseInquiryForm />);
  await fillInquiry(user);
  const submit = screen.getByRole("button", { name: "도입 문의 접수" });
  await user.click(submit);
  expect(await screen.findByText(/개인정보 처리 안내를 확인해 주세요/)).not.toBeNull();
  expect(received).not.toHaveBeenCalled();

  await user.click(screen.getByRole("checkbox", { name: /개인정보 처리 안내를 확인했습니다/ }));
  await user.dblClick(submit);
  expect(await screen.findByText(/접수 번호는 21입니다/)).not.toBeNull();
  expect(screen.getByText("fixture")).not.toBeNull();
  expect(received).toHaveBeenCalledExactlyOnceWith({
    companyName: "시험 사무소",
    contactName: "시험 담당자",
    contactEmail: "sales@example.test",
    contactPhone: "01012345678",
    branchCount: 2,
    expectedSeats: 15,
    migrationNeeded: true,
    content: "도입과 자료 이전을 문의합니다.",
    acknowledgedNoticeVersion: mockEnterpriseLeadNotice.version,
    acknowledgedNoticeHash: mockEnterpriseLeadNotice.sha256,
  });
});

it("서버가 새 고지를 요구하면 기존 입력을 유지하고 확인을 해제한다", async () => {
  let current = mockEnterpriseLeadNotice;
  const requested = vi.fn();
  server.use(
    http.get("/api/enterprise-leads/notice", () => HttpResponse.json(current)),
    http.post("/api/enterprise-leads", async ({ request }) => {
      requested(await request.json());
      current = { ...current, version: "2", sha256: "b".repeat(64), text: "새 고지 본문" };
      return errorResponse(409, "NOTICE_VERSION_CHANGED", "안내 변경");
    }),
  );
  const user = userEvent.setup();
  renderOffice(<EnterpriseInquiryForm />);
  await fillInquiry(user);
  const checkbox = screen.getByRole<HTMLInputElement>("checkbox", {
    name: /개인정보 처리 안내를 확인했습니다/,
  });
  await user.click(checkbox);
  await user.click(screen.getByRole("button", { name: "도입 문의 접수" }));
  expect(await screen.findByText("새 고지 본문")).not.toBeNull();
  expect(checkbox.checked).toBe(false);
  expect(screen.getByLabelText<HTMLInputElement>(/회사 또는 사무소 이름/).value).toBe(
    "시험 사무소",
  );
  await user.click(screen.getByRole("button", { name: "도입 문의 접수" }));
  expect(requested).toHaveBeenCalledOnce();
});

it("서버에서 접수를 닫아 두면 고지는 표시하고 입력과 접수를 막는다", async () => {
  server.use(
    http.get("/api/enterprise-leads/notice", () =>
      HttpResponse.json({ ...mockEnterpriseLeadNotice, intakeOpen: false }),
    ),
  );
  renderOffice(<EnterpriseInquiryForm />);
  expect(await screen.findByText("현재 온라인 문의를 접수하지 않습니다.")).not.toBeNull();
  expect(screen.getByText(mockEnterpriseLeadNotice.text)).not.toBeNull();
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "도입 문의 접수" }).disabled).toBe(
    true,
  );
  expect(screen.getByLabelText<HTMLInputElement>(/회사 또는 사무소 이름/).disabled).toBe(true);
});

it("응답이 유실되면 자동 재전송하지 않고 확인 버튼에서 기존 키를 다시 쓴다", async () => {
  const requested = vi.fn();
  server.use(
    http.post("/api/enterprise-leads", ({ request }) => {
      requested(request.headers.get("Idempotency-Key"));
      if (requested.mock.calls.length === 1) return HttpResponse.error();
      if (requested.mock.calls.length === 2) {
        return errorResponse(409, "NOTICE_VERSION_CHANGED", "안내 변경");
      }
      if (requested.mock.calls.length === 3) return HttpResponse.json({}, { status: 429 });
      return HttpResponse.json({
        leadId: 21,
        trackingKey: "fixture",
        status: "RECEIVED",
        createdAt: "test",
        updatedAt: "test",
        version: 1,
      });
    }),
  );
  const user = userEvent.setup();
  renderOffice(<EnterpriseInquiryForm />);
  await fillInquiry(user);
  await user.click(screen.getByRole("checkbox", { name: /개인정보 처리 안내를 확인했습니다/ }));
  const submit = screen.getByRole("button", { name: "도입 문의 접수" });
  await user.click(submit);
  expect(await screen.findByText(/이미 접수됐을 수 있으니/)).not.toBeNull();
  expect(screen.queryByRole("button", { name: "도입 문의 접수" })).toBeNull();
  expect(requested).toHaveBeenCalledOnce();
  const retry = await screen.findByRole("button", { name: "접수 결과 다시 확인" });
  await user.click(retry);
  expect(await screen.findByText(/이메일로 접수 여부를 확인해 주세요/)).not.toBeNull();
  expect(screen.queryByRole("button", { name: "도입 문의 접수" })).toBeNull();
  await user.click(await screen.findByRole("button", { name: "접수 결과 다시 확인" }));
  await waitFor(() => expect(requested).toHaveBeenCalledTimes(3));
  expect(await screen.findByText(/접수 결과 확인 요청이 너무 많습니다/)).not.toBeNull();
  await user.click(await screen.findByRole("button", { name: "접수 결과 다시 확인" }));
  expect(await screen.findByText(/접수 번호는 21입니다/)).not.toBeNull();
  expect(requested).toHaveBeenCalledTimes(4);
  const keys = requested.mock.calls.map(([key]) => key);
  expect(keys[0]).toMatch(/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i);
  expect(new Set(keys).size).toBe(1);
  expect(screen.getByRole("link", { name: "이메일로 문의하기" }).getAttribute("href")).toBe(
    "mailto:sairowork26@gmail.com",
  );
});
