// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { getMockCustomerState, resetMockCustomerState } from "@/mocks/handlers/customer";
import { resetMockOfficeExtraState, setMockOfficeExtra } from "@/mocks/handlers/office-extra";
import { resetMockPropertyState } from "@/mocks/handlers/property";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { CustomerDetailScreen } from "./customer-detail-screen";

const navigation = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navigation.push, replace: navigation.replace }),
  usePathname: () => "/customers/301",
}));

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockCustomerState();
  resetMockPropertyState();
  resetMockOfficeExtraState();
  navigation.push.mockClear();
});

afterAll(() => stopServer());

describe("고객 삭제·보관 전 안내", () => {
  it("보관될 고객은 남는 기록을 보여주고 보관한 뒤 결과를 알린다", async () => {
    setMockOfficeExtra({ deletionEffectsEnabled: true });
    const user = userEvent.setup();
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    await user.click(await screen.findByRole("button", { name: "보관" }));
    const dialog = screen.getByRole("dialog");
    expect(await within(dialog).findByText(/연결된 기록이 있어 보관됩니다/)).not.toBeNull();
    expect(within(dialog).getByText("상담 기록 100건 이상")).not.toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "보관" }));
    const result = await screen.findByRole("dialog", { name: "고객을 보관했습니다." });
    expect(navigation.push).not.toHaveBeenCalled();
    await user.click(within(result).getByRole("button", { name: "확인" }));
    await waitFor(() => expect(navigation.push).toHaveBeenCalledWith("/customers"));
  });

  it("영구 삭제는 되돌릴 수 없다고 알리고 결과를 다시 확인해 보여준다", async () => {
    setMockOfficeExtra({ deletionEffectsEnabled: true });
    const user = userEvent.setup();
    renderOffice(<CustomerDetailScreen customerId={302} />, { role: "AGENT" });
    await user.click(await screen.findByRole("button", { name: "오입력 삭제" }));
    const dialog = screen.getByRole("dialog");
    await user.click(await within(dialog).findByRole("button", { name: "영구 삭제" }));
    expect(await screen.findByRole("dialog", { name: "고객을 영구 삭제했습니다." })).not.toBeNull();
    expect(getMockCustomerState().customers.some((item) => item.customerId === 302)).toBe(false);
  });

  it("서버가 막힌다고 하면 이유를 보여주고 단추를 끈다", async () => {
    server.use(
      http.get("/api/deletion-effects/customers/301", () =>
        HttpResponse.json({
          effect: "BLOCKED",
          version: 1,
          restorable: false,
          message: "먼저 정리해야 할 기록이 있습니다.",
          blockedBy: [
            { type: "COORDINATION", label: "진행 중인 방문 조율", count: 2, more: false },
          ],
          links: [],
        }),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    await user.click(await screen.findByRole("button", { name: "보관" }));
    const dialog = screen.getByRole("dialog");
    expect(await within(dialog).findByText("진행 중인 방문 조율 2건")).not.toBeNull();
    expect(within(dialog).getByRole("button", { name: "보관" }).getAttribute("aria-disabled")).toBe(
      "true",
    );
  });
});
