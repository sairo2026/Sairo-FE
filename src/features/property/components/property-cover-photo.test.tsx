// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildMockProperty,
  bumpMockProperty,
  getMockPropertyState,
  resetMockPropertyState,
  setMockPropertyState,
} from "@/mocks/handlers/property";
import { resetMockWorkFeatures, setMockWorkFeatures } from "@/mocks/handlers/work-features";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { PropertyEditScreen } from "./property-form-screen";

const navigation = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => navigation,
  usePathname: () => "/properties/501/edit",
}));

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

beforeEach(() => {
  setMockPropertyState({
    properties: [
      buildMockProperty({
        propertyId: 501,
        name: "사진 매물",
        photos: ["거실", "주방", "욕실"].map((description, index) => ({
          photoId: 9001 + index,
          objectKey: `properties/501/photo${index + 1}.jpg`,
          description,
          sortOrder: index + 1,
          url: `https://storage.example.com/signed/photo${index + 1}.jpg`,
          urlExpiresAt: "2026-11-10T09:10:00+09:00",
        })),
      }),
    ],
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  server.resetHandlers();
  resetMockPropertyState();
  resetMockWorkFeatures();
});

afterAll(() => stopServer());

type Sent = { version: string | null; body: unknown };

/** 보낸 요청을 모은다. respond가 응답을 돌려주면 그 응답을, 아니면 모의 서버의 처리를 쓴다. */
function captureCover(respond?: (count: number) => Response | undefined) {
  const sent: Sent[] = [];
  server.use(
    http.put("/api/properties/501/cover-photo", async ({ request }) => {
      sent.push({ version: request.headers.get("If-Match"), body: await request.clone().json() });
      return respond?.(sent.length);
    }),
  );
  return sent;
}

const orders = () =>
  getMockPropertyState().properties[0]?.photos.map((photo) => [photo.photoId, photo.sortOrder]);

const CHOOSE = "욕실 대표 사진으로 지정";
const MOVED = [
  [9003, 1],
  [9001, 2],
  [9002, 3],
];

describe("대표 사진 지정", () => {
  it("고른 사진을 한 번에 맨 앞으로 옮기고, 바뀐 버전으로 매물을 이어서 저장한다", async () => {
    const sent = captureCover();
    const user = userEvent.setup();
    renderOffice(<PropertyEditScreen propertyId={501} />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: CHOOSE }));
    expect(await screen.findByRole("button", { name: "거실 대표 사진으로 지정" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: CHOOSE })).toBeNull();
    expect(sent).toEqual([{ version: "1", body: { photoId: 9003 } }]);
    expect(orders()).toEqual(MOVED);
    expect(screen.queryByText(/매물 버전이 변경되었습니다/)).toBeNull();

    const versions: Array<string | null> = [];
    server.use(
      http.patch("/api/properties/501", ({ request }) => {
        versions.push(request.headers.get("If-Match"));
        return undefined;
      }),
    );
    await user.type(screen.getByLabelText(/^매물명/), " 수정");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "저장" }).hasAttribute("disabled")).toBe(false),
    );
    await user.click(screen.getByRole("button", { name: "저장" }));
    await waitFor(() => expect(navigation.push).toHaveBeenCalledWith("/properties/501"));
    expect(versions).toEqual(["2"]);
    const [saved] = getMockPropertyState().properties;
    expect([saved?.name, saved?.version]).toEqual(["사진 매물 수정", 3]);
    expect(orders()).toEqual(MOVED);
  });

  it("응답을 잃으면 저절로 다시 보내지 않고, 다시 누르면 이미 바뀐 결과를 이어받는다", async () => {
    const sent = captureCover((count) => {
      if (count > 1) return undefined;
      // 서버에는 저장됐지만 응답만 끊긴 경우
      const [property] = getMockPropertyState().properties;
      if (property) {
        const [first, second, third] = property.photos;
        const moved = [third, first, second].flatMap((photo) => (photo ? [photo] : []));
        bumpMockProperty(property, {
          photos: moved.map((photo, index) => ({ ...photo, sortOrder: index + 1 })),
        });
      }
      return HttpResponse.error();
    });
    const user = userEvent.setup();
    renderOffice(<PropertyEditScreen propertyId={501} />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: CHOOSE }));
    expect(await screen.findByText(/대표 사진이 바뀌었는지 확인하지 못했습니다/)).toBeTruthy();
    expect(sent).toHaveLength(1);

    await user.click(screen.getByRole("button", { name: CHOOSE }));
    expect(await screen.findByRole("button", { name: "거실 대표 사진으로 지정" })).toBeTruthy();
    expect(sent.map((item) => item.version)).toEqual(["1", "1"]);
    expect(getMockPropertyState().properties[0]?.version).toBe(2);
    expect(screen.queryByText(/확인하지 못했습니다/)).toBeNull();
    expect(screen.queryByText(/매물 버전이 변경되었습니다/)).toBeNull();
  });

  it("다른 사람이 먼저 바꿨으면 상세를 다시 읽어 보여 주고 최신 내용을 불러오게 한다", async () => {
    const user = userEvent.setup();
    renderOffice(<PropertyEditScreen propertyId={501} />, { role: "OWNER" });
    const choose = await screen.findByRole("button", { name: CHOOSE });
    const [property] = getMockPropertyState().properties;
    if (property) {
      bumpMockProperty(property, {
        photos: property.photos.map((photo) =>
          photo.photoId === 9002 ? { ...photo, description: "새 주방" } : photo,
        ),
      });
    }
    await user.click(choose);
    expect(await screen.findByText(/다른 사용자가 먼저 수정했습니다/)).toBeTruthy();
    expect(await screen.findByDisplayValue("새 주방")).toBeTruthy();
    expect(getMockPropertyState().properties[0]?.version).toBe(2);

    await user.click(screen.getByRole("button", { name: "최신 내용 불러오기" }));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "최신 내용 불러오기" })).toBeNull(),
    );
    await user.click(await screen.findByRole("button", { name: CHOOSE }));
    expect(await screen.findByRole("button", { name: "거실 대표 사진으로 지정" })).toBeTruthy();
    expect(orders()).toEqual(MOVED);
  });

  it("저장하지 않은 사진 설명이 있으면 먼저 저장하거나 취소하게 한다", async () => {
    const user = userEvent.setup();
    renderOffice(<PropertyEditScreen propertyId={501} />, { role: "OWNER" });
    const choose = await screen.findByRole("button", { name: "욕실 대표 사진으로 지정" });
    await user.type(screen.getByDisplayValue("거실"), " 변경");
    expect(choose.hasAttribute("disabled")).toBe(true);
  });

  it("기능이 꺼졌거나 없는 서버에서는 지정 단추를 숨긴다", async () => {
    setMockWorkFeatures({ propertyBuildingName: true });
    renderOffice(<PropertyEditScreen propertyId={501} />, { role: "OWNER" });
    expect(await screen.findAllByRole("button", { name: "설명·순서 저장" })).toHaveLength(3);
    expect(screen.queryByText("대표 사진")).toBeNull();
    expect(screen.queryByRole("button", { name: /대표 사진으로 지정/ })).toBeNull();
  });
});
