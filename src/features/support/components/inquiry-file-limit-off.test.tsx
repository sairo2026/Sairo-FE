// @vitest-environment jsdom
import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import {
  buildMockInquiry,
  resetSupportInquiryState,
  supportInquiryState,
} from "@/mocks/handlers/support";
import { server, startMockServer } from "@/mocks/server";
import { recordRequests, stopRecordingRequests } from "@/shared/testing/legal-notice";
import { renderOffice } from "@/shared/testing/office-render";
import { InquiryDetailScreen } from "./inquiry-detail-screen";

// 서버의 나눠 올리기를 열기 전 배포에서는 스위치가 꺼져 있다. 그때의 화면을 확인한다.
vi.hoisted(() => vi.stubEnv("NEXT_PUBLIC_DOCUMENT_PARTS_ENABLED", ""));

let stopServer: () => void;
beforeAll(() => {
  stopServer = startMockServer();
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  stopRecordingRequests();
  resetSupportInquiryState();
});
afterAll(() => {
  stopServer();
  vi.unstubAllEnvs();
});

it("나눠 올리기가 꺼져 있으면 4MB가 넘는 문의 첨부를 보내지 않고 막는다", async () => {
  supportInquiryState.inquiries = [buildMockInquiry({ inquiryId: 11 })];
  const sent = recordRequests("POST", /attachment/);
  const user = userEvent.setup();
  renderOffice(<InquiryDetailScreen inquiryId={11} justReceived={false} />, { role: "AGENT" });
  const big = new File(["x"], "큰.pdf", { type: "application/pdf" });
  Object.defineProperty(big, "size", { value: 4_000_001 });
  await user.upload(await screen.findByLabelText(/파일 첨부/), big);
  expect(await screen.findByText("파일은 한 개당 4MB를 넘을 수 없습니다.")).not.toBeNull();
  expect(sent.count()).toBe(0);
});
