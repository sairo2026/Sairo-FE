// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  buildMockProperty,
  getMockPropertyState,
  resetMockPropertyState,
  setMockPropertyState,
} from "@/mocks/handlers/property";
import { resetMockWorkFeatures, setMockWorkFeatures } from "@/mocks/handlers/work-features";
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
  resetMockWorkFeatures();
});

afterAll(() => stopServer());

const FIELD = "건물명 (선택)";

function seedProperty(buildingName: string | null) {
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

  it("매물이 하나도 없는 사무소의 첫 등록에서도 입력해 함께 보낸다", async () => {
    setMockPropertyState({ properties: [] });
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
    setMockWorkFeatures(null);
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

  it("기능이 꺼져 있으면 응답에 값이 있어도 입력란을 두지 않고 보내지 않는다", async () => {
    seedProperty("행복타워");
    server.use(
      http.get("/api/work/features", () => HttpResponse.json({ propertyBuildingName: false })),
    );
    const bodies = captureBodies("patch", "/api/properties/501");
    const user = userEvent.setup();
    renderOffice(<PropertyEditScreen propertyId={501} />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "저장" }));
    await waitFor(() => expect(navigation.push).toHaveBeenCalledWith("/properties/501"));
    expect(screen.queryByLabelText(FIELD)).toBeNull();
    expect(bodies[0]).not.toHaveProperty("buildingName");
    expect(getMockPropertyState().properties[0]?.buildingName).toBe("행복타워");
  });
});
