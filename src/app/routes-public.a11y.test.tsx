// @vitest-environment jsdom
import { afterAll, beforeAll, vi } from "vitest";
import { defineRouteA11yTests } from "@/shared/testing/route-a11y";

vi.mock("next/navigation", async () => {
  const { navigationMock } = await import("@/shared/testing/navigation-mock");
  return navigationMock;
});

beforeAll(() => {
  vi.stubEnv("NEXT_PUBLIC_API_MOCKING", "enabled");
});
afterAll(() => {
  vi.unstubAllEnvs();
});

defineRouteA11yTests("public");
