// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/shared/api/api-error";
import { announceSessionChange } from "@/shared/session/session-broadcast";
import { uploadPhoto } from "../api/property.api";
import { uploadPhotoParts } from "../api/upload-photo-parts";
import { PHOTO_MAX_BYTES, validatePhotoFile } from "./photo-section";
import { usePhotoUpload } from "./use-photo-upload";

vi.hoisted(() => {
  vi.stubEnv("NEXT_PUBLIC_PROPERTY_PHOTO_PARTS_ENABLED", "true");
});
vi.mock("../api/property.api", () => ({ uploadPhoto: vi.fn() }));
vi.mock("../api/upload-photo-parts", () => ({ uploadPhotoParts: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
afterAll(() => {
  vi.unstubAllEnvs();
});

function picture(size: number) {
  const file = new File(["example"], "room.jpg", { type: "image/jpeg" });
  Object.defineProperty(file, "size", { value: size });
  return file;
}

describe("대용량 매물 사진을 지원할 때", () => {
  it("10MiB까지 허용하고 기존 형식과 20장 제한을 유지한다", () => {
    expect(PHOTO_MAX_BYTES).toBe(10_485_760);
    expect(validatePhotoFile(picture(10_485_760), 19)).toBeUndefined();
    expect(validatePhotoFile(picture(10_485_761), 0)).toContain("10MiB");
    expect(validatePhotoFile(picture(4_000_001), 20)).toContain("20장");
    expect(validatePhotoFile(new File(["a"], "x.gif", { type: "image/gif" }), 0)).toContain("JPG");
  });

  it("4MB 이하는 기존 폼으로 보내고 초과분만 분할 전송한다", async () => {
    const { result } = renderHook(() => usePhotoUpload());
    const small = picture(4_000_000);
    const large = picture(4_000_001);
    await act(async () => {
      await expect(
        result.current.upload(501, [{ file: small, description: "  거실 " }, { file: large }]),
      ).resolves.toBe(2);
    });
    expect(uploadPhoto).toHaveBeenCalledTimes(1);
    const body = vi.mocked(uploadPhoto).mock.calls[0]?.[1];
    expect(body).toBeInstanceOf(FormData);
    expect(body?.get("description")).toBe("거실");
    expect(uploadPhotoParts).toHaveBeenCalledTimes(1);
    expect(vi.mocked(uploadPhotoParts).mock.calls[0]?.[1]).toBe(large);
  });

  it("완료를 확인할 수 없으면 다음 사진을 보내지 않고 목록 확인을 안내한다", async () => {
    const { result } = renderHook(() => usePhotoUpload());
    vi.mocked(uploadPhotoParts).mockRejectedValueOnce(
      new ApiError(404, {
        code: "RESOURCE_NOT_FOUND",
        message: "대상을 찾을 수 없습니다.",
        retryable: false,
      }),
    );
    await act(async () => {
      await expect(
        result.current.upload(501, [{ file: picture(4_000_001) }, { file: picture(10) }]),
      ).rejects.toMatchObject({
        uncertain: true,
        completed: 0,
        notice: expect.stringContaining("목록을 확인"),
      });
    });
    expect(uploadPhoto).not.toHaveBeenCalled();
  });

  it("세션 변경 알림은 전송과 정리 요청을 함께 중단한다", async () => {
    const { result } = renderHook(() => usePhotoUpload());
    vi.mocked(uploadPhotoParts).mockImplementationOnce(async () => {
      announceSessionChange({ type: "signed-out", scope: "member" });
      throw new DOMException("중단", "AbortError");
    });
    await act(async () => {
      await expect(
        result.current.upload(501, [{ file: picture(4_000_001) }, { file: picture(10) }]),
      ).rejects.toMatchObject({ uncertain: true, completed: 0 });
    });
    const call = vi.mocked(uploadPhotoParts).mock.calls[0];
    expect(call?.[3].aborted).toBe(true);
    expect(call?.[4].aborted).toBe(true);
    expect(uploadPhoto).not.toHaveBeenCalled();
  });
});
