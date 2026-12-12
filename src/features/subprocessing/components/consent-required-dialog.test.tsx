// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { AuthEventsProvider } from "@/features/auth/components/auth-events-provider";
import { errorResponse } from "@/mocks/error-responses";
import { server, startMockServer } from "@/mocks/server";
import { apiFetch } from "@/shared/api/client";
import { createQueryClient } from "@/shared/api/query-client";
import { authContextQueryKey } from "@/shared/session/auth-context-key";

vi.mock("next/navigation", async () => {
  const { navigationMock } = await import("@/shared/testing/navigation-mock");
  return navigationMock;
});

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
});
afterAll(() => stopServer());

function Trigger() {
  return (
    <button
      type="button"
      onClick={() => void apiFetch("/api/customers", { method: "POST", body: {} }).catch(() => {})}
    >
      저장
    </button>
  );
}

function setup(role: "OWNER" | "AGENT") {
  server.use(
    http.post("/api/customers", () =>
      errorResponse(403, "SUBPROCESSING_CONSENT_REQUIRED", "재위탁 필수 동의 없음", {}),
    ),
  );
  const client = createQueryClient();
  client.setQueryData(authContextQueryKey, { role });
  render(
    <QueryClientProvider client={client}>
      <AuthEventsProvider>
        <Trigger />
      </AuthEventsProvider>
    </QueryClientProvider>,
  );
}

describe("재위탁 동의 필요 오류(403 SUBPROCESSING_CONSENT_REQUIRED) 공통 안내", () => {
  it("대표에게는 일반 권한 오류 대신 동의 안내와 동의 화면 링크, 허용 업무 목록을 보인다", async () => {
    const user = userEvent.setup();
    setup("OWNER");
    await user.click(screen.getByRole("button", { name: "저장" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("재위탁 동의가 필요합니다");
    expect(dialog.textContent).toContain("기존 링크에 대한 고객·승인자 응답");
    expect(screen.getByRole("link", { name: "동의 화면으로" }).getAttribute("href")).toBe(
      "/privacy/subprocessing",
    );
    await user.click(screen.getByRole("button", { name: "닫기" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("대표가 아니면 동의 화면 링크 없이 대표가 동의해야 한다고만 안내한다", async () => {
    const user = userEvent.setup();
    setup("AGENT");
    await user.click(screen.getByRole("button", { name: "저장" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("대표가 동의해야 합니다");
    expect(screen.queryByRole("link", { name: "동의 화면으로" })).toBeNull();
  });
});
