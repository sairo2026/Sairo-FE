// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";
import { useState } from "react";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { AuthEventsProvider } from "@/features/auth/components/auth-events-provider";
import { errorResponse } from "@/mocks/error-responses";
import { server, startMockServer } from "@/mocks/server";
import { apiFetch } from "@/shared/api/client";
import { DEFAULT_ALLOWED_TASKS } from "../model/restriction";
import { createQueryClient } from "@/shared/api/query-client";
import { useUnsavedChangesGuard } from "@/shared/hooks/use-unsaved-changes-guard";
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
  const [memo, setMemo] = useState("");
  useUnsavedChangesGuard(memo);
  return (
    <>
      <input aria-label="메모" value={memo} onChange={(event) => setMemo(event.target.value)} />
      <button
        type="button"
        onClick={() =>
          void apiFetch("/api/customers", { method: "POST", body: {} }).catch(() => {})
        }
      >
        저장
      </button>
    </>
  );
}

function setup(role: "OWNER" | "AGENT", extras: Record<string, unknown> = {}) {
  server.use(
    http.post("/api/customers", () =>
      errorResponse(403, "SUBPROCESSING_CONSENT_REQUIRED", "재위탁 필수 동의 없음", extras),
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
    // 서버 코드가 없으면 화면과 같은 기본 목록이다. 서버가 허용하지 않는 "연장"은 약속하지 않는다.
    for (const task of DEFAULT_ALLOWED_TASKS) expect(dialog.textContent).toContain(task);
    expect(dialog.textContent).not.toContain("연장");
    expect(screen.getByRole("link", { name: "동의 화면으로" }).getAttribute("href")).toBe(
      "/privacy/subprocessing",
    );
    await user.click(screen.getByRole("button", { name: "닫기" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("저장하지 않은 입력이 있을 때만 동의 화면으로 가면 사라진다고 알린다", async () => {
    const user = userEvent.setup();
    setup("OWNER");
    await user.click(screen.getByRole("button", { name: "저장" }));
    expect((await screen.findByRole("dialog")).textContent).not.toContain("적던 내용");
    await user.click(screen.getByRole("button", { name: "닫기" }));
    await user.type(screen.getByLabelText("메모"), "적던 메모");
    await user.click(screen.getByRole("button", { name: "저장" }));
    expect((await screen.findByRole("dialog")).textContent).toContain(
      "아직 저장되지 않은 것은 동의 화면으로 가면 사라집니다",
    );
  });

  it("서버가 허용 업무 코드를 주면 그 목록을 한국어로 보인다", async () => {
    const user = userEvent.setup();
    setup("OWNER", {
      restrictedKind: "CUSTOMER_DATA_SAVE",
      allowedTasks: ["VIEW", "EXPORT", "LINK_REVOKE", "LINK_REISSUE"],
    });
    await user.click(screen.getByRole("button", { name: "저장" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("자료 내보내기");
    expect(dialog.textContent).toContain("링크 폐기·재발급");
    expect(dialog.textContent).not.toContain("구독·결제·해지");
  });

  it("대표가 아니면 동의 화면 링크 없이 대표가 동의해야 한다고만 안내한다", async () => {
    const user = userEvent.setup();
    setup("AGENT");
    await user.click(screen.getByRole("button", { name: "저장" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("대표가 동의해야 합니다");
    expect(screen.queryByRole("link", { name: "동의 화면으로" })).toBeNull();
    // 대표가 아니면 제한 사유·허용 업무 없이 안내 한 줄만 보인다.
    expect(dialog.textContent).not.toContain("제한");
    expect(dialog.textContent).not.toContain("쓸 수 있는 업무");
    expect(dialog.textContent).not.toContain("자료 내보내기");
  });
});
