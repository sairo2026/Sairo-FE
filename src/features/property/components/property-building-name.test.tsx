// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  buildMockProperty,
  getMockPropertyState,
  resetMockPropertyState,
  setMockBuildingNameEnabled,
  setMockPropertyState,
} from "@/mocks/handlers/property";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { PropertyDetailScreen } from "./property-detail-screen";
import { PropertyCreateScreen, PropertyEditScreen } from "./property-form-screen";
import { PropertyListScreen } from "./property-list-screen";

const navigation = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => navigation,
  usePathname: () => "/properties",
}));

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  server.resetHandlers();
  resetMockPropertyState();
});

afterAll(() => stopServer());

const FIELD = "건물명 (선택)";

function seedProperty(buildingName: string | null) {
  setMockBuildingNameEnabled(true);
  setMockPropertyState({
    properties: [buildMockProperty({ propertyId: 501, name: "합성 매물", buildingName })],
  });
}

function captureBodies(method: "post" | "patch", path: string) {
  const bodies: Array<Record<string, unknown>> = [];
  server.use(
    http[method](path, async ({ request }) => {
      bodies.push((await request.clone().json()) as Record<string, unknown>);
      return undefined;
    }),
  );
  return bodies;
}

describe("건물명", () => {
  it("목록과 상세에 보이고 비어 있으면 줄표로 표시한다", async () => {
    seedProperty("행복타워");
    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    expect(await screen.findByRole("columnheader", { name: "건물명" })).toBeTruthy();
    expect(screen.getByText("행복타워")).toBeTruthy();
    expect(screen.getByPlaceholderText(/건물명/)).toBeTruthy();
    cleanup();

    renderOffice(<PropertyDetailScreen propertyId={501} />, { role: "OWNER" });
    expect(await screen.findByText("건물명")).toBeTruthy();
    expect(screen.getByText("행복타워")).toBeTruthy();
  });

  it("수정 화면에서 바꾸고, 비우면 지운다", async () => {
    seedProperty("행복타워");
    const bodies = captureBodies("patch", "/api/properties/501");
    const user = userEvent.setup();
    renderOffice(<PropertyEditScreen propertyId={501} />, { role: "OWNER" });
    const field = await screen.findByLabelText(FIELD);
    expect((field as HTMLInputElement).value).toBe("행복타워");
    await user.clear(field);
    await user.click(screen.getByRole("button", { name: "저장" }));
    await waitFor(() => expect(navigation.push).toHaveBeenCalledWith("/properties/501"));
    expect(bodies.map((body) => body.buildingName)).toEqual([null]);
    expect(getMockPropertyState().properties[0]?.buildingName).toBeNull();
  });

  it("등록 화면은 목록 응답으로 확인한 뒤 입력란을 보이고 함께 보낸다", async () => {
    seedProperty(null);
    const bodies = captureBodies("post", "/api/properties");
    const user = userEvent.setup();
    renderOffice(<PropertyCreateScreen />, { role: "OWNER" });
    await user.type(await screen.findByLabelText(FIELD), " 행복타워 ");
    await user.type(screen.getByLabelText(/^매물명/), "새 매물");
    await screen.findByRole("option", { name: "아파트" });
    await user.selectOptions(screen.getByLabelText(/^건물 카테고리/), "6");
    await user.click(screen.getByRole("button", { name: "임시저장" }));
    await waitFor(() => expect(navigation.push).toHaveBeenCalled());
    expect(bodies.map((body) => body.buildingName)).toEqual(["행복타워"]);
  });

  it("이 항목을 모르는 서버에서는 입력란과 열을 두지 않고 요청에도 넣지 않는다", async () => {
    const bodies = captureBodies("patch", "/api/properties/501");
    const user = userEvent.setup();
    renderOffice(<PropertyEditScreen propertyId={501} />, { role: "OWNER" });
    const save = await screen.findByRole("button", { name: "저장" });
    expect(screen.queryByLabelText(FIELD)).toBeNull();
    await user.click(save);
    await waitFor(() => expect(navigation.push).toHaveBeenCalledWith("/properties/501"));
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).not.toHaveProperty("buildingName");
    cleanup();

    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    await screen.findByRole("link", { name: "국민대 앞 아파트" });
    expect(screen.queryByRole("columnheader", { name: "건물명" })).toBeNull();
  });
});
