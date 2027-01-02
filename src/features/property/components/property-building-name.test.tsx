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

/** 목록에서 그 매물 줄의 해당 열에 보이는 글 */
function listCell(propertyName: string, header: string) {
  const headers = screen.getAllByRole("columnheader").map((item) => item.textContent);
  const row = screen.getByRole("link", { name: propertyName }).closest("tr");
  return row?.cells[headers.indexOf(header)]?.textContent;
}

describe("건물명", () => {
  it("목록과 상세에 보이고, 비어 있으면 목록은 줄표, 상세는 미입력으로 표시한다", async () => {
    seedProperty("행복타워");
    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    expect(await screen.findByRole("columnheader", { name: "건물명" })).toBeTruthy();
    expect(screen.getByText("행복타워")).toBeTruthy();
    expect(listCell("합성 매물", "건물명")).toBe("행복타워");
    expect(screen.getByPlaceholderText("매물·건물·주소·고객")).toBeTruthy();
    cleanup();

    renderOffice(<PropertyDetailScreen propertyId={501} />, { role: "OWNER" });
    expect(await screen.findByText("건물명")).toBeTruthy();
    expect(screen.getByText("행복타워")).toBeTruthy();
    cleanup();

    seedProperty(null);
    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    await screen.findByRole("link", { name: "합성 매물" });
    expect(listCell("합성 매물", "건물명")).toBe("-");
    cleanup();

    renderOffice(<PropertyDetailScreen propertyId={501} />, { role: "OWNER" });
    const term = await screen.findByText("건물명");
    expect(term.nextElementSibling?.textContent).toBe("미입력");
  });

  it("건물명으로 검색하면 건물명이 맞는 매물만 남는다", async () => {
    setMockPropertyState({
      properties: [
        buildMockProperty({ propertyId: 501, name: "합성 매물 가", buildingName: "행복타워" }),
        buildMockProperty({ propertyId: 502, name: "합성 매물 나", buildingName: "푸른빌딩" }),
        buildMockProperty({ propertyId: 503, name: "합성 매물 다", buildingName: null }),
      ],
    });
    const user = userEvent.setup();
    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    await screen.findByRole("link", { name: "합성 매물 나" });
    await user.type(screen.getByRole("searchbox", { name: "매물 검색" }), "행복타워");
    await user.click(screen.getByRole("button", { name: "검색" }));
    await waitFor(() => expect(screen.queryByRole("link", { name: "합성 매물 나" })).toBeNull());
    expect(await screen.findByRole("link", { name: "합성 매물 가" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "합성 매물 나" })).toBeNull();
    expect(screen.queryByRole("link", { name: "합성 매물 다" })).toBeNull();
    expect(listCell("합성 매물 가", "건물명")).toBe("행복타워");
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
