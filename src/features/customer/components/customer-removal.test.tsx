// @vitest-environment jsdom
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { mockErrors } from "@/mocks/error-responses";
import { getMockCustomerState, resetMockCustomerState } from "@/mocks/handlers/customer";
import { resetMockPropertyState } from "@/mocks/handlers/property";
import { resetMockWorkFeatures, setMockWorkFeatures } from "@/mocks/handlers/work-features";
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
  resetMockWorkFeatures();
  navigation.push.mockClear();
});

afterAll(() => stopServer());

describe("고객 삭제·보관 전 안내", () => {
  it("보관될 고객은 남는 기록을 보여주고 보관한 뒤 결과를 알린다", async () => {
    setMockWorkFeatures({ deletionEffects: true });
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

  it("보관한 뒤 복원할 수 없으면 서버가 알린 이유만 보여 주고 복원 방법은 안내하지 않는다", async () => {
    setMockWorkFeatures({ deletionEffects: true });
    server.use(
      http.get("/api/deletion-effects/customers/301", () =>
        HttpResponse.json({
          effect: "ARCHIVE",
          restorable: false,
          message: "보관한 뒤 복원할 수 없습니다.",
          blockedBy: [],
          links: [],
        }),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    await user.click(await screen.findByRole("button", { name: "보관" }));
    const dialog = within(screen.getByRole("dialog"));
    expect(await dialog.findByText("보관한 뒤 복원할 수 없습니다.")).not.toBeNull();
    expect(dialog.queryByText(/‘복원’을 눌러/)).toBeNull();
    expect(dialog.getByRole("button", { name: "보관" })).toHaveProperty("disabled", false);
  });

  it("막는 기록 목록이 비어 있으면 이유만 보여 주고 처리할 수 없다", async () => {
    setMockWorkFeatures({ deletionEffects: true });
    server.use(
      http.get("/api/deletion-effects/customers/301", () =>
        HttpResponse.json({
          effect: "BLOCKED",
          restorable: false,
          message: "다른 연결된 기록이 있어 처리할 수 없습니다.",
          blockedBy: [],
          links: [],
        }),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    await user.click(await screen.findByRole("button", { name: "보관" }));
    const dialog = within(screen.getByRole("dialog"));
    expect(await dialog.findByText("다른 연결된 기록이 있어 처리할 수 없습니다.")).not.toBeNull();
    expect(dialog.queryByText("먼저 정리할 기록")).toBeNull();
    expect(dialog.getByRole("button", { name: "보관" })).toHaveProperty("disabled", true);
  });

  function archiveCustomer() {
    const customer = getMockCustomerState().customers.find((item) => item.customerId === 301);
    Object.assign(customer ?? {}, { deletedAt: "2027-01-02T09:00:00+09:00", status: "ARCHIVED" });
  }

  it.each(["복원 가능", "조회 실패"])(
    "복원할 수 없던 고객을 다시 읽어 %s이면 복원 단추를 다시 켠다",
    async (next) => {
      setMockWorkFeatures({ deletionEffects: true });
      archiveCustomer();
      let isFirst = true;
      server.use(
        http.get("/api/deletion-effects/customers/301", () => {
          if (!isFirst && next === "조회 실패") return new HttpResponse(null, { status: 503 });
          return HttpResponse.json({
            effect: "ALREADY_ARCHIVED",
            restorable: !isFirst,
            message: "이미 보관된 기록입니다.",
          });
        }),
      );
      const { queryClient } = renderOffice(<CustomerDetailScreen customerId={301} />, {
        role: "AGENT",
      });
      expect(await screen.findByText("이미 보관된 기록입니다.")).not.toBeNull();
      const restore = screen.getByRole("button", { name: "복원" });
      expect(restore).toHaveProperty("disabled", true);
      isFirst = false;
      await act(() => queryClient.refetchQueries({ queryKey: ["deletion-effect"] }));
      await waitFor(() => expect(restore).toHaveProperty("disabled", false));
      expect(screen.queryByText("이미 보관된 기록입니다.")).toBeNull();
    },
  );

  it("영구 삭제는 되돌릴 수 없다고 알리고 결과를 다시 확인해 보여준다", async () => {
    setMockWorkFeatures({ deletionEffects: true });
    const user = userEvent.setup();
    renderOffice(<CustomerDetailScreen customerId={302} />, { role: "AGENT" });
    await user.click(await screen.findByRole("button", { name: "오입력 삭제" }));
    const dialog = screen.getByRole("dialog");
    await user.click(await within(dialog).findByRole("button", { name: "영구 삭제" }));
    expect(await screen.findByRole("dialog", { name: "고객을 영구 삭제했습니다." })).not.toBeNull();
    expect(getMockCustomerState().customers.some((item) => item.customerId === 302)).toBe(false);
  });

  it("안내한 결과를 함께 보내고, 결과가 달라졌으면 새 안내를 보여 줄 뿐 다시 보내지 않는다", async () => {
    setMockWorkFeatures({ deletionEffects: true });
    const sent: (string | null)[] = [];
    let effect = "ARCHIVE";
    server.use(
      http.get("/api/deletion-effects/customers/301", () =>
        HttpResponse.json({ effect, message: effect === "DELETE" ? "지우면 끝" : "보관하면 남음" }),
      ),
      http.delete("/api/customers/301", ({ request }) => {
        sent.push(new URL(request.url).searchParams.get("expectedEffect"));
        if (effect === "DELETE") return new HttpResponse(null, { status: 204 });
        effect = "DELETE";
        return HttpResponse.json(
          { code: "VERSION_CONFLICT", message: "x", traceId: "t", currentEffect: effect },
          { status: 409 },
        );
      }),
    );
    const user = userEvent.setup();
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    await user.click(await screen.findByRole("button", { name: "보관" }));
    const dialog = screen.getByRole("dialog");
    await user.click(await within(dialog).findByRole("button", { name: "보관" }));
    expect(await within(dialog).findByText(/안내를 다시 확인해 주세요/)).not.toBeNull();
    expect(await within(dialog).findByText("지우면 끝")).not.toBeNull();
    expect(within(dialog).queryByText(/다른 사용자가 먼저 수정/)).toBeNull();
    expect(sent).toEqual(["ARCHIVE"]);
    await user.click(within(dialog).getByRole("button", { name: "영구 삭제" }));
    await waitFor(() => expect(sent).toEqual(["ARCHIVE", "DELETE"]));
  });

  it("안내를 읽지 못하면 처음이든 충돌 뒤든 누를 수 없고, 다시 확인한 뒤에만 보낸다", async () => {
    setMockWorkFeatures({ deletionEffects: true });
    const reads = ["fail", "ARCHIVE", "fail", "DELETE"];
    const sent: (string | null)[] = [];
    server.use(
      http.get("/api/deletion-effects/customers/301", () => {
        const next = reads.shift();
        return next === "fail"
          ? mockErrors.server()
          : HttpResponse.json({ effect: next, message: `결과 ${next}` });
      }),
      http.delete("/api/customers/301", ({ request }) => {
        sent.push(new URL(request.url).searchParams.get("expectedEffect"));
        return HttpResponse.json(
          { code: "VERSION_CONFLICT", message: "x", traceId: "t", currentEffect: "DELETE" },
          { status: 409 },
        );
      }),
    );
    const user = userEvent.setup();
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    await user.click(await screen.findByRole("button", { name: "보관" }));
    const dialog = screen.getByRole("dialog");
    const expectBlocked = async () => {
      const recheck = await within(dialog).findByRole("button", { name: "다시 확인" });
      const send = within(dialog).getByRole("button", { name: "보관" });
      expect(send.getAttribute("aria-disabled")).toBe("true");
      const before = sent.length;
      await user.click(send);
      expect(sent).toHaveLength(before);
      await user.click(recheck);
    };
    await expectBlocked();
    await within(dialog).findByText("결과 ARCHIVE");
    await user.click(within(dialog).getByRole("button", { name: "보관" }));
    await expectBlocked();
    expect(sent).toEqual(["ARCHIVE"]);
    await within(dialog).findByText("결과 DELETE");
    await user.click(within(dialog).getByRole("button", { name: "영구 삭제" }));
    await waitFor(() => expect(sent).toEqual(["ARCHIVE", "DELETE"]));
  });

  it("서버가 막힌다고 하면 이유를 보여주고 단추를 끈다", async () => {
    setMockWorkFeatures({ deletionEffects: true });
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

  it("제공하지 않는 서버에는 묻지 않고 기존 안내를 쓴다", async () => {
    let asked = 0;
    let search: string | undefined;
    server.use(
      http.delete("/api/customers/301", ({ request }) => {
        search = new URL(request.url).search;
        return new HttpResponse(null, { status: 204 });
      }),
      http.get("/api/deletion-effects/customers/301", () => {
        asked += 1;
        return mockErrors.notFound();
      }),
    );
    const user = userEvent.setup();
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    await user.click(await screen.findByRole("button", { name: "보관" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/삭제하지 않고 보관합니다/)).not.toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "보관" }));
    await waitFor(() => expect(navigation.push).toHaveBeenCalledWith("/customers"));
    expect(asked).toBe(0);
    expect(search).toBe("");
  });

  it("제공하는 서버의 404는 이미 삭제됐거나 볼 수 없는 기록으로 알리고 단추를 끈다", async () => {
    setMockWorkFeatures({ deletionEffects: true });
    server.use(http.get("/api/deletion-effects/customers/301", () => mockErrors.notFound()));
    const user = userEvent.setup();
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    await user.click(await screen.findByRole("button", { name: "보관" }));
    const dialog = screen.getByRole("dialog");
    expect(await within(dialog).findByText(/이미 삭제됐거나 볼 수 없는 기록/)).not.toBeNull();
    expect(within(dialog).getByRole("button", { name: "보관" }).getAttribute("aria-disabled")).toBe(
      "true",
    );
  });
});
