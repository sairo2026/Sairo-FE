import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

import Page from "./page";

afterEach(() => vi.unstubAllEnvs());

describe("종이 장부 격리 화면", () => {
  it("실제 API 빌드에서는 화면 접근을 404로 차단한다", async () => {
    vi.stubEnv("NEXT_PUBLIC_API_MOCKING", "disabled");
    await expect(Page()).rejects.toThrow("NOT_FOUND");
  });
});
