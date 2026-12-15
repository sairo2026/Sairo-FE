// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { mockErrors } from "@/mocks/error-responses";
import { resetMockCustomerState, setMockCustomerState } from "@/mocks/handlers/customer";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import type { CustomerListParams } from "../api/customer.api";
import { CustomerListScreen } from "./customer-list-screen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/customers",
}));

type SearchCriteria = Omit<CustomerListParams, "page" | "size">;

async function readSearchCriteria(request: Request): Promise<SearchCriteria> {
  expect(new URL(request.url).search).toBe("");
  const body = (await request.json()) as { criteria: SearchCriteria };
  return body.criteria;
}

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockCustomerState();
});

afterAll(() => stopServer());

describe("고객 목록", () => {
  it("고객 자료 등록이 닫혀 있으면 빈 목록에서 등록하라고 안내하지 않는다", async () => {
    server.use(
      http.post("/api/customers/slice", () =>
        HttpResponse.json({ items: [], page: 0, size: 25, hasNext: false }),
      ),
      http.get("/api/public/launch-availability", () =>
        HttpResponse.json({
          memberSignup: true,
          officeAdmission: true,
          customerIntake: false,
          customerEmailVerification: false,
        }),
      ),
    );
    renderOffice(<CustomerListScreen />, { role: "AGENT" });
    expect(
      await screen.findByText(
        "등록된 고객이 없습니다. 지금은 고객 자료 등록이 열려 있지 않아 새로 등록할 수 없습니다.",
      ),
    ).not.toBeNull();
    expect(screen.queryByText(/고객 등록 버튼으로 첫 고객을 등록해 주세요/)).toBeNull();
  });

  it("불러오는 동안 로딩을 보여주고 고객 행과 역할 배지를 표시한다", async () => {
    renderOffice(<CustomerListScreen />, { role: "AGENT" });
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
    const link = (await screen.findAllByRole("link", { name: "김수요" }))[0] as HTMLElement;
    const row = link.closest("tr") as HTMLElement;
    expect(within(row).getByText("개인")).not.toBeNull();
    expect(within(row).getByText("수요 고객")).not.toBeNull();
    expect(within(row).getByText("소유자")).not.toBeNull();
    const corporate = screen.getByRole("link", { name: "박법인" }).closest("tr") as HTMLElement;
    expect(within(corporate).getByText("법인")).not.toBeNull();
  });

  it("검색 결과 건수는 1만 명까지만 세고, 넘으면 정확한 건수를 따로 요청할 때만 센다", async () => {
    const countRequests: Array<{ criteria: SearchCriteria; limit?: number }> = [];
    server.use(
      http.post("/api/customers/count", async ({ request }) => {
        expect(new URL(request.url).search).toBe("");
        const body = (await request.json()) as { criteria: SearchCriteria; limit?: number };
        countRequests.push(body);
        if (body.limit === undefined) {
          return HttpResponse.json({
            totalElements: 12_345,
            capped: false,
            countedAt: "2026-12-15T20:31:07+09:00",
          });
        }
        return body.criteria.role
          ? HttpResponse.json({ totalElements: body.limit, capped: true })
          : HttpResponse.json({ totalElements: 2, capped: false });
      }),
    );
    const user = userEvent.setup();
    renderOffice(<CustomerListScreen />, { role: "AGENT" });
    expect((await screen.findAllByRole("link", { name: "김수요" })).length).toBeGreaterThan(0);
    expect(await screen.findByText("총 2건")).toBeTruthy();
    expect(countRequests).toEqual([{ criteria: {}, limit: 10_000 }]);

    await user.selectOptions(screen.getByLabelText("역할"), "OWNER");
    expect(await screen.findByText("10,000명 이상")).toBeTruthy();
    expect(screen.queryByText(/^총 /)).toBeNull();
    expect(countRequests.at(-1)).toEqual({ criteria: { role: "OWNER" }, limit: 10_000 });
    await user.click(screen.getByRole("button", { name: "정확한 건수 보기" }));
    expect(await screen.findByText("총 12,345건")).toBeTruthy();
    // 서버가 잠시 다시 쓴 정확한 건수일 수 있어 센 시각을 함께 보여주고, 상한 안내는 감춘다.
    expect(screen.getByText("20:31 기준")).toBeTruthy();
    expect(screen.queryByText("10,000명 이상")).toBeNull();
    expect(screen.getByRole("button", { name: "정확한 건수 다시 세기" })).toBeTruthy();
    expect(countRequests.at(-1)).toEqual({ criteria: { role: "OWNER" } });

    // 조건을 바꾸면 정확한 건수는 사용자가 다시 요청할 때만 센다.
    await user.click(screen.getByRole("switch", { name: "보관 고객 보기" }));
    expect(await screen.findByText("10,000명 이상")).toBeTruthy();
    expect(countRequests.filter((request) => request.limit === undefined)).toHaveLength(1);
  });

  it("다시 세기에서 서버가 최근에 센 결과를 다시 주면 같은 기준 시각임을 알리고, 새로 세면 알리지 않는다", async () => {
    const countedAts = [
      "2026-12-15T20:31:07+09:00",
      "2026-12-15T20:31:07+09:00",
      "2026-12-15T20:32:10+09:00",
    ];
    let exactRequests = 0;
    server.use(
      http.post("/api/customers/count", async ({ request }) => {
        const body = (await request.json()) as { limit?: number };
        if (body.limit !== undefined) {
          return HttpResponse.json({ totalElements: body.limit, capped: true });
        }
        const countedAt = countedAts[Math.min(exactRequests, countedAts.length - 1)];
        exactRequests += 1;
        return HttpResponse.json({ totalElements: 12_345, capped: false, countedAt });
      }),
    );
    const user = userEvent.setup();
    renderOffice(<CustomerListScreen />, { role: "AGENT" });
    await user.click(await screen.findByRole("button", { name: "정확한 건수 보기" }));
    expect(await screen.findByText("20:31 기준")).toBeTruthy();
    expect(screen.queryByText(/최근에 센 결과라/)).toBeNull();

    await user.click(screen.getByRole("button", { name: "정확한 건수 다시 세기" }));
    expect(
      await screen.findByText(
        "최근에 센 결과라 20:31 기준 건수를 그대로 보여줍니다. 잠시 뒤 다시 누르면 새로 셉니다.",
      ),
    ).toBeTruthy();
    expect(exactRequests).toBe(2);

    await user.click(screen.getByRole("button", { name: "정확한 건수 다시 세기" }));
    expect(await screen.findByText("20:32 기준")).toBeTruthy();
    expect(screen.queryByText(/최근에 센 결과라/)).toBeNull();
    expect(exactRequests).toBe(3);
  });

  it("다시 세기가 실패하면 직전 결과가 남아 있어도 최근 결과 안내를 하지 않는다", async () => {
    let exactRequests = 0;
    server.use(
      http.post("/api/customers/count", async ({ request }) => {
        const body = (await request.json()) as { limit?: number };
        if (body.limit !== undefined) {
          return HttpResponse.json({ totalElements: body.limit, capped: true });
        }
        exactRequests += 1;
        if (exactRequests === 1) {
          return HttpResponse.json({
            totalElements: 12_345,
            capped: false,
            countedAt: "2026-12-15T20:31:07+09:00",
          });
        }
        return exactRequests === 2 ? mockErrors.server() : mockErrors.rateLimited(30);
      }),
    );
    const user = userEvent.setup();
    renderOffice(<CustomerListScreen />, { role: "AGENT" });
    await user.click(await screen.findByRole("button", { name: "정확한 건수 보기" }));
    expect(await screen.findByText("20:31 기준")).toBeTruthy();

    // 서버 오류: 다시 확인 버튼만 남고 최근 결과 안내는 없다.
    await user.click(screen.getByRole("button", { name: "정확한 건수 다시 세기" }));
    expect(await screen.findByRole("button", { name: "정확한 건수 다시 확인" })).toBeTruthy();
    expect(screen.queryByText(/최근에 센 결과라/)).toBeNull();

    // 요청 과다(긴 대기): 대기 안내만 있고 최근 결과 안내는 없다.
    await user.click(screen.getByRole("button", { name: "정확한 건수 다시 확인" }));
    expect(await screen.findByText(/30초 뒤 다시 눌러 주세요/)).toBeTruthy();
    expect(screen.queryByText(/최근에 센 결과라/)).toBeNull();
  });

  it("상한 경계: 상한 미만·상한과 같은 정확 건수·상한 초과·capped 없는 이전 응답을 구분한다", async () => {
    const responses: Record<string, object> = {
      OWNER: { totalElements: 9_999, capped: false },
      OCCUPANT: { totalElements: 10_000, capped: false },
      OTHER: { totalElements: 10_000, capped: true },
      DEMAND: { totalElements: 10_000 },
    };
    server.use(
      http.post("/api/customers/count", async ({ request }) => {
        const body = (await request.json()) as { criteria: SearchCriteria; limit?: number };
        const role = body.criteria.role;
        return HttpResponse.json(
          role && responses[role] ? responses[role] : { totalElements: 2, capped: false },
        );
      }),
    );
    const user = userEvent.setup();
    renderOffice(<CustomerListScreen />, { role: "AGENT" });
    expect(await screen.findByText("총 2건")).toBeTruthy();
    const roleSelect = screen.getByLabelText("역할");

    for (const [role, text, capped] of [
      ["OWNER", "총 9,999건", false],
      ["OCCUPANT", "총 10,000건", false],
      ["OTHER", "10,000명 이상", true],
      ["DEMAND", "총 10,000건", false],
    ] as const) {
      await user.selectOptions(roleSelect, role);
      expect(await screen.findByText(text)).toBeTruthy();
      expect(screen.queryByText("10,000명 이상") !== null).toBe(capped);
      expect(screen.queryByRole("button", { name: "정확한 건수 보기" }) !== null).toBe(capped);
    }
  });

  it("정확한 건수 계산이 몰려 거절되면 알려준 시간 뒤 두 번까지만 다시 요청하고 안내한다", async () => {
    let exactRequests = 0;
    server.use(
      http.post("/api/customers/count", async ({ request }) => {
        const body = (await request.json()) as { criteria: SearchCriteria; limit?: number };
        if (body.limit !== undefined) {
          return HttpResponse.json({ totalElements: body.limit, capped: true });
        }
        exactRequests++;
        return HttpResponse.json(
          {
            code: "RATE_LIMITED",
            message: "요청이 많습니다.",
            traceId: "trace-count",
            retryAfterSeconds: 1,
          },
          { status: 429 },
        );
      }),
    );
    const user = userEvent.setup();
    renderOffice(<CustomerListScreen />, { role: "AGENT" });
    await user.click(await screen.findByRole("button", { name: "정확한 건수 보기" }));
    expect(screen.getByRole("button", { name: "정확한 건수 계산 중" })).toHaveProperty(
      "disabled",
      true,
    );
    expect(
      await screen.findByText(
        "건수 계산 요청이 많습니다. 1초 뒤 다시 눌러 주세요.",
        {},
        { timeout: 5_000 },
      ),
    ).toBeTruthy();
    expect(exactRequests).toBe(3);
    expect(screen.getByRole("button", { name: "정확한 건수 다시 확인" })).toBeTruthy();
    expect(screen.getAllByRole("link", { name: "김수요" }).length).toBeGreaterThan(0);
  });

  it("정확한 건수 계산 시간 초과(긴 대기)는 자동으로 다시 하지 않고 조건을 좁히도록 안내한다", async () => {
    let exactRequests = 0;
    server.use(
      http.post("/api/customers/count", async ({ request }) => {
        const body = (await request.json()) as { criteria: SearchCriteria; limit?: number };
        if (body.limit !== undefined) {
          return HttpResponse.json({ totalElements: body.limit, capped: true });
        }
        exactRequests++;
        return HttpResponse.json(
          {
            code: "RATE_LIMITED",
            message: "요청이 많습니다.",
            traceId: "t",
            retryAfterSeconds: 60,
          },
          { status: 429 },
        );
      }),
    );
    const user = userEvent.setup();
    renderOffice(<CustomerListScreen />, { role: "AGENT" });
    await user.click(await screen.findByRole("button", { name: "정확한 건수 보기" }));
    expect(
      await screen.findByText(
        "정확한 건수 계산이 오래 걸려 멈췄습니다. 검색 조건을 좁히거나 60초 뒤 다시 눌러 주세요.",
      ),
    ).toBeTruthy();
    expect(exactRequests).toBe(1);
  });

  it("정확한 건수 계산이 한 번 거절돼도 잠시 뒤 다시 받아 보여준다", async () => {
    let exactRequests = 0;
    server.use(
      http.post("/api/customers/count", async ({ request }) => {
        const body = (await request.json()) as { criteria: SearchCriteria; limit?: number };
        if (body.limit !== undefined) {
          return HttpResponse.json({ totalElements: body.limit, capped: true });
        }
        exactRequests++;
        if (exactRequests === 1) {
          return HttpResponse.json(
            {
              code: "RATE_LIMITED",
              message: "요청이 많습니다.",
              traceId: "t",
              retryAfterSeconds: 1,
            },
            { status: 429 },
          );
        }
        return HttpResponse.json({ totalElements: 12_345 });
      }),
    );
    const user = userEvent.setup();
    renderOffice(<CustomerListScreen />, { role: "AGENT" });
    await user.click(await screen.findByRole("button", { name: "정확한 건수 보기" }));
    expect(await screen.findByText("총 12,345건", {}, { timeout: 4_000 })).toBeTruthy();
    expect(exactRequests).toBe(2);
    expect(screen.queryByText(/건수 계산 요청이 많습니다/)).toBeNull();
  });

  it("연락처가 있는 행에만 전화 연결을 붙인다", async () => {
    server.use(
      http.post("/api/customers/slice", () =>
        HttpResponse.json({
          items: [
            {
              customerId: 401,
              name: "전화고객",
              isCorporation: false,
              phone: "010-9999-0000",
              roles: ["DEMAND"],
              deletedAt: null,
              updatedAt: "2026-11-01T09:00:00+09:00",
              officeId: 12,
              createdAt: "2026-10-01T09:00:00+09:00",
              version: 1,
            },
            {
              customerId: 402,
              name: "번호없는고객",
              isCorporation: false,
              phone: null,
              roles: ["DEMAND"],
              deletedAt: null,
              updatedAt: "2026-11-01T09:00:00+09:00",
              officeId: 12,
              createdAt: "2026-10-01T09:00:00+09:00",
              version: 1,
            },
            {
              customerId: 403,
              name: "형식불량고객",
              isCorporation: false,
              phone: "미확인",
              roles: ["DEMAND"],
              deletedAt: null,
              updatedAt: "2026-11-01T09:00:00+09:00",
              officeId: 12,
              createdAt: "2026-10-01T09:00:00+09:00",
              version: 1,
            },
          ],
          page: 0,
          size: 25,
          hasNext: false,
        }),
      ),
    );
    renderOffice(<CustomerListScreen />, { role: "AGENT" });
    await screen.findByRole("link", { name: "전화고객" });
    const call = screen.getByRole("link", { name: "전화고객님께 전화" });
    expect(call.getAttribute("href")).toBe("tel:01099990000");
    expect(screen.getAllByRole("link", { name: /님께 전화/ })).toHaveLength(1);
    expect(screen.queryByRole("link", { name: "번호없는고객님께 전화" })).toBeNull();
    expect(screen.queryByRole("link", { name: "형식불량고객님께 전화" })).toBeNull();
  });

  it("정렬을 고르면 정렬 기준을 서버에 보낸다", async () => {
    const requests: SearchCriteria[] = [];
    server.use(
      http.post("/api/customers/slice", async ({ request }) => {
        requests.push(await readSearchCriteria(request));
        return HttpResponse.json({ items: [], page: 0, size: 25, hasNext: false });
      }),
    );
    const user = userEvent.setup();
    renderOffice(<CustomerListScreen />, { role: "AGENT" });
    await screen.findByText(/등록된 고객이 없습니다/);
    await user.selectOptions(screen.getByLabelText("정렬"), "name,asc");
    await waitFor(() => expect(requests.some((item) => item.sort === "name,asc")).toBe(true));
  });

  it("정렬을 다시 선택하면 응답을 기다리던 목록 요청을 취소한다", async () => {
    const emptyPage = { items: [], page: 0, size: 25, hasNext: false };
    const canceled = vi.fn();
    const requested = vi.fn();
    server.use(
      http.post("/api/customers/slice", async ({ request }) => {
        if ((await readSearchCriteria(request)).sort === "name,asc") {
          requested();
          await new Promise<void>((resolve) =>
            request.signal.addEventListener(
              "abort",
              () => {
                canceled();
                resolve();
              },
              { once: true },
            ),
          );
        }
        return HttpResponse.json(emptyPage);
      }),
    );
    const user = userEvent.setup();
    renderOffice(<CustomerListScreen />, { role: "AGENT" });
    await screen.findByText(/등록된 고객이 없습니다/);
    const sort = screen.getByLabelText("정렬") as HTMLSelectElement;
    const initialValue = sort.value;
    await user.selectOptions(sort, "name,asc");
    await waitFor(() => expect(requested).toHaveBeenCalledOnce());
    await user.selectOptions(sort, initialValue);
    await waitFor(() => expect(canceled).toHaveBeenCalledOnce());
    expect(await screen.findByText(/등록된 고객이 없습니다/)).not.toBeNull();
  });

  it("고객이 없으면 빈 목록 안내를 보여준다", async () => {
    setMockCustomerState({ customers: [] });
    renderOffice(<CustomerListScreen />, { role: "AGENT" });
    expect(await screen.findByText(/등록된 고객이 없습니다/)).not.toBeNull();
  });

  it("검색어를 요청 본문에만 담고 실패해도 기존 조회 주소에 넣지 않는다", async () => {
    const get = vi.fn(({ request }: { request: Request }) => {
      expect(new URL(request.url).searchParams.has("keyword")).toBe(false);
      return HttpResponse.json({ items: [], page: 0, size: 25, totalElements: 0 });
    });
    let searchFailures = 0;
    const search = vi.fn(async ({ request }: { request: Request }) => {
      expect(new URL(request.url).search).toBe("");
      const body = (await request.json()) as {
        criteria?: { keyword?: string };
        page: number;
        size: number;
      };
      if (!body.criteria?.keyword) {
        return HttpResponse.json({ items: [], page: 0, size: 25, hasNext: false });
      }
      searchFailures += 1;
      expect(body).toEqual({
        criteria: { keyword: "시험 고객 연락처" },
        page: 0,
        size: 25,
      });
      return mockErrors.server();
    });
    server.use(http.get("/api/customers", get), http.post("/api/customers/slice", search));
    const user = userEvent.setup();
    renderOffice(<CustomerListScreen />, { role: "AGENT" });
    await screen.findByText(/등록된 고객이 없습니다/);
    await user.type(screen.getByRole("searchbox", { name: "고객 검색" }), "시험 고객 연락처");
    await user.click(screen.getByRole("button", { name: "검색" }));
    expect(await screen.findByText(/일시적인 오류가 발생했습니다/)).not.toBeNull();
    expect(get).not.toHaveBeenCalled();
    expect(searchFailures).toBe(1);
  });

  it("조회가 실패하면 목록 안에 오류와 다시 시도 버튼을 보여준다", async () => {
    server.use(http.post("/api/customers/slice", () => mockErrors.server()));
    const user = userEvent.setup();
    renderOffice(<CustomerListScreen />, { role: "AGENT" });
    expect(await screen.findByText(/일시적인 오류가 발생했습니다/)).not.toBeNull();
    server.resetHandlers();
    await user.click(screen.getByRole("button", { name: "다시 시도" }));
    expect((await screen.findAllByRole("link", { name: "김수요" })).length).toBeGreaterThan(0);
  });

  it("권한이 없으면 권한 없음 화면을 보여준다", async () => {
    server.use(http.post("/api/customers/slice", () => mockErrors.forbidden()));
    renderOffice(<CustomerListScreen />, { role: "AGENT" });
    expect(await screen.findByText("접근 권한이 없습니다")).not.toBeNull();
  });

  it("요청이 많으면 대기 안내를 보여준다", async () => {
    server.use(http.post("/api/customers/slice", () => mockErrors.rateLimited(20)));
    renderOffice(<CustomerListScreen />, { role: "AGENT" });
    expect(await screen.findByText("요청이 너무 많습니다")).not.toBeNull();
  });

  it("역할 필터와 검색어와 보관 보기를 조회 조건으로 보낸다", async () => {
    const requests: SearchCriteria[] = [];
    server.use(
      http.post("/api/customers/slice", async ({ request }) => {
        requests.push(await readSearchCriteria(request));
        return HttpResponse.json({ items: [], page: 0, size: 25, hasNext: false });
      }),
    );
    const user = userEvent.setup();
    renderOffice(<CustomerListScreen />, { role: "AGENT" });
    await screen.findByText(/등록된 고객이 없습니다/);
    await user.selectOptions(screen.getByLabelText("역할"), "OWNER");
    await waitFor(() => expect(requests.some((item) => item.role === "OWNER")).toBe(true));
    await user.type(screen.getByRole("searchbox"), "김");
    await user.click(screen.getByRole("button", { name: "검색" }));
    await waitFor(() => expect(requests.at(-1)).toMatchObject({ keyword: "김", role: "OWNER" }));
    await user.click(screen.getByRole("switch", { name: "보관 고객 보기" }));
    await waitFor(() => expect(requests.at(-1)).toMatchObject({ keyword: "김", archived: true }));
    expect(await screen.findByText("보관된 고객이 없습니다.")).not.toBeNull();
  });

  it("보관 고객 행에는 보관 배지를 표시한다", async () => {
    server.use(
      http.post("/api/customers/slice", () =>
        HttpResponse.json({
          items: [
            {
              customerId: 400,
              name: "보관된고객",
              isCorporation: false,
              phone: null,
              roles: ["OTHER"],
              deletedAt: "2026-11-01T09:00:00+09:00",
              updatedAt: "2026-11-01T09:00:00+09:00",
              officeId: 12,
              createdAt: "2026-10-01T09:00:00+09:00",
              version: 2,
            },
          ],
          page: 0,
          size: 25,
          hasNext: false,
        }),
      ),
    );
    renderOffice(<CustomerListScreen />, { role: "OWNER" });
    const row = (await screen.findByRole("link", { name: "보관된고객" })).closest(
      "tr",
    ) as HTMLElement;
    expect(within(row).getByText("보관")).not.toBeNull();
    expect(within(row).getByRole("checkbox").hasAttribute("disabled")).toBe(true);
  });

  it("대표가 두 고객을 고르면 병합 링크가 나타나고 세 번째 선택은 막힌다", async () => {
    const user = userEvent.setup();
    renderOffice(<CustomerListScreen />, { role: "OWNER" });
    await screen.findByRole("link", { name: "박법인" });
    expect(screen.queryByRole("link", { name: "선택한 두 고객 병합" })).toBeNull();
    await user.click(screen.getAllByRole("checkbox", { name: "김수요 선택" })[0] as HTMLElement);
    await user.click(screen.getAllByRole("checkbox", { name: "김수요 선택" })[1] as HTMLElement);
    const merge = await screen.findByRole("link", { name: "선택한 두 고객 병합" });
    expect(merge.getAttribute("href")).toBe("/customers/merge?primary=301&merged=302");
    expect(screen.getByRole("checkbox", { name: "박법인 선택" }).hasAttribute("disabled")).toBe(
      true,
    );
  });

  it("대표가 아니면 병합 선택 칸이 없다", async () => {
    renderOffice(<CustomerListScreen />, { role: "AGENT" });
    await screen.findByRole("link", { name: "박법인" });
    expect(screen.queryByRole("checkbox")).toBeNull();
  });
});
