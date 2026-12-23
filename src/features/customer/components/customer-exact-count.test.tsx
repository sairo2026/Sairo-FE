// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mockErrors } from "@/mocks/error-responses";
import { resetMockCustomerState } from "@/mocks/handlers/customer";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { CustomerListScreen } from "./customer-list-screen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/customers",
}));

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

beforeEach(() => {
  // 모든 조건이 상한(1만 명)에 걸린 것으로 보고, 정확한 건수 작업 흐름만 시험한다.
  server.use(
    http.post("/api/customers/count", () =>
      HttpResponse.json({ totalElements: 10_000, capped: true, cappedAt: 10_000 }),
    ),
  );
});

afterEach(async () => {
  cleanup();
  // 화면을 떠날 때 보낸 취소 요청이 끝난 뒤에 핸들러를 되돌려, 다음 시험의 핸들러에 섞이지 않게 한다.
  await new Promise((resolve) => setTimeout(resolve, 100));
  server.resetHandlers();
  resetMockCustomerState();
});

afterAll(() => stopServer());

const RUNNING = { jobId: "job-1", status: "RUNNING", elapsedMs: 0, pollAfterMs: 500 };
const SUCCEEDED = {
  jobId: "job-1",
  status: "SUCCEEDED",
  totalElements: 12_345,
  countedAt: "2026-12-15T20:31:07+09:00",
  elapsedMs: 900,
};

async function renderAndRequest() {
  const user = userEvent.setup();
  renderOffice(<CustomerListScreen />, { role: "AGENT" });
  expect(await screen.findByText("10,000명 이상")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "정확한 건수 보기" }));
  return user;
}

describe("고객 목록의 정확한 건수 작업", () => {
  it("계산 중에는 경과 시간과 취소 버튼을 보여주고 목록은 계속 쓸 수 있다", async () => {
    server.use(
      http.post("/api/customers/count-jobs", () => HttpResponse.json(RUNNING, { status: 202 })),
      http.get("/api/customers/count-jobs/job-1", () => HttpResponse.json(RUNNING)),
    );
    await renderAndRequest();
    expect(await screen.findByText(/정확한 건수 계산 중/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "계산 취소" })).toBeTruthy();
    expect(screen.getAllByRole("link", { name: "김수요" }).length).toBeGreaterThan(0);
  });

  it("취소하면 서버 작업을 취소하고 다시 요청할 수 있게 안내한다", async () => {
    const cancels: string[] = [];
    server.use(
      http.post("/api/customers/count-jobs", () => HttpResponse.json(RUNNING, { status: 202 })),
      http.get("/api/customers/count-jobs/job-1", () => HttpResponse.json(RUNNING)),
      http.delete("/api/customers/count-jobs/:jobId", ({ params }) => {
        cancels.push(String(params.jobId));
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const user = await renderAndRequest();
    await user.click(await screen.findByRole("button", { name: "계산 취소" }));
    expect(await screen.findByText("취소되었습니다. 다시 요청할 수 있습니다.")).toBeTruthy();
    expect(cancels).toEqual(["job-1"]);
    expect(screen.getByRole("button", { name: "정확한 건수 보기" })).toBeTruthy();
  });

  it("다른 사람이 같은 작업을 취소해도 같은 안내와 다시 요청 버튼을 보여준다", async () => {
    server.use(
      http.post("/api/customers/count-jobs", () => HttpResponse.json(RUNNING, { status: 202 })),
      http.get("/api/customers/count-jobs/job-1", () =>
        HttpResponse.json({ ...RUNNING, status: "CANCELED" }),
      ),
    );
    await renderAndRequest();
    expect(
      await screen.findByText("취소되었습니다. 다시 요청할 수 있습니다.", {}, { timeout: 4_000 }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "정확한 건수 보기" })).toBeTruthy();
  });

  it("최근에 센 결과를 서버가 바로 돌려주면 기준 시각과 재사용 안내를 보여준다", async () => {
    server.use(
      http.post("/api/customers/count-jobs", () => HttpResponse.json(SUCCEEDED, { status: 202 })),
    );
    await renderAndRequest();
    expect(await screen.findByText("총 12,345건")).toBeTruthy();
    expect(
      screen.getByText(
        "최근에 센 결과라 20:31 기준 건수를 그대로 보여줍니다. 잠시 뒤 다시 누르면 새로 셉니다.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText("10,000명 이상")).toBeNull();
  });

  it("작업이 실패하면 실패를 알리고 다시 요청할 수 있다", async () => {
    let requests = 0;
    server.use(
      http.post("/api/customers/count-jobs", () => {
        requests += 1;
        return HttpResponse.json(
          { ...RUNNING, status: requests === 1 ? "FAILED" : "RUNNING" },
          { status: 202 },
        );
      }),
      http.get("/api/customers/count-jobs/job-1", () => HttpResponse.json(RUNNING)),
    );
    const user = await renderAndRequest();
    expect(await screen.findByText("정확한 건수 계산에 실패했습니다.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "정확한 건수 다시 확인" }));
    expect(await screen.findByText(/정확한 건수 계산 중/)).toBeTruthy();
    expect(requests).toBe(2);
  });

  it("결과가 만료되어 작업을 찾을 수 없으면 다시 세도록 안내한다", async () => {
    server.use(
      http.post("/api/customers/count-jobs", () => HttpResponse.json(RUNNING, { status: 202 })),
      http.get("/api/customers/count-jobs/job-1", () => mockErrors.notFound()),
    );
    await renderAndRequest();
    expect(
      await screen.findByText(
        "센 결과가 만료되었습니다. 다시 세어 주세요.",
        {},
        { timeout: 4_000 },
      ),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "정확한 건수 다시 세기" })).toBeTruthy();
  });

  it("상태 확인이 연달아 실패하면 멈추고 사용자가 다시 확인하게 한다", async () => {
    server.use(
      http.post("/api/customers/count-jobs", () =>
        HttpResponse.json({ ...RUNNING, pollAfterMs: 500 }, { status: 202 }),
      ),
      http.get("/api/customers/count-jobs/job-1", () => mockErrors.server()),
    );
    await renderAndRequest();
    expect(
      await screen.findByText(
        "계산 상태를 확인하지 못했습니다. 계산은 계속 진행 중일 수 있습니다.",
        {},
        { timeout: 20_000 },
      ),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "상태 다시 확인" })).toBeTruthy();
  }, 25_000);

  it("혼잡해서 거절되면 알려준 시간 뒤 다시 요청해 결과를 보여준다", async () => {
    let requests = 0;
    server.use(
      http.post("/api/customers/count-jobs", () => {
        requests += 1;
        return requests === 1
          ? HttpResponse.json(
              {
                code: "RATE_LIMITED",
                message: "요청이 많습니다.",
                traceId: "t",
                retryAfterSeconds: 1,
              },
              { status: 429 },
            )
          : HttpResponse.json(SUCCEEDED, { status: 202 });
      }),
    );
    await renderAndRequest();
    expect(await screen.findByText("총 12,345건", {}, { timeout: 4_000 })).toBeTruthy();
    expect(requests).toBe(2);
  });

  it("오래 기다리라고 거절되면 자동으로 다시 하지 않고 점유 안내를 한다", async () => {
    let requests = 0;
    server.use(
      http.post("/api/customers/count-jobs", () => {
        requests += 1;
        return HttpResponse.json(
          {
            code: "RATE_LIMITED",
            message: "요청이 많습니다.",
            traceId: "t",
            reason: "COUNT_JOB_BUSY",
            retryAfterSeconds: 60,
          },
          { status: 429 },
        );
      }),
    );
    await renderAndRequest();
    expect(
      await screen.findByText("다른 건수를 계산하고 있습니다. 60초 뒤 다시 눌러 주세요."),
    ).toBeTruthy();
    expect(requests).toBe(1);
    expect(screen.getByRole("button", { name: "정확한 건수 보기" })).toBeTruthy();
    expect(screen.getAllByRole("link", { name: "김수요" }).length).toBeGreaterThan(0);
  });

  it.each([
    ["COUNT_JOB_INTERVAL", 45, "잠시 후 다시 요청해 주세요(45초)."],
    [
      "COUNT_JOB_BUDGET",
      1_800,
      "정확한 건수 요청 한도에 도달했습니다. 30분 뒤 다시 시도해 주세요.",
    ],
    [
      "COUNT_JOB_BUDGET",
      1_801,
      "정확한 건수 요청 한도에 도달했습니다. 31분 뒤 다시 시도해 주세요.",
    ],
  ])(
    "%s로 거절되면(%i초) 자동으로 다시 하지 않고 사유에 맞는 안내를 한다",
    async (reason, seconds, text) => {
      let requests = 0;
      server.use(
        http.post("/api/customers/count-jobs", () => {
          requests += 1;
          return HttpResponse.json(
            {
              code: "RATE_LIMITED",
              message: "요청이 많습니다.",
              traceId: "t",
              reason,
              retryAfterSeconds: seconds,
            },
            { status: 429 },
          );
        }),
      );
      await renderAndRequest();
      expect(await screen.findByText(text)).toBeTruthy();
      expect(screen.queryByText(/다른 건수를 계산하고 있습니다/)).toBeNull();
      expect(requests).toBe(1);
    },
  );

  it("사유를 알 수 없는 거절(서버 밖 제한 포함)은 점유라고 단정하지 않는 중립 안내를 한다", async () => {
    server.use(
      http.post("/api/customers/count-jobs", () =>
        HttpResponse.json(
          {
            code: "RATE_LIMITED",
            message: "요청이 많습니다.",
            traceId: "t",
            reason: "SOMETHING_NEW",
            retryAfterSeconds: 90,
          },
          { status: 429 },
        ),
      ),
    );
    await renderAndRequest();
    expect(
      await screen.findByText(
        "요청이 많아 지금은 계산할 수 없습니다. 1분 30초 뒤 다시 눌러 주세요.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/다른 건수를 계산하고 있습니다/)).toBeNull();
  });

  it("본문 없이 헤더 Retry-After만 있는 429도 중립 안내와 그 시간을 보여준다", async () => {
    server.use(
      http.post("/api/customers/count-jobs", () =>
        HttpResponse.text("", { status: 429, headers: { "Retry-After": "120" } }),
      ),
    );
    await renderAndRequest();
    expect(
      await screen.findByText("요청이 많아 지금은 계산할 수 없습니다. 2분 뒤 다시 눌러 주세요."),
    ).toBeTruthy();
  });

  it("정확한 건수 작업이 없는 서버(404)는 기존 동기 건수 조회로 이어간다", async () => {
    const limits: Array<number | undefined> = [];
    server.use(
      http.post("/api/customers/count-jobs", () => mockErrors.notFound()),
      http.post("/api/customers/count", async ({ request }) => {
        const { limit } = (await request.json()) as { limit?: number };
        limits.push(limit);
        return limit === undefined
          ? HttpResponse.json({ totalElements: 12_345, capped: false })
          : HttpResponse.json({ totalElements: limit, capped: true });
      }),
    );
    await renderAndRequest();
    expect(await screen.findByText("총 12,345건")).toBeTruthy();
    expect(limits).toEqual([10_000, undefined]);
  });

  it("동기 조회도 상한에 걸리면 정확한 건수라고 하지 않고 상한만 알린다", async () => {
    server.use(
      http.post("/api/customers/count-jobs", () => mockErrors.notFound()),
      http.post("/api/customers/count", async ({ request }) => {
        const { limit } = (await request.json()) as { limit?: number };
        return HttpResponse.json({
          totalElements: limit ?? 10_000,
          capped: true,
          cappedAt: limit ?? 10_000,
        });
      }),
    );
    await renderAndRequest();
    expect(
      await screen.findByText(
        "지금은 정확한 건수를 셀 수 없습니다. 검색 조건을 좁히면 건수를 볼 수 있습니다.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/^총 /)).toBeNull();
  });

  it("조건을 바꾸면 진행 중인 작업을 취소하고 처음 상태로 돌아간다", async () => {
    const cancels: string[] = [];
    server.use(
      http.post("/api/customers/count-jobs", () => HttpResponse.json(RUNNING, { status: 202 })),
      http.get("/api/customers/count-jobs/job-1", () => HttpResponse.json(RUNNING)),
      http.delete("/api/customers/count-jobs/:jobId", ({ params }) => {
        cancels.push(String(params.jobId));
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const user = await renderAndRequest();
    expect(await screen.findByText(/정확한 건수 계산 중/)).toBeTruthy();
    await user.selectOptions(screen.getByLabelText("역할"), "OWNER");
    await waitFor(() => expect(cancels).toEqual(["job-1"]));
    expect(await screen.findByRole("button", { name: "정확한 건수 보기" })).toBeTruthy();
    expect(screen.queryByText(/정확한 건수 계산 중/)).toBeNull();
  });

  it("화면을 떠나면 진행 중인 작업을 취소한다", async () => {
    const cancels: string[] = [];
    server.use(
      http.post("/api/customers/count-jobs", () => HttpResponse.json(RUNNING, { status: 202 })),
      http.get("/api/customers/count-jobs/job-1", () => HttpResponse.json(RUNNING)),
      http.delete("/api/customers/count-jobs/:jobId", ({ params }) => {
        cancels.push(String(params.jobId));
        return new HttpResponse(null, { status: 204 });
      }),
    );
    await renderAndRequest();
    expect(await screen.findByText(/정확한 건수 계산 중/)).toBeTruthy();
    cleanup();
    await waitFor(() => expect(cancels).toEqual(["job-1"]));
  });
});

describe("고객 목록의 상한 표시", () => {
  it("서버가 알려준 상한(cappedAt)을 그대로 보여준다", async () => {
    server.use(
      http.post("/api/customers/count", () =>
        HttpResponse.json({ totalElements: 20_000, capped: true, cappedAt: 20_000 }),
      ),
    );
    renderOffice(<CustomerListScreen />, { role: "AGENT" });
    expect(await screen.findByText("20,000명 이상")).toBeTruthy();
  });

  it.each([
    ["없음", {}],
    ["0", { cappedAt: 0 }],
    ["문자", { cappedAt: "10000" }],
    ["총 건수와 다름", { cappedAt: 20_000 }],
  ])("cappedAt이 %s이면 요청한 상한(1만)으로 표시한다", async (_name, extra) => {
    server.use(
      http.post("/api/customers/count", () =>
        HttpResponse.json({ totalElements: 10_000, capped: true, ...extra }),
      ),
    );
    renderOffice(<CustomerListScreen />, { role: "AGENT" });
    expect(await screen.findByText("10,000명 이상")).toBeTruthy();
  });
});
