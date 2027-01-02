import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("나눠 올리기 스위치", () => {
  it.each([
    ["true", true, "20MB", 20 * 1024 * 1024],
    ["false", false, "4MB", 4_000_000],
    ["", false, "4MB", 4_000_000],
    [undefined, false, "4MB", 4_000_000],
  ])(
    "설정이 %s이면 켜짐은 %s이고 문의 첨부 한도는 %s이다",
    async (value, enabled, label, bytes) => {
      vi.resetModules();
      vi.stubEnv("NEXT_PUBLIC_DOCUMENT_PARTS_ENABLED", value);
      const limit = await import("./upload-limit");
      expect(limit.DOCUMENT_PARTS_ENABLED).toBe(enabled);
      expect(limit.INQUIRY_FILE_MAX_LABEL).toBe(label);
      expect(limit.INQUIRY_FILE_MAX_BYTES).toBe(bytes);
    },
  );
});
