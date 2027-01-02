// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { getMockViewPreference, resetMockViewPreferences } from "@/mocks/handlers/view-preferences";
import { resetMockWorkFeatures, setMockWorkFeatures } from "@/mocks/handlers/work-features";
import { startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { MenuSettingsCard } from "./menu-settings-card";

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  cleanup();
  resetMockWorkFeatures();
  resetMockViewPreferences();
});

afterAll(() => stopServer());

describe("메뉴 정리", () => {
  it("기능이 꺼져 있으면 보이지 않는다", async () => {
    setMockWorkFeatures({});
    const { queryClient } = renderOffice(<MenuSettingsCard />, { role: "OWNER" });
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(screen.queryByText("메뉴 정리")).toBeNull();
  });

  it("역할에 보이는 메뉴만 숨길 수 있고 홈은 항상 남는다", async () => {
    setMockWorkFeatures({ viewPreferences: true });
    const user = userEvent.setup();
    renderOffice(<MenuSettingsCard />, { role: "DEPUTY" });
    await user.click(await screen.findByRole("button", { name: "메뉴 설정" }));
    const dialog = screen.getByRole("dialog", { name: "메뉴 설정" });
    expect(within(dialog).getByText(/항상 제자리에 보이는 항목: 홈/)).not.toBeNull();
    expect(within(dialog).queryByRole("checkbox", { name: "계약 관리" })).toBeNull();
    await user.click(within(dialog).getByRole("checkbox", { name: "사용법" }));
    await user.click(within(dialog).getByRole("button", { name: "저장" }));
    await waitFor(() =>
      expect(getMockViewPreference("menu")?.value).toEqual({ hidden: ["help"], order: [] }),
    );
  });
});
