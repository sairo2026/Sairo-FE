// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { server, startMockServer } from "@/mocks/server";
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
  await user.type(screen.getByLabelText(/회사 또는 사무소 이름/), "시험 사무소");
  await user.type(screen.getByLabelText(/담당자 이름/), "시험 담당자");
  await user.type(screen.getByLabelText(/담당자 이메일/), "sales@example.test");
  await user.type(screen.getByLabelText(/연락처/), "01012345678");
  await user.type(screen.getByLabelText(/사무소 또는 지점 수/), "2");
  await user.type(screen.getByLabelText(/예상 사용자 수/), "15");
  await user.type(screen.getByLabelText("문의 내용"), "도입과 자료 이전을 문의합니다.");
  await user.click(screen.getByRole("checkbox", { name: /자료 이전이 필요/ }));
}

it("개인정보 고지를 확인한 뒤 서버에 접수하고 응답의 접수 번호만 표시한다", async () => {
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
  expect(received).toHaveBeenCalledExactlyOnceWith({
    companyName: "시험 사무소",
    contactName: "시험 담당자",
    contactEmail: "sales@example.test",
    contactPhone: "01012345678",
    branchCount: 2,
    expectedSeats: 15,
    migrationNeeded: true,
    content: "도입과 자료 이전을 문의합니다.",
    privacyNoticeAcknowledged: true,
  });
});

it("응답이 유실되면 자동 재전송하지 않고 확인 버튼에서 기존 키를 다시 쓴다", async () => {
  const requested = vi.fn();
  server.use(
    http.post("/api/enterprise-leads", ({ request }) => {
      requested(request.headers.get("Idempotency-Key"));
      if (requested.mock.calls.length === 1) return HttpResponse.error();
      if (requested.mock.calls.length === 2) return HttpResponse.json({}, { status: 429 });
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
  await waitFor(() => expect(requested).toHaveBeenCalledTimes(2));
  await user.click(await screen.findByRole("button", { name: "접수 결과 다시 확인" }));
  expect(await screen.findByText(/접수 번호는 21입니다/)).not.toBeNull();
  expect(requested).toHaveBeenCalledTimes(3);
  const keys = requested.mock.calls.map(([key]) => key);
  expect(keys[0]).toMatch(/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i);
  expect(new Set(keys).size).toBe(1);
  expect(screen.getByRole("link", { name: "이메일로 문의하기" }).getAttribute("href")).toBe(
    "mailto:sairowork26@gmail.com",
  );
});
