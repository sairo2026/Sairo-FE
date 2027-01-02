// @vitest-environment jsdom
import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { resetMockOpsSession, setMockOperatorRoles } from "@/mocks/handlers/ops-session";
import { resetMockOpsSupport } from "@/mocks/handlers/ops-support";
import { server, startMockServer } from "@/mocks/server";
import { recordRequests, stopRecordingRequests } from "@/shared/testing/legal-notice";
import { renderOpsScreen } from "../home/testing/render-ops-screen";
import { InquiryDetailScreen } from "./inquiry-detail";

// 서버의 나눠 올리기를 열기 전 배포에서는 스위치가 꺼져 있다. 그때의 화면을 확인한다.
vi.hoisted(() => vi.stubEnv("NEXT_PUBLIC_DOCUMENT_PARTS_ENABLED", ""));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/ops/inquiries/502",
  useSearchParams: () => new URLSearchParams(),
}));

let stopServer: () => void;
beforeAll(() => {
  stopServer = startMockServer();
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  stopRecordingRequests();
  resetMockOpsSession();
  resetMockOpsSupport();
});
afterAll(() => {
  stopServer();
  vi.unstubAllEnvs();
});

it("나눠 올리기가 꺼져 있으면 운영자 첨부도 4MB까지만 안내하고 받는다", async () => {
  setMockOperatorRoles(["SUPPORT"]);
  const sent = recordRequests("POST", /attachment/);
  const user = userEvent.setup();
  renderOpsScreen(<InquiryDetailScreen inquiryId={502} />, ["SUPPORT"]);
  await screen.findByText("심사팀에 재확인을 요청했습니다.");
  expect(screen.getByText(/문의당 5개까지, 파일당 4MB 이하의 PDF, JPG, PNG만/)).toBeTruthy();
  const big = new File(["x"], "큰파일.pdf", { type: "application/pdf" });
  Object.defineProperty(big, "size", { value: 4_000_001 });
  await user.upload(screen.getByLabelText("첨부 파일 선택"), big);
  expect(screen.getByText(/파일 항목 오류: 파일당 4MB 이하만 올릴 수 있습니다/)).toBeTruthy();
  expect(sent.count()).toBe(0);
});
