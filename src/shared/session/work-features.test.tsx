// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { errorResponse } from "@/mocks/error-responses";
import { resetMockWorkFeatures, setMockWorkFeatures } from "@/mocks/handlers/work-features";
import { server, startMockServer } from "@/mocks/server";
import { subscribeApiAuthEvents } from "@/shared/api/auth-events";
import { WorkFeatureGate } from "@/shared/components/feedback/work-feature-gate";
import { renderOffice } from "@/shared/testing/office-render";
import { fetchWorkFeatures, useWorkFeature } from "./work-features";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/home",
}));

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockWorkFeatures();
});

afterAll(() => stopServer());

function Probe() {
  return <p>상태 {useWorkFeature("quickRecords").status}</p>;
}

describe("업무 기능 제공 여부", () => {
  it("404면 이전 서버로 보고 기능이 없는 것으로 다룬다", async () => {
    setMockWorkFeatures(null);
    renderOffice(<Probe />, { role: "OWNER" });
    expect(await screen.findByText("상태 off")).toBeTruthy();
  });

  it("값이 true인 기능만 켜고, 빠졌거나 true가 아닌 값은 끈다", async () => {
    server.use(
      http.get("/api/work/features", () =>
        HttpResponse.json({ quickRecords: "yes", calendarRange: true, brandNew: true }),
      ),
    );
    renderOffice(
      <>
        <Probe />
        <WorkFeatureGate feature="calendarRange">달력 본문</WorkFeatureGate>
      </>,
      { role: "AGENT" },
    );
    expect(await screen.findByText("달력 본문")).toBeTruthy();
    expect(screen.getByText("상태 off")).toBeTruthy();
  });

  it("응답에 없는 기능은 꺼진 것으로, 화면이 모르는 이름은 없는 것으로 읽는다", async () => {
    server.use(
      http.get("/api/work/features", () => HttpResponse.json({ coverPhoto: true, brandNew: true })),
    );
    const features = await fetchWorkFeatures();
    expect(features.coverPhoto).toBe(true);
    expect(features.propertyBuildingName).toBe(false);
    expect(features).not.toHaveProperty("brandNew");
  });

  it("세션 만료로 실패해도 전역 처리를 일으키지 않고 확인 실패로만 둔다", async () => {
    const events: string[] = [];
    const unsubscribe = subscribeApiAuthEvents((event) => events.push(event.type));
    server.use(
      http.get("/api/work/features", () => errorResponse(401, "UNAUTHENTICATED", "로그인")),
    );
    renderOffice(<Probe />, { role: "OWNER" });
    expect(await screen.findByText("상태 failed")).toBeTruthy();
    expect(events).toEqual([]);
    unsubscribe();
  });

  it("잠깐 실패한 조회는 다시 물어 기능을 확인한다", async () => {
    let calls = 0;
    server.use(
      http.get("/api/work/features", () => {
        calls += 1;
        return calls === 1
          ? errorResponse(503, "SERVICE_UNAVAILABLE", "잠시 후")
          : HttpResponse.json({ coverPhoto: true });
      }),
    );
    expect((await fetchWorkFeatures()).coverPhoto).toBe(true);
    expect(calls).toBe(2);
  });

  it("역할이 없거나 이용이 막힌 사무소에서는 묻지 않는다", async () => {
    let calls = 0;
    server.use(
      http.get("/api/work/features", () => {
        calls += 1;
        return HttpResponse.json({ quickRecords: true });
      }),
    );
    renderOffice(<Probe />, { role: "OWNER", context: { accessCondition: "AUTH_REVOKED" } });
    expect(screen.getByText("상태 off")).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(calls).toBe(0);
  });

  it("화면은 확인에 실패하면 다시 시도할 수 있고, 없는 기능이면 없는 화면으로 보인다", async () => {
    const user = userEvent.setup();
    let fail = true;
    server.use(
      http.get("/api/work/features", () =>
        fail
          ? errorResponse(500, "INTERNAL_ERROR", "오류")
          : HttpResponse.json({ quickRecords: false }),
      ),
    );
    renderOffice(<WorkFeatureGate feature="quickRecords">본문</WorkFeatureGate>, {
      role: "OWNER",
    });
    const retry = await screen.findByRole("button", { name: "다시 시도" });
    fail = false;
    await user.click(retry);
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "페이지를 찾을 수 없습니다" })).toBeTruthy(),
    );
    expect(screen.queryByText("본문")).toBeNull();
  });
});
