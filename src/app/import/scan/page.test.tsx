import { afterEach, describe, expect, it, vi } from "vitest";

const requestHeaders = vi.hoisted(() => vi.fn());
vi.mock("next/headers", () => ({ headers: requestHeaders }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
vi.mock("@/features/auth/components/office-access-gate", () => ({
  OfficeAccessShell: () => null,
}));
vi.mock("@/features/migration/components/scan-intake-screen", () => ({
  ScanIntakeScreen: () => null,
}));

import Page from "./page";

afterEach(() => {
  vi.unstubAllEnvs();
  requestHeaders.mockReset();
});

describe("종이 장부의 로컬 검수 화면", () => {
  it("로컬 실행 설정이 없는 배포는 404 처리한다", async () => {
    vi.stubEnv("SAIRO_LOCAL_SCAN_PORT", "");
    await expect(Page()).rejects.toThrow("NOT_FOUND");
    expect(requestHeaders).not.toHaveBeenCalled();
  });

  it("Vercel에서는 로컬 실행 설정이 있어도 404 처리한다", async () => {
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("SAIRO_LOCAL_SCAN_PORT", "3063");
    await expect(Page()).rejects.toThrow("NOT_FOUND");
    expect(requestHeaders).not.toHaveBeenCalled();
  });

  it("정해진 로컬 주소에서만 사무소 접근 심사를 거친다", async () => {
    vi.stubEnv("SAIRO_LOCAL_SCAN_PORT", "3063");
    requestHeaders.mockResolvedValue(
      new Headers({ host: "app.sairo.agency", "x-forwarded-host": "127.0.0.1:3063" }),
    );
    await expect(Page()).rejects.toThrow("NOT_FOUND");

    requestHeaders.mockResolvedValue(new Headers({ host: "127.0.0.1:3063" }));
    await expect(Page()).resolves.toMatchObject({ props: { activeKey: "import" } });
  });
});
