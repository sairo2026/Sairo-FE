// @vitest-environment jsdom
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { resetMockOfficeExtraState, setMockOfficeExtra } from "@/mocks/handlers/office-extra";
import { resetMockPropertyState } from "@/mocks/handlers/property";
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
  resetMockOfficeExtraState();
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
    setMockOfficeExtra({ deletionEffectsEnabled: true });
    const { user, dialog } = await openRemoval(502);
    expect(await within(dialog).findByText(/되돌릴 수 없습니다/)).not.toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "영구 삭제" }));
    const result = await screen.findByRole("dialog", { name: "매물을 영구 삭제했습니다." });
    await user.click(within(result).getByRole("button", { name: "확인" }));
    expect(navigation.push).toHaveBeenCalledWith("/properties");
  });

  it("등록한 매물은 보관된다고 알리고 보관 결과를 보여준다", async () => {
    setMockOfficeExtra({ deletionEffectsEnabled: true });
    const { user, dialog } = await openRemoval(501);
    expect(await within(dialog).findByText(/보관됩니다. 보관함에서/)).not.toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "보관" }));
    expect(
      await screen.findByRole("dialog", { name: "매물 보관이 완료되었습니다." }),
    ).not.toBeNull();
  });
});
