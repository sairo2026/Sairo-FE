// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  mockPropertyListItems,
  resetMockPropertyState,
  setMockPropertyGroupsEnabled,
  setMockPropertyState,
} from "@/mocks/handlers/property";
import { mockBuildingProperties } from "@/mocks/handlers/property-buildings";
import { resetMockWorkFeatures, setMockWorkFeatures } from "@/mocks/handlers/work-features";
import { server, startMockServer } from "@/mocks/server";
import { mockSliceResponse } from "@/mocks/slice-cursor";
import { renderOffice } from "@/shared/testing/office-render";
import { CoverThumbnail } from "./cover-thumbnail";
import { PropertyListScreen } from "./property-list-screen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/properties",
}));

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  server.events.removeAllListeners();
  server.resetHandlers();
  resetMockPropertyState();
  resetMockWorkFeatures();
});

afterAll(() => stopServer());

// next/image가 브라우저처럼 전체 주소로 바꿔 두므로 화면의 주소를 기준으로 비교한다.
const absolute = (path: string) => new URL(path, window.location.href).href;
const headers = () => screen.getAllByRole("columnheader").map((cell) => cell.textContent);

describe("매물 목록의 면적과 대표 사진", () => {
  it("응답에 새 항목이 없으면 기존 열만 보이고 건물별 보기를 두지 않는다", async () => {
    setMockWorkFeatures(null);
    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    await screen.findByRole("link", { name: "국민대 앞 아파트" });
    expect(headers()).toEqual([
      "선택",
      "매물명",
      "주소",
      "소유자",
      "현재 점유자",
      "거래유형·가격",
      "임대 만기",
      "상태",
      "카테고리",
      "담당자",
    ]);
    expect(screen.queryByRole("link", { name: "건물별 보기" })).toBeNull();
  });

  it("면적과 사진을 목록 응답만으로 보여 주고 사진은 화면에 가까울 때 불러오게 둔다", async () => {
    setMockPropertyGroupsEnabled(true);
    setMockPropertyState({ properties: mockBuildingProperties() });
    const paths: string[] = [];
    server.events.on("request:start", ({ request }) => {
      paths.push(new URL(request.url).pathname);
    });
    renderOffice(<PropertyListScreen />, { role: "AGENT" });
    const first = (await screen.findByRole("link", { name: "합성아파트 1201호" })).closest("tr");
    expect(headers()).toEqual(expect.arrayContaining(["사진", "면적"]));
    const cells = within(first as HTMLElement);
    expect(cells.getByText("전용 59.80㎡")).toBeTruthy();
    expect(cells.getByText("공급 75.20㎡")).toBeTruthy();
    const image = first?.querySelector("img");
    expect(image?.src).toBe(absolute("/api/properties/8101/photos/8201/thumbnail"));
    expect(image?.getAttribute("loading")).toBe("lazy");

    const second = screen.getByRole("link", { name: "합성아파트 1203호" }).closest("tr");
    expect(within(second as HTMLElement).getByText("미입력")).toBeTruthy();
    expect(within(second as HTMLElement).getByText("사진없음")).toBeTruthy();
    expect(screen.getByRole("link", { name: "건물별 보기" }).getAttribute("href")).toBe(
      "/properties/buildings",
    );
    expect(paths.filter((path) => path === "/api/properties/slice")).toHaveLength(1);
    expect(
      paths.filter((path) => /^\/api\/(properties\/\d|property-buildings)/.test(path)),
    ).toEqual([]);
  });

  it("사진을 누를 때만 매물을 읽어 크게 보여 주고 실패하면 다시 불러올 수 있다", async () => {
    setMockPropertyGroupsEnabled(true);
    setMockPropertyState({ properties: mockBuildingProperties() });
    const user = userEvent.setup();
    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    await user.click(
      await screen.findByRole("button", { name: "합성아파트 1201호 대표 사진 확대" }),
    );
    const dialog = within(await screen.findByRole("dialog", { name: "대표 사진" }));
    const enlarged = await dialog.findByAltText<HTMLImageElement>("합성아파트 1201호 대표 사진");
    expect(enlarged.src).toBe(absolute("/api/properties/8101/photos/8201/original"));
    fireEvent.error(enlarged);
    expect(dialog.getByRole("alert").textContent).toContain("사진을 불러오지 못했습니다");
    await user.click(dialog.getByRole("button", { name: "사진 다시 불러오기" }));
    expect(await dialog.findByAltText("합성아파트 1201호 대표 사진")).toBeTruthy();
    await user.click(dialog.getByRole("button", { name: "닫기" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("이름순에서도 얕은 쪽은 번호로, 끝에서 앞으로는 받은 위치로 옮기고 정렬을 바꾸면 처음부터 읽는다", async () => {
    const [template] = mockPropertyListItems();
    const rows = Array.from({ length: 60 }, (_, index) => ({
      ...template,
      propertyId: 7000 + index,
      name: `매물${String(index + 1).padStart(2, "0")}번`,
    }));
    const bodies: Array<{ size: number; page?: number; cursor?: string }> = [];
    server.use(
      // "끝으로"는 쪽 번호로 끝까지 갈 수 없을 때만 보이므로 건수가 상한에 걸린 목록으로 둔다.
      http.post("/api/properties/count", () =>
        HttpResponse.json({ totalElements: 10_000, capped: true, cappedAt: 10_000 }),
      ),
      http.post("/api/properties/slice", async ({ request }) => {
        const body = (await request.json()) as (typeof bodies)[number];
        bodies.push(body);
        return mockSliceResponse(rows, body);
      }),
    );
    const criteria = { sort: "name,asc" };
    const user = userEvent.setup();
    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    await screen.findByRole("link", { name: "매물01번" });
    await user.selectOptions(screen.getByLabelText("정렬"), "name,asc");
    await waitFor(() => expect(bodies.at(-1)).toEqual({ criteria, size: 25, page: 0 }));
    await screen.findByRole("link", { name: "매물01번" });
    await user.click(screen.getByRole("button", { name: "다음" }));
    await screen.findByRole("link", { name: "매물26번" });
    expect(bodies.at(-1)).toEqual({ criteria, size: 25, page: 1 });

    await user.click(screen.getByRole("button", { name: "끝으로" }));
    await screen.findByRole("link", { name: "매물60번" });
    expect(bodies.at(-1)).toEqual({ criteria, size: 25, edge: "LAST" });
    await user.click(screen.getByRole("button", { name: "이전" }));
    await screen.findByRole("link", { name: "매물35번" });
    expect(bodies.at(-1)).toEqual({ criteria, size: 25, cursor: expect.any(String) });

    await user.selectOptions(screen.getByLabelText("정렬"), "name,desc");
    await waitFor(() =>
      expect(bodies.at(-1)).toEqual({ criteria: { sort: "name,desc" }, size: 25, page: 0 }),
    );
  });
});

describe("대표 사진 작은 그림", () => {
  const cover = { photoId: 1, thumbnailUrl: "/api/properties/9/photos/1/thumbnail" };

  it("불러오지 못하면 자리표시를 두고 잠시 뒤 한 번만 다시 불러온다", () => {
    vi.useFakeTimers();
    const { container } = render(
      <CoverThumbnail propertyId={9} name="합성 매물" cover={cover} onOpen={vi.fn()} />,
    );
    const image = () => container.querySelector("img");
    fireEvent.error(image() as HTMLImageElement);
    expect(image()).toBeNull();
    act(() => void vi.advanceTimersByTime(6_000));
    expect(image()?.src).toBe(absolute(cover.thumbnailUrl));
    fireEvent.error(image() as HTMLImageElement);
    act(() => void vi.advanceTimersByTime(60_000));
    expect(image()).toBeNull();
    expect(screen.getByRole("button", { name: "합성 매물 대표 사진 확대" })).toBeTruthy();
  });

  it("작은 그림을 만들 수 없는 사진도 눌러서 크게 볼 수 있다", () => {
    const onOpen = vi.fn();
    const { container } = render(
      <CoverThumbnail
        propertyId={9}
        name="합성 매물"
        cover={{ photoId: 1, thumbnailUrl: null }}
        onOpen={onOpen}
      />,
    );
    expect(container.querySelector("img")).toBeNull();
    fireEvent.click(screen.getByRole("button"));
    expect(onOpen).toHaveBeenCalledWith({ propertyId: 9, photoId: 1, name: "합성 매물" });
  });
});
