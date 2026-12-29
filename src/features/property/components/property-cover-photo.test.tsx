// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mockErrors } from "@/mocks/error-responses";
import {
  buildMockProperty,
  getMockPropertyState,
  resetMockPropertyState,
  setMockPropertyGroupsEnabled,
  setMockPropertyState,
} from "@/mocks/handlers/property";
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

/** 거실, 주방, 욕실 사진의 정렬 순서를 정한다. */
function seedPhotos(sortOrders: readonly number[]) {
  setMockPropertyState({
    properties: [
      buildMockProperty({
        propertyId: 501,
        name: "사진 매물",
        photos: ["거실", "주방", "욕실"].map((description, index) => ({
          photoId: 9001 + index,
          objectKey: `properties/501/photo${index + 1}.jpg`,
          description,
          sortOrder: sortOrders[index] ?? index + 1,
          url: `https://storage.example.com/signed/photo${index + 1}.jpg`,
          urlExpiresAt: "2026-11-10T09:10:00+09:00",
        })),
      }),
    ],
  });
}

beforeEach(() => {
  setMockPropertyGroupsEnabled(true);
  seedPhotos([1, 2, 3]);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  server.resetHandlers();
  resetMockPropertyState();
});

afterAll(() => stopServer());

type Write = { photoId: string; version: string | null; body: unknown };

function captureWrites(failAt?: number) {
  const writes: Write[] = [];
  server.use(
    http.patch("/api/properties/501/photos/:photoId", async ({ params, request }) => {
      writes.push({
        photoId: String(params.photoId),
        version: request.headers.get("If-Match"),
        body: await request.clone().json(),
      });
      return writes.length === failAt ? mockErrors.server() : undefined;
    }),
  );
  return writes;
}

const orders = () =>
  getMockPropertyState().properties[0]?.photos.map((photo) => [photo.photoId, photo.sortOrder]);

describe("대표 사진 지정", () => {
  it("고른 사진과 지금 대표의 순서를 바꾸고, 바뀐 버전으로 매물을 이어서 저장한다", async () => {
    const writes = captureWrites();
    const user = userEvent.setup();
    renderOffice(<PropertyEditScreen propertyId={501} />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "욕실 대표 사진으로 지정" }));
    expect(await screen.findByRole("button", { name: "거실 대표 사진으로 지정" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "욕실 대표 사진으로 지정" })).toBeNull();
    expect(writes).toEqual([
      { photoId: "9003", version: "1", body: { sortOrder: 1 } },
      { photoId: "9001", version: "2", body: { sortOrder: 3 } },
    ]);
    expect(orders()).toEqual([
      [9001, 3],
      [9002, 2],
      [9003, 1],
    ]);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "저장" }).hasAttribute("disabled")).toBe(false),
    );
    expect(screen.queryByText(/매물 버전이 변경되었습니다/)).toBeNull();
    expect(getMockPropertyState().properties[0]?.version).toBe(3);

    const versions: Array<string | null> = [];
    server.use(
      http.patch("/api/properties/501", ({ request }) => {
        versions.push(request.headers.get("If-Match"));
        return undefined;
      }),
    );
    await user.type(screen.getByLabelText(/^매물명/), " 수정");
    await user.click(screen.getByRole("button", { name: "저장" }));
    await waitFor(() => expect(navigation.push).toHaveBeenCalledWith("/properties/501"));
    expect(versions).toEqual(["3"]);
    const [saved] = getMockPropertyState().properties;
    expect([saved?.name, saved?.version]).toEqual(["사진 매물 수정", 4]);
    expect(orders()).toEqual([
      [9001, 3],
      [9002, 2],
      [9003, 1],
    ]);
  });

  it("맨 앞 순서가 여럿일 때 중간에 끊겨도 고르지 않은 사진이 대표가 되지 않는다", async () => {
    seedPhotos([1, 1, 5]);
    const writes = captureWrites(3);
    const user = userEvent.setup();
    renderOffice(<PropertyEditScreen propertyId={501} />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "욕실 대표 사진으로 지정" }));
    expect(await screen.findByText(/대표 사진을 바꾸다가 멈췄습니다/)).toBeTruthy();
    expect(writes.map((write) => write.photoId)).toEqual(["9003", "9002", "9001"]);
    expect(orders()).toEqual([
      [9001, 1],
      [9002, 5],
      [9003, 1],
    ]);
    await user.click(screen.getByRole("button", { name: "사진 목록 다시 조회" }));
    // 지금 대표인 거실만 지정 단추가 없다.
    expect(await screen.findByRole("button", { name: "주방 대표 사진으로 지정" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "욕실 대표 사진으로 지정" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "거실 대표 사진으로 지정" })).toBeNull();
  });

  it("두 번째 저장이 끊기면 대표를 그대로 두고 목록을 다시 확인하게 한다", async () => {
    captureWrites(2);
    const user = userEvent.setup();
    renderOffice(<PropertyEditScreen propertyId={501} />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "욕실 대표 사진으로 지정" }));
    expect(await screen.findByText(/대표 사진을 바꾸다가 멈췄습니다/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "사진 목록 다시 조회" })).toBeTruthy();
    expect(orders()).toEqual([
      [9001, 1],
      [9002, 2],
      [9003, 1],
    ]);
  });

  it("저장하지 않은 사진 설명이 있으면 먼저 저장하거나 취소하게 한다", async () => {
    const user = userEvent.setup();
    renderOffice(<PropertyEditScreen propertyId={501} />, { role: "OWNER" });
    const choose = await screen.findByRole("button", { name: "욕실 대표 사진으로 지정" });
    await user.type(screen.getByDisplayValue("거실"), " 변경");
    expect(choose.hasAttribute("disabled")).toBe(true);
  });

  it("대표 사진이 없는 서버에서는 지금 화면 그대로다", async () => {
    setMockPropertyGroupsEnabled(false);
    renderOffice(<PropertyEditScreen propertyId={501} />, { role: "OWNER" });
    expect(await screen.findAllByRole("button", { name: "설명·순서 저장" })).toHaveLength(3);
    expect(screen.queryByText("대표 사진")).toBeNull();
    expect(screen.queryByRole("button", { name: /대표 사진으로 지정/ })).toBeNull();
  });
});
