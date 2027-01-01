// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { mockErrors } from "@/mocks/error-responses";
import { resetMockPropertyState } from "@/mocks/handlers/property";
import { resetMockWorkFeatures, setMockWorkFeatures } from "@/mocks/handlers/work-features";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { PropertyDetailScreen } from "./property-detail-screen";

const navigation = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navigation.push, replace: navigation.replace }),
  usePathname: () => "/properties/502",
}));

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockPropertyState();
  resetMockWorkFeatures();
  navigation.push.mockClear();
});

afterAll(() => stopServer());

async function openRemoval(propertyId: number) {
  const user = userEvent.setup();
  renderOffice(<PropertyDetailScreen propertyId={propertyId} />, { role: "OWNER" });
  await user.click(await screen.findByLabelText("더보기"));
  await user.click(await screen.findByRole("button", { name: "매물 보관" }));
  return { user, dialog: screen.getByRole("dialog") };
}

describe("매물 삭제·보관 전 안내", () => {
  it("참조 없는 임시저장은 영구 삭제라고 알리고 삭제됐다고 확정한다", async () => {
    setMockWorkFeatures({ deletionEffects: true });
    const { user, dialog } = await openRemoval(502);
    expect(await within(dialog).findByText(/되돌릴 수 없습니다/)).not.toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "영구 삭제" }));
    const result = await screen.findByRole("dialog", { name: "매물을 영구 삭제했습니다." });
    await user.click(within(result).getByRole("button", { name: "확인" }));
    expect(navigation.push).toHaveBeenCalledWith("/properties");
  });

  it("안내한 결과를 함께 보내고, 결과가 달라졌으면 새 안내를 보여 줄 뿐 다시 보내지 않는다", async () => {
    setMockWorkFeatures({ deletionEffects: true });
    const sent: (string | null)[] = [];
    let effect = "DELETE";
    server.use(
      http.get("/api/deletion-effects/properties/502", () =>
        HttpResponse.json({ effect, message: effect === "DELETE" ? "지우면 끝" : "보관하면 남음" }),
      ),
      http.delete("/api/properties/502", ({ request }) => {
        sent.push(new URL(request.url).searchParams.get("expectedEffect"));
        if (effect === "ARCHIVE") return new HttpResponse(null, { status: 204 });
        effect = "ARCHIVE";
        return HttpResponse.json(
          { code: "VERSION_CONFLICT", message: "x", traceId: "t", currentEffect: effect },
          { status: 409 },
        );
      }),
    );
    const { user, dialog } = await openRemoval(502);
    await user.click(await within(dialog).findByRole("button", { name: "영구 삭제" }));
    expect(await within(dialog).findByText(/안내를 다시 확인해 주세요/)).not.toBeNull();
    expect(await within(dialog).findByText("보관하면 남음")).not.toBeNull();
    expect(within(dialog).queryByText(/다른 사용자가 먼저 수정/)).toBeNull();
    expect(sent).toEqual(["DELETE"]);
    await user.click(within(dialog).getByRole("button", { name: "보관" }));
    await waitFor(() => expect(sent).toEqual(["DELETE", "ARCHIVE"]));
  });

  it("내용이 바뀐 충돌에서도 안내를 다시 읽고, 누르기 전에는 다시 보내지 않는다", async () => {
    setMockWorkFeatures({ deletionEffects: true });
    let reads = 0;
    let sent = 0;
    server.use(
      http.get("/api/deletion-effects/properties/502", () => {
        reads += 1;
        return HttpResponse.json(
          reads === 1
            ? { effect: "DELETE", message: "지우면 끝" }
            : {
                effect: "ARCHIVE",
                message: "보관하면 남음",
                links: [{ type: "TASK", label: "업무", count: 0 }],
              },
        );
      }),
      http.delete("/api/properties/502", () => {
        sent += 1;
        return mockErrors.versionConflict(9);
      }),
    );
    const { user, dialog } = await openRemoval(502);
    await user.click(await within(dialog).findByRole("button", { name: "영구 삭제" }));
    expect(await within(dialog).findByText(/안내를 다시 확인해 주세요/)).not.toBeNull();
    expect(await within(dialog).findByText("보관하면 남음")).not.toBeNull();
    expect(within(dialog).queryByText(/업무 0건/)).toBeNull();
    expect(within(dialog).getByRole("button", { name: "보관" })).not.toBeNull();
    expect(sent).toBe(1);
  });

  it("등록한 매물은 보관된다고 알리고 보관 결과를 보여준다", async () => {
    setMockWorkFeatures({ deletionEffects: true });
    const { user, dialog } = await openRemoval(501);
    expect(await within(dialog).findByText(/보관됩니다. 보관함에서/)).not.toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "보관" }));
    expect(
      await screen.findByRole("dialog", { name: "매물 보관이 완료되었습니다." }),
    ).not.toBeNull();
  });
});
