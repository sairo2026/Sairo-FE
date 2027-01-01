// @vitest-environment jsdom
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mockErrors } from "@/mocks/error-responses";
import {
  buildMockProperty,
  resetMockPropertyState,
  setMockPropertyGroupsEnabled,
  setMockPropertyState,
} from "@/mocks/handlers/property";
import { mockBuildingProperties } from "@/mocks/handlers/property-buildings";
import { server, startMockServer } from "@/mocks/server";
import {
  confirmSessionPrincipalInTab,
  resetConfirmedSessionPrincipalsForTest,
} from "@/shared/session/session-principal";
import { trackHistoryReplace, visitTestUrl } from "@/shared/testing/navigation-search";
import { renderOffice } from "@/shared/testing/office-render";
import { refreshPropertyQueries } from "../hooks/property-queries";
import { BuildingListRoute } from "./building-list-screen";
import { PropertyBuildingScreen } from "./property-building-screen";
import { PropertyDetailScreen } from "./property-detail-screen";

vi.mock("next/navigation", async () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/properties/buildings",
  useSearchParams: (await import("@/shared/testing/navigation-search")).useTestSearchParams,
}));

const LIST_URL = "/api/property-buildings/slice";
const UNITS_URL = "/api/property-buildings/units";
const PAGE = "/properties/buildings";

let stopServer: () => void;
let stopTracking: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

beforeEach(() => {
  visitTestUrl(PAGE);
  stopTracking = trackHistoryReplace();
  confirmSessionPrincipalInTab("member", { userId: 7, officeId: 12 });
  setMockPropertyGroupsEnabled(true);
  setMockPropertyState({ properties: mockBuildingProperties() });
});

afterEach(() => {
  cleanup();
  stopTracking();
  server.resetHandlers();
  resetMockPropertyState();
  resetConfirmedSessionPrincipalsForTest();
});

afterAll(() => stopServer());

const unitLinks = () =>
  within(screen.getByRole("list", { name: "호실 목록" }))
    .getAllByRole("link", { name: /호$/ })
    .map((link) => [link.textContent, link.getAttribute("href")]);

const DONG_101_LINKS = [
  ["101동 1201호", "/properties/8101"],
  ["101동 1203호", "/properties/8102"],
];

const withoutDong102 = () => mockBuildingProperties().filter((item) => item.propertyId !== 8103);

const isPressed = (name: string) =>
  screen.getByRole("button", { name }).getAttribute("aria-pressed") === "true";

/** 102동을 고르는 사이 그 동의 매물이 사라져 동 구분이 풀린 화면을 만든다. */
async function openGoneDong() {
  const user = userEvent.setup();
  const { queryClient } = renderOffice(<BuildingListRoute />, { role: "OWNER" });
  await user.click(await screen.findByRole("button", { name: /합성아파트 3건/ }));
  const choice = await screen.findByRole("button", { name: "102동 1건" });
  setMockPropertyState({ properties: withoutDong102() });
  await user.click(choice);
  await waitFor(() => expect(unitLinks()).toEqual(DONG_101_LINKS));
  return { user, queryClient };
}

describe("건물별 매물", () => {
  it("건물을 고르면 동·호 순서로 호실을 보여 주고 고른 동만 볼 수 있다", async () => {
    const user = userEvent.setup();
    renderOffice(<BuildingListRoute />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: /합성아파트 3건/ }));
    expect(
      await screen.findByRole("heading", { name: "서울특별시 마포구 월드컵북로 1 합성아파트" }),
    ).toBeTruthy();
    expect(unitLinks()).toEqual([
      ["101동 1201호", "/properties/8101"],
      ["101동 1203호", "/properties/8102"],
      ["102동 301호", "/properties/8103"],
    ]);
    expect(screen.getByText("전세 3억원")).toBeTruthy();
    expect(screen.getByText(/전용면적 미입력/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "김소유님께 전화" })).toBeTruthy();

    const dongs: unknown[] = [];
    server.use(
      http.post(UNITS_URL, async ({ request }) => {
        dongs.push(((await request.clone().json()) as { dong: unknown }).dong);
        return undefined;
      }),
    );
    await user.click(screen.getByRole("button", { name: "102동 1건" }));
    await waitFor(() => expect(unitLinks()).toEqual([["102동 301호", "/properties/8103"]]));
    expect(dongs).toEqual(["102"]);
    expect(screen.getByRole("button", { name: "동 구분 없이" })).toBeTruthy();
  });

  it("고른 동의 매물이 모두 사라지면 동 구분을 풀고 남은 호실을 보여 준다", async () => {
    const user = userEvent.setup();
    renderOffice(<BuildingListRoute />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: /합성아파트 3건/ }));
    const choice = await screen.findByRole("button", { name: "102동 1건" });
    setMockPropertyState({
      properties: mockBuildingProperties().filter((item) => item.propertyId !== 8103),
    });
    await user.click(choice);
    await waitFor(() =>
      expect(unitLinks()).toEqual([
        ["101동 1201호", "/properties/8101"],
        ["101동 1203호", "/properties/8102"],
      ]),
    );
    expect(screen.queryByRole("group", { name: "동 선택" })).toBeNull();
    expect(screen.queryByText("보여 줄 매물이 없습니다.")).toBeNull();
  });

  it("사라졌던 동에 매물이 다시 등록되면 그 동을 다시 고를 수 있다", async () => {
    const { user, queryClient } = await openGoneDong();
    setMockPropertyState({ properties: mockBuildingProperties() });
    await act(() => refreshPropertyQueries(queryClient));

    await user.click(await screen.findByRole("button", { name: "102동 1건" }));
    await waitFor(() => expect(unitLinks()).toEqual([["102동 301호", "/properties/8103"]]));
    expect(isPressed("102동 1건")).toBe(true);
    expect(isPressed("동 구분 없이")).toBe(false);
  });

  it("다시 고른 동을 불러오지 못해도 선택을 유지하고, 다시 시도하면 그 동을 보여 준다", async () => {
    const { user, queryClient } = await openGoneDong();
    setMockPropertyState({ properties: mockBuildingProperties() });
    await act(() => refreshPropertyQueries(queryClient));

    const choice = await screen.findByRole("button", { name: "102동 1건" });
    server.use(http.post(UNITS_URL, () => mockErrors.server(), { once: true }));
    await user.click(choice);
    await user.click(await screen.findByRole("button", { name: "다시 시도" }));
    await waitFor(() => expect(unitLinks()).toEqual([["102동 301호", "/properties/8103"]]));
    expect(isPressed("102동 1건")).toBe(true);
  });

  it("보던 동을 새로 읽지 못하면 선택을 유지하고, 사라진 것을 확인한 뒤에만 푼다", async () => {
    const user = userEvent.setup();
    const { queryClient } = renderOffice(<BuildingListRoute />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: /합성아파트 3건/ }));
    await user.click(await screen.findByRole("button", { name: "102동 1건" }));
    await waitFor(() => expect(unitLinks()).toEqual([["102동 301호", "/properties/8103"]]));

    setMockPropertyState({ properties: withoutDong102() });
    server.use(http.post(UNITS_URL, () => mockErrors.server(), { once: true }));
    await act(() => refreshPropertyQueries(queryClient));
    expect(await screen.findByText(/최신 내용을 불러오지 못했습니다/)).toBeTruthy();
    expect(unitLinks()).toEqual([["102동 301호", "/properties/8103"]]);
    expect(isPressed("102동 1건")).toBe(true);

    await user.click(screen.getByRole("button", { name: "다시 불러오기" }));
    await waitFor(() => expect(unitLinks()).toEqual(DONG_101_LINKS));
  });

  it("주소를 주소창에 남기지 않고 뒤로 가면 건물 목록, 다시 오면 보던 건물을 되살린다", async () => {
    const user = userEvent.setup();
    renderOffice(<BuildingListRoute />, { role: "OWNER" });
    const before = window.history.length;
    await user.click(await screen.findByRole("button", { name: /합성아파트/ }));
    await screen.findByRole("list", { name: "호실 목록" });
    expect(window.history.length).toBe(before + 1);
    const opened = window.location.pathname + window.location.search;
    expect(opened).toMatch(/^\/properties\/buildings\?v=\w+$/);

    act(() => visitTestUrl(PAGE));
    expect(await screen.findByRole("heading", { name: "건물별 매물" })).toBeTruthy();
    act(() => visitTestUrl(opened));
    expect(await screen.findByRole("list", { name: "호실 목록" })).toBeTruthy();
  });

  it("주소가 있는 매물이 없으면 안내한다", async () => {
    setMockPropertyState({ properties: [] });
    renderOffice(<BuildingListRoute />, { role: "OWNER" });
    expect(await screen.findByText("주소가 있는 매물이 없습니다.")).toBeTruthy();
  });

  it("이어서 불러오지 못해도 받은 목록을 남기고 다시 시도할 수 있다", async () => {
    setMockPropertyState({
      properties: Array.from({ length: 26 }, (_, index) =>
        buildMockProperty({
          propertyId: 7000 + index,
          name: `합성 ${index}`,
          address: `합성로 ${String(index + 1).padStart(2, "0")}`,
        }),
      ),
    });
    const user = userEvent.setup();
    renderOffice(<BuildingListRoute />, { role: "OWNER" });
    await screen.findByRole("button", { name: /합성로 25/ });
    expect(screen.queryByRole("button", { name: /합성로 26/ })).toBeNull();
    server.use(http.post(LIST_URL, () => mockErrors.server(), { once: true }));
    await user.click(screen.getByRole("button", { name: "건물 더 보기" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("button", { name: /합성로 25/ })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "건물 더 보기" }));
    expect(await screen.findByRole("button", { name: /합성로 26/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "건물 더 보기" })).toBeNull();
  });

  it("권한이 없으면 권한 없음 화면을 보여 준다", async () => {
    server.use(http.post(LIST_URL, () => mockErrors.forbidden()));
    renderOffice(<BuildingListRoute />, { role: "AGENT" });
    expect(await screen.findByText("접근 권한이 없습니다")).toBeTruthy();
  });

  it("건물 묶음이 없는 서버에서는 매물 목록으로 안내한다", async () => {
    setMockPropertyGroupsEnabled(false);
    renderOffice(<BuildingListRoute />, { role: "OWNER" });
    expect(await screen.findByText("건물별 보기를 아직 사용할 수 없습니다.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "매물 목록으로" }).getAttribute("href")).toBe(
      "/properties",
    );
  });
});

describe("같은 건물 호실 이동", () => {
  it("매물 상세에서 앞뒤 호실과 호실 목록으로 옮겨 갈 수 있다", async () => {
    renderOffice(<PropertyDetailScreen propertyId={8102} />, { role: "OWNER" });
    const nav = within(await screen.findByRole("navigation", { name: "같은 건물 호실" }));
    expect(nav.getByText("주소가 같은 매물 3건")).toBeTruthy();
    const links = nav.getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/properties/8101",
      "/properties/8103",
      "/properties/8102/building",
    ]);
    expect(links[0]?.textContent).toContain("101동 1201호");
  });

  it("건물에 이 매물뿐이거나 묶음이 없는 서버면 아무것도 보이지 않는다", async () => {
    const [only] = mockBuildingProperties();
    for (const enabled of [true, false]) {
      setMockPropertyGroupsEnabled(enabled);
      setMockPropertyState({ properties: only ? [only] : [] });
      const answered = vi.fn();
      server.events.on("response:mocked", ({ request }) => {
        if (new URL(request.url).pathname === UNITS_URL) answered();
      });
      renderOffice(<PropertyDetailScreen propertyId={8101} />, { role: "OWNER" });
      await screen.findByRole("heading", { name: "합성아파트 1201호" });
      await waitFor(() => expect(answered).toHaveBeenCalled());
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
      expect(screen.queryByRole("navigation", { name: "같은 건물 호실" })).toBeNull();
      expect(screen.queryByText(/호실을 불러오지 못했습니다/)).toBeNull();
      server.events.removeAllListeners();
      cleanup();
    }
  });

  it("호실을 불러오지 못해도 매물 상세는 그대로 보이고 다시 불러올 수 있다", async () => {
    server.use(http.post(UNITS_URL, () => mockErrors.server(), { once: true }));
    const user = userEvent.setup();
    renderOffice(<PropertyDetailScreen propertyId={8101} />, { role: "OWNER" });
    expect(await screen.findByText("같은 건물의 호실을 불러오지 못했습니다.")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "합성아파트 1201호" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "다시 불러오기" }));
    expect(await screen.findByRole("navigation", { name: "같은 건물 호실" })).toBeTruthy();
  });

  it("호실 목록 화면은 보던 매물을 표시하고 주소가 없으면 입력을 안내한다", async () => {
    renderOffice(<PropertyBuildingScreen propertyId={8103} />, { role: "OWNER" });
    const badge = await screen.findByText("보던 매물");
    expect(badge.closest("li")?.textContent).toContain("102동 301호");
    cleanup();

    setMockPropertyState({
      properties: [buildMockProperty({ propertyId: 501, name: "주소 없는 매물", address: null })],
    });
    renderOffice(<PropertyBuildingScreen propertyId={501} />, { role: "OWNER" });
    expect(await screen.findByText("이 매물에는 주소가 없습니다.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "주소 입력하기" }).getAttribute("href")).toBe(
      "/properties/501/edit",
    );
  });
});
