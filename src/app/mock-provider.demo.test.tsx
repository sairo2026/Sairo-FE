// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const BADGE_LABEL = "시연 데이터 화면입니다. 실제 고객 정보가 아닙니다.";

const calls: string[] = [];
const start = vi.fn(async () => {
  calls.push("start");
});
const use = vi.fn((..._handlers: unknown[]) => {
  calls.push("use");
});
const applyDemoSeed = vi.fn(() => {
  calls.push("seed");
});

beforeEach(() => {
  vi.resetModules();
  calls.length = 0;
  start.mockClear();
  use.mockClear();
  applyDemoSeed.mockClear();
  vi.doMock("@/mocks/browser", () => ({ worker: { start, use } }));
  // 시연 모듈 묶음의 진입점이 다시 내보내는 apply만 바꿔서 호출 여부와 순서를 본다. 표시는 진짜를 쓴다.
  vi.doMock("@/mocks/demo/apply", () => ({ applyDemoSeed }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.doUnmock("@/mocks/browser");
  vi.doUnmock("@/mocks/demo/apply");
});

async function renderProvider() {
  const { MockProvider } = await import("./mock-provider");
  render(
    <MockProvider>
      <p>준비됨</p>
    </MockProvider>,
  );
  await screen.findByText("준비됨");
}

describe("시연 표시와 시연 데이터 적용", () => {
  it("시연 플래그를 켜면 모의 서버를 켜기 전에 시연 데이터를 채우고 표시를 보여 준다", async () => {
    vi.stubEnv("NEXT_PUBLIC_API_MOCKING", "enabled");
    vi.stubEnv("NEXT_PUBLIC_DEMO_MODE", "enabled");
    await renderProvider();

    const badge = await screen.findByLabelText(BADGE_LABEL);
    expect(badge.textContent).toContain("시연 데이터");
    expect(screen.getByRole("group", { name: "시연 역할 전환" })).not.toBeNull();
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual([
      "대표",
      "직원",
    ]);
    expect(badge.getAttribute("data-demo-badge")).toBe("sairo-demo-seed-marker");
    expect(badge.className).toContain("pointer-events-none");
    expect(badge.className).toContain("fixed");
    expect(applyDemoSeed).toHaveBeenCalledTimes(1);
    // 시연 자료 이전 엔진 핸들러는 시연 데이터를 채운 뒤, 모의 서버를 켜기 전에 기본 핸들러보다 앞에 등록한다.
    expect(use).toHaveBeenCalledTimes(1);
    expect(use.mock.calls[0]?.length).toBeGreaterThan(0);
    expect(calls).toEqual(["seed", "use", "start"]);
  });

  it("시연 플래그가 없으면 시연 데이터를 채우지도 표시를 그리지도 않는다", async () => {
    vi.stubEnv("NEXT_PUBLIC_API_MOCKING", "enabled");
    await renderProvider();

    expect(screen.queryByLabelText(BADGE_LABEL)).toBeNull();
    expect(screen.queryByText("시연 데이터")).toBeNull();
    expect(applyDemoSeed).not.toHaveBeenCalled();
    expect(use).not.toHaveBeenCalled();
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("시연 플래그가 꺼짐 값이면 아무것도 하지 않는다", async () => {
    vi.stubEnv("NEXT_PUBLIC_API_MOCKING", "enabled");
    vi.stubEnv("NEXT_PUBLIC_DEMO_MODE", "disabled");
    await renderProvider();

    expect(screen.queryByLabelText(BADGE_LABEL)).toBeNull();
    expect(applyDemoSeed).not.toHaveBeenCalled();
  });

  it("모의 API 없이 시연 플래그만 켜면 시연 표시도 데이터도 없다", async () => {
    vi.stubEnv("NEXT_PUBLIC_DEMO_MODE", "enabled");
    await renderProvider();

    expect(screen.queryByLabelText(BADGE_LABEL)).toBeNull();
    expect(applyDemoSeed).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
  });
});
