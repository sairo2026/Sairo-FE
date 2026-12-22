// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mockErrors } from "@/mocks/error-responses";
import { resetMockPropertyState } from "@/mocks/handlers/property";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { PropertyListScreen } from "./property-list-screen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/properties",
}));

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

beforeEach(() => {
  // 모든 조건이 상한(1만 건)에 걸린 것으로 보고, 정확한 건수 작업 흐름만 시험한다.
  server.use(
    http.post("/api/properties/count", () =>
      HttpResponse.json({ totalElements: 10_000, capped: true, cappedAt: 10_000 }),
    ),
  );
});

afterEach(async () => {
  cleanup();
  // 화면을 떠날 때 보낸 취소 요청이 끝난 뒤에 핸들러를 되돌려, 다음 시험의 핸들러에 섞이지 않게 한다.
  await new Promise((resolve) => setTimeout(resolve, 100));
  server.resetHandlers();
  resetMockPropertyState();
});

afterAll(() => stopServer());

const RUNNING = { jobId: "job-p1", status: "RUNNING", elapsedMs: 0, pollAfterMs: 500 };

async function renderAndRequest() {
  const user = userEvent.setup();
  renderOffice(<PropertyListScreen />, { role: "OWNER" });
  expect(await screen.findByText("10,000건 이상")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "정확한 건수 보기" }));
  return user;
}

describe("매물 목록의 정확한 건수 작업", () => {
  it("계산 중에도 목록을 쓸 수 있고, 취소하면 서버 작업을 취소한다", async () => {
    const cancels: string[] = [];
    server.use(
      http.post("/api/properties/count-jobs", () => HttpResponse.json(RUNNING, { status: 202 })),
      http.get("/api/properties/count-jobs/job-p1", () => HttpResponse.json(RUNNING)),
      http.delete("/api/properties/count-jobs/:jobId", ({ params }) => {
        cancels.push(String(params.jobId));
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const user = await renderAndRequest();
    expect(await screen.findByText(/정확한 건수 계산 중/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "국민대 앞 아파트" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "계산 취소" }));
    expect(await screen.findByText("취소되었습니다. 다시 요청할 수 있습니다.")).toBeTruthy();
    expect(cancels).toEqual(["job-p1"]);
  });

  it("다른 조건을 계산하는 중이라 거절되면 오래 기다리라는 안내를 하고 자동으로 다시 하지 않는다", async () => {
    let requests = 0;
    server.use(
      http.post("/api/properties/count-jobs", () => {
        requests += 1;
        return HttpResponse.json(
          {
            code: "RATE_LIMITED",
            message: "요청이 많습니다.",
            traceId: "t",
            reason: "COUNT_JOB_BUSY",
            retryAfterSeconds: 30,
          },
          { status: 429 },
        );
      }),
    );
    await renderAndRequest();
    expect(
      await screen.findByText("다른 건수를 계산하고 있습니다. 30초 뒤 다시 눌러 주세요."),
    ).toBeTruthy();
    expect(requests).toBe(1);
  });

  it("작업이 없는 서버(404)는 동기 건수 조회로 이어가고, 상한에 걸리지 않으면 총 건수를 보여준다", async () => {
    const limits: Array<number | undefined> = [];
    server.use(
      http.post("/api/properties/count-jobs", () => mockErrors.notFound()),
      http.post("/api/properties/count", async ({ request }) => {
        const { limit } = (await request.json()) as { limit?: number };
        limits.push(limit);
        return limit === undefined
          ? HttpResponse.json({ totalElements: 23_456, capped: false })
          : HttpResponse.json({ totalElements: limit, capped: true, cappedAt: limit });
      }),
    );
    await renderAndRequest();
    expect(await screen.findByText("총 23,456건")).toBeTruthy();
    expect(limits).toEqual([10_000, undefined]);
  });

  it("조건을 바꾸면 진행 중인 작업을 취소한다", async () => {
    const cancels: string[] = [];
    server.use(
      http.post("/api/properties/count-jobs", () => HttpResponse.json(RUNNING, { status: 202 })),
      http.get("/api/properties/count-jobs/job-p1", () => HttpResponse.json(RUNNING)),
      http.delete("/api/properties/count-jobs/:jobId", ({ params }) => {
        cancels.push(String(params.jobId));
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const user = await renderAndRequest();
    expect(await screen.findByText(/정확한 건수 계산 중/)).toBeTruthy();
    await user.selectOptions(screen.getByLabelText("거래유형"), "SALE");
    await user.click(screen.getByRole("button", { name: "검색" }));
    await waitFor(() => expect(cancels).toEqual(["job-p1"]));
    expect(await screen.findByRole("button", { name: "정확한 건수 보기" })).toBeTruthy();
  });
});
