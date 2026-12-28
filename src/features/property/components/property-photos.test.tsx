// @vitest-environment jsdom
import { act, cleanup, fireEvent, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { canAppendPhotoOrder, selectPhotoFiles, validatePhotoFile } from "./photo-section";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { mockErrors } from "@/mocks/error-responses";
import {
  buildMockProperty,
  getMockPropertyState,
  resetMockPropertyState,
  setMockPropertyState,
} from "@/mocks/handlers/property";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { announceSessionChange } from "@/shared/session/session-broadcast";
import { usePhotoUpload } from "./use-photo-upload";
import { PropertyEditScreen } from "./property-form-screen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/properties/501/edit",
}));

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockPropertyState();
});

afterAll(() => stopServer());

function withPhoto() {
  setMockPropertyState({
    properties: [
      buildMockProperty({
        propertyId: 501,
        name: "사진 매물",
        photos: [
          {
            photoId: 9001,
            objectKey: "properties/501/photo1.jpg",
            description: "거실",
            sortOrder: 1,
            url: "https://storage.example.com/signed/photo1.jpg",
            urlExpiresAt: "2026-11-10T09:10:00+09:00",
          },
        ],
      }),
    ],
  });
}

describe("매물 사진 관리", () => {
  it("등록된 사진을 바로 미리보기로 보여준다", async () => {
    withPhoto();
    renderOffice(<PropertyEditScreen propertyId={501} />, { role: "OWNER" });
    expect(await screen.findByAltText("거실")).not.toBeNull();
    expect(screen.getByDisplayValue("거실")).not.toBeNull();
  });

  it("사진을 올리면 목록에 바로 나타난다", async () => {
    withPhoto();
    const user = userEvent.setup();
    renderOffice(<PropertyEditScreen propertyId={501} />, { role: "OWNER" });
    await screen.findByAltText("거실");
    await user.upload(
      screen.getByLabelText("사진 파일 선택"),
      new File(["x"], "주방.png", { type: "image/png" }),
    );
    await waitFor(() => expect(getMockPropertyState().properties[0]?.photos).toHaveLength(2));
    expect(await screen.findAllByLabelText("사진 설명")).toHaveLength(2);
  });

  it("미저장 사진 설명을 매물 저장이나 Enter로 잃지 않는다", async () => {
    withPhoto();
    const user = userEvent.setup();
    renderOffice(<PropertyEditScreen propertyId={501} />, { role: "OWNER" });
    const description = await screen.findByDisplayValue("거실");
    await user.type(description, " 변경{Enter}");
    expect(screen.getByRole("button", { name: "저장" }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByDisplayValue("거실 변경")).toBe(description);
    expect(getMockPropertyState().properties[0]?.version).toBe(1);
    await user.click(screen.getByRole("button", { name: "사진 수정 취소" }));
    expect(screen.getByDisplayValue("거실")).not.toBeNull();
    expect(screen.getByRole("button", { name: "저장" }).hasAttribute("disabled")).toBe(false);
  });

  it("편집 중 사라진 사진의 설명을 확인하고 해당 수정만 취소할 수 있다", async () => {
    withPhoto();
    const user = userEvent.setup();
    renderOffice(<PropertyEditScreen propertyId={501} />, { role: "OWNER" });
    await user.type(await screen.findByDisplayValue("거실"), " 초안");
    setMockPropertyState({
      properties: [buildMockProperty({ propertyId: 501, name: "사진 매물", photos: [] })],
    });
    await user.upload(
      screen.getByLabelText("사진 파일 선택"),
      new File(["x"], "새사진.png", { type: "image/png" }),
    );
    expect(await screen.findByText(/사진 설명 거실 초안/)).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "이 사진의 수정 취소" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "저장" }).hasAttribute("disabled")).toBe(false),
    );
  });

  it("설명과 정렬 순서를 고쳐 저장한다", async () => {
    withPhoto();
    const user = userEvent.setup();
    renderOffice(<PropertyEditScreen propertyId={501} />, { role: "OWNER" });
    const description = await screen.findByDisplayValue("거실");
    await user.clear(description);
    await user.type(description, "넓은 거실");
    const save = screen.getByRole("button", { name: "설명·순서 저장" });
    await user.click(save);
    await waitFor(() =>
      expect(getMockPropertyState().properties[0]?.photos[0]?.description).toBe("넓은 거실"),
    );
  });

  it("설명과 정렬 순서를 저장할 때 현재 매물 버전을 If-Match로 보낸다", async () => {
    withPhoto();
    const sent: Array<string | null> = [];
    server.use(
      http.patch("/api/properties/501/photos/9001", ({ request }) => {
        sent.push(request.headers.get("If-Match"));
        return undefined;
      }),
    );
    const version = getMockPropertyState().properties[0]?.version ?? 0;
    const user = userEvent.setup();
    renderOffice(<PropertyEditScreen propertyId={501} />, { role: "OWNER" });
    const description = await screen.findByDisplayValue("거실");
    await user.clear(description);
    await user.type(description, "밝은 거실");
    await user.click(screen.getByRole("button", { name: "설명·순서 저장" }));
    await waitFor(() => expect(sent).toEqual([String(version)]));
    await waitFor(() => expect(getMockPropertyState().properties[0]?.version).toBe(version + 1));
  });

  it("다른 사용자가 먼저 매물을 바꿨으면 버전 충돌 안내를 보여준다", async () => {
    withPhoto();
    server.use(http.patch("/api/properties/501/photos/9001", () => mockErrors.versionConflict(9)));
    const user = userEvent.setup();
    renderOffice(<PropertyEditScreen propertyId={501} />, { role: "OWNER" });
    const description = await screen.findByDisplayValue("거실");
    await user.clear(description);
    await user.type(description, "밝은 거실");
    await user.click(screen.getByRole("button", { name: "설명·순서 저장" }));
    expect(await screen.findByText(/다른 사용자가 먼저 수정했습니다/)).not.toBeNull();
  });

  it("정렬 순서가 숫자가 아니면 저장 버튼이 막힌다", async () => {
    withPhoto();
    const user = userEvent.setup();
    renderOffice(<PropertyEditScreen propertyId={501} />, { role: "OWNER" });
    const order = await screen.findByLabelText("정렬 순서");
    await user.clear(order);
    expect(screen.getByText("1 이상의 숫자로 입력해 주세요.")).not.toBeNull();
    expect(
      screen.getByRole("button", { name: "설명·순서 저장" }).getAttribute("aria-disabled"),
    ).toBe("true");
  });

  it("서버의 다음 정렬 순서가 범위를 넘지 않게 수동 입력과 여러 장 추가를 확인한다", async () => {
    const nearLimit = [{ sortOrder: 2_147_483_646 }];
    expect(canAppendPhotoOrder(nearLimit, 1)).toBe(true);
    expect(canAppendPhotoOrder(nearLimit, 2)).toBe(false);
    withPhoto();
    renderOffice(<PropertyEditScreen propertyId={501} />, { role: "OWNER" });
    const order = await screen.findByLabelText("정렬 순서");
    fireEvent.change(order, { target: { value: "2147483647" } });
    expect(screen.getByText(/정렬 순서가 너무 큽니다/)).not.toBeNull();
    expect(screen.getByRole("button", { name: "설명·순서 저장" }).hasAttribute("disabled")).toBe(
      true,
    );
  });

  it("사진을 삭제한다", async () => {
    withPhoto();
    const user = userEvent.setup();
    renderOffice(<PropertyEditScreen propertyId={501} />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "사진 삭제" }));
    expect(await screen.findByText("등록된 사진이 없습니다.")).not.toBeNull();
  });

  it("서버가 업로드를 거절하면 오류 문구를 보여준다", async () => {
    withPhoto();
    server.use(
      http.post("/api/properties/501/photos", () =>
        mockErrors.validation([{ field: "file", message: "사진은 20장까지 올릴 수 있습니다." }]),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<PropertyEditScreen propertyId={501} />, { role: "OWNER" });
    await screen.findByAltText("거실");
    await user.upload(
      screen.getByLabelText("사진 파일 선택"),
      new File(["x"], "주방.png", { type: "image/png" }),
    );
    expect(await screen.findByText("사진을 처리하지 못했습니다.")).not.toBeNull();
  });
});

function sample(name: string) {
  return new File(["synthetic"], name, { type: "image/png" });
}

describe("매물 사진 전송 복구", () => {
  it("빈 파일과 지원하지 않는 형식은 건너뛰고 프록시와 매물별 잔여 한도를 적용한다", () => {
    const atLimit = sample("A.png");
    Object.defineProperty(atLimit, "size", { value: 4_000_000 });
    const above = sample("B.png");
    Object.defineProperty(above, "size", { value: 4_000_001 });
    expect(validatePhotoFile(atLimit, 19)).toBeUndefined();
    expect(validatePhotoFile(above, 0)).toContain("4MB");
    expect(validatePhotoFile(new File([], "empty.png"), 0)).toContain("빈 파일");
    expect(
      validatePhotoFile(new File(["x"], "mixed.jpg", { type: "application/pdf" }), 0),
    ).toContain("WebP");
    expect(selectPhotoFiles([atLimit, sample("C.png")], 19).accepted).toEqual([atLimit]);
    expect(selectPhotoFiles([atLimit, atLimit], 0).accepted).toHaveLength(1);
    expect(validatePhotoFile(atLimit, 20)).toContain("20장");
  });

  it("여러 장을 선택하면 유효한 사진을 모두 올리고 제외된 파일도 안내한다", async () => {
    withPhoto();
    const user = userEvent.setup({ applyAccept: false });
    renderOffice(<PropertyEditScreen propertyId={501} />, { role: "OWNER" });
    await user.upload(await screen.findByLabelText("사진 파일 선택"), [
      sample("1.png"),
      new File(["bad"], "skip.pdf", { type: "application/pdf" }),
      sample("2.png"),
    ]);
    expect(await screen.findByText(/1장 제외/)).not.toBeNull();
    await waitFor(() => expect(screen.getAllByLabelText("사진 설명")).toHaveLength(3));
    expect(getMockPropertyState().properties[0]?.photos.map((p) => p.sortOrder)).toEqual([1, 2, 3]);
  });

  it("응답을 잃으면 다음 파일을 전송하지 않고 재조회와 확인 전까지 업로드를 막는다", async () => {
    withPhoto();
    let posts = 0;
    server.use(
      http.post("/api/properties/501/photos", () => {
        posts++;
        return posts === 2 ? HttpResponse.error() : undefined;
      }),
    );
    const user = userEvent.setup();
    renderOffice(<PropertyEditScreen propertyId={501} />, { role: "OWNER" });
    const input = await screen.findByLabelText<HTMLInputElement>("사진 파일 선택");
    await user.upload(input, [sample("1.png"), sample("2.png"), sample("3.png")]);
    expect(await screen.findByText(/2번째 사진의 저장 여부가 확인되지 않았습니다/)).not.toBeNull();
    expect(input.disabled).toBe(true);
    await user.click(screen.getByRole("button", { name: "사진 목록 다시 조회" }));
    const confirm = await screen.findByRole("button", { name: "등록된 사진을 확인했습니다" });
    expect(screen.getAllByLabelText("사진 설명")).toHaveLength(2);
    expect(input.disabled).toBe(true);
    await user.click(confirm);
    expect(input.disabled).toBe(false);
    expect(posts).toBe(2);
  });

  it("전송 중단은 이후 사진을 올리지 않고 저장 여부 확인을 안내한다", async () => {
    withPhoto();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let posts = 0;
    server.use(
      http.post("/api/properties/501/photos", async () => {
        posts++;
        await gate;
        return HttpResponse.error();
      }),
    );
    const user = userEvent.setup();
    renderOffice(<PropertyEditScreen propertyId={501} />, { role: "OWNER" });
    await user.upload(await screen.findByLabelText("사진 파일 선택"), [
      sample("1.png"),
      sample("2.png"),
    ]);
    try {
      await waitFor(() => expect(posts).toBe(1));
      await user.click(screen.getByRole("button", { name: "사진 전송 중단" }));
    } finally {
      release();
    }
    expect(await screen.findByText(/사진 전송을 중단했습니다/)).not.toBeNull();
    expect(posts).toBe(1);
  });

  it("만료된 주소를 다시 조회하되 편집 중인 설명을 유지하고 무한 요청을 막는다", async () => {
    withPhoto();
    const user = userEvent.setup();
    renderOffice(<PropertyEditScreen propertyId={501} />, { role: "OWNER" });
    const original = await screen.findByAltText("거실");
    expect(original.getAttribute("loading")).toBe("lazy");
    await user.type(screen.getByDisplayValue("거실"), " 변경");
    const property = getMockPropertyState().properties[0];
    if (!property) throw new Error("합성 매물 없음");
    const renewed = "https://storage.example.com/signed/new.png";
    setMockPropertyState({
      properties: [{ ...property, photos: property.photos.map((p) => ({ ...p, url: renewed })) }],
    });
    fireEvent.error(original);
    await waitFor(() => expect(screen.getByAltText("거실").getAttribute("src")).toBe(renewed));
    expect(screen.getByDisplayValue("거실 변경")).not.toBeNull();
    fireEvent.error(screen.getByAltText("거실"));
    await user.click(await screen.findByRole("button", { name: "사진 다시 불러오기" }));
    expect(await screen.findByAltText("거실")).not.toBeNull();
  });
});

describe("매물 사진 요청의 세션과 버전", () => {
  it("화면을 떠난 뒤에는 선행 저장이 끝나도 사진을 전송하지 않는다", async () => {
    const { result, unmount } = renderHook(() => usePhotoUpload());
    const upload = result.current.upload;
    unmount();
    await expect(upload(501, [{ file: sample("1.png") }])).rejects.toMatchObject({
      notice: expect.stringContaining("권한"),
    });
  });

  it("사진 전송 중 계정이 바뀌면 남은 요청을 보내지 않는다", async () => {
    withPhoto();
    const gate = Promise.withResolvers<void>();
    let posts = 0;
    server.use(
      http.post("/api/properties/501/photos", async () => {
        posts++;
        await gate.promise;
        return undefined;
      }),
    );
    const user = userEvent.setup();
    renderOffice(<PropertyEditScreen propertyId={501} />, { role: "OWNER" });
    await user.upload(await screen.findByLabelText("사진 파일 선택"), [
      sample("1.png"),
      sample("2.png"),
    ]);
    try {
      await waitFor(() => expect(posts).toBe(1));
      act(() => announceSessionChange({ type: "signed-out", scope: "member" }));
    } finally {
      gate.resolve();
    }
    await waitFor(() =>
      expect(screen.getAllByText(/계정이나 권한이 변경/).length).toBeGreaterThan(0),
    );
    expect(posts).toBe(1);
  });

  it("두 번째 장이 거절되면 앞서 저장된 사진을 확인하기 전까지 차단한다", async () => {
    withPhoto();
    let posts = 0;
    server.use(
      http.post("/api/properties/501/photos", () =>
        ++posts === 2
          ? mockErrors.validation([{ field: "file", message: "사진 형식" }])
          : undefined,
      ),
    );
    const user = userEvent.setup();
    renderOffice(<PropertyEditScreen propertyId={501} />, { role: "OWNER" });
    const input = await screen.findByLabelText<HTMLInputElement>("사진 파일 선택");
    await user.upload(input, [sample("1.png"), sample("2.png"), sample("3.png")]);
    await screen.findByRole("button", { name: "사진 목록 다시 조회" });
    expect(input.disabled).toBe(true);
    expect(posts).toBe(2);
    expect(getMockPropertyState().properties[0]?.photos).toHaveLength(2);
  });

  it("사진 재조회 중 다른 직원이 바꾼 매물 버전을 기존 입력의 기준으로 삼지 않는다", async () => {
    withPhoto();
    const user = userEvent.setup();
    const latest = getMockPropertyState().properties[0];
    if (!latest) throw new Error("합성 매물 없음");
    let match: string | null = null;
    server.use(
      http.post("/api/properties/501/photos", () => HttpResponse.error()),
      http.patch("/api/properties/501", ({ request }) => {
        match = request.headers.get("If-Match");
        return mockErrors.versionConflict(latest.version + 1);
      }),
    );
    renderOffice(<PropertyEditScreen propertyId={501} />, { role: "OWNER" });
    await user.upload(await screen.findByLabelText("사진 파일 선택"), sample("1.png"));
    const reload = await screen.findByRole("button", { name: "사진 목록 다시 조회" });
    setMockPropertyState({
      properties: [{ ...latest, version: latest.version + 1, name: "다른 이름" }],
    });
    await user.click(reload);
    await user.click(await screen.findByRole("button", { name: "등록된 사진을 확인했습니다" }));
    expect(screen.getByDisplayValue("사진 매물")).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "저장" }));
    await waitFor(() => expect(match).toBe(String(latest.version)));
  });
});
