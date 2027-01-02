// @vitest-environment jsdom
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mockErrors } from "@/mocks/error-responses";
import { resetMockBulkJobs, setMockBulkJobsEnabled } from "@/mocks/handlers/bulk-jobs";
import { resetMockCustomerState } from "@/mocks/handlers/customer";
import { resetMockWorkFeatures, setMockWorkFeatures } from "@/mocks/handlers/work-features";
import { server, startMockServer } from "@/mocks/server";
import {
  confirmSessionPrincipalInTab,
  forgetConfirmedSessionPrincipalInTab,
  resetConfirmedSessionPrincipalsForTest,
} from "@/shared/session/session-principal";
import {
  testUrlSearchText,
  trackHistoryReplace,
  visitTestUrl,
} from "@/shared/testing/navigation-search";
import { OfficeAccessSwitch, renderOffice } from "@/shared/testing/office-render";
import type { CustomerFilterParams } from "../api/customer.api";
import { CustomerListRoute } from "./customer-list-route";

vi.mock("next/navigation", async () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/customers",
  useSearchParams: (await import("@/shared/testing/navigation-search")).useTestSearchParams,
}));

let stopServer: () => void;
let stopTracking: () => void;
let paths: string[] = [];
let filters: CustomerFilterParams[] = [];
const record = ({ request }: { request: Request }) => {
  const { pathname } = new URL(request.url);
  paths.push(pathname);
  if (pathname === "/api/customers/filter") {
    void request
      .clone()
      .json()
      .then((body) => filters.push(body as CustomerFilterParams));
  }
};

beforeAll(() => {
  stopServer = startMockServer();
  server.events.on("request:start", record);
});
beforeEach(() => {
  paths = [];
  filters = [];
  visitTestUrl("/customers");
  stopTracking = trackHistoryReplace();
  confirmSessionPrincipalInTab("member", { userId: 7, officeId: 12 });
  setMockWorkFeatures({ listFilters: true });
});
afterEach(() => {
  cleanup();
  stopTracking();
  server.resetHandlers();
  resetMockWorkFeatures();
  resetMockBulkJobs();
  resetMockCustomerState();
  resetConfirmedSessionPrincipalsForTest();
});
afterAll(() => {
  server.events.removeListener("request:start", record);
  stopServer();
});

const customer = (customerId: number, name: string) => ({
  customerId,
  name,
  corporation: false,
  phone: null,
  roles: ["DEMAND"],
  managingMembershipId: 2,
  managingMemberName: "이중개",
  deletedAt: null,
  createdAt: "2026-11-10T09:00:00+09:00",
  updatedAt: "2026-11-10T09:00:00+09:00",
  version: 1,
});

const notice = () => screen.findByText(/^쓸 수 없는 조건은 빼고 찾았습니다/);

async function openPanel(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: /^상세 조건 (열기|\d+개 적용 중)$/ }));
  return screen.findByRole("form", { name: "상세 조건" });
}

/** 월세를 희망하는 고객만 거른다. */
async function applyMonthly(user: ReturnType<typeof userEvent.setup>) {
  const panel = await openPanel(user);
  await user.selectOptions(within(panel).getByLabelText("희망 거래유형"), "MONTHLY");
  await user.click(within(panel).getByRole("button", { name: "조건 적용" }));
}

describe("고객 목록 상세 조건", () => {
  it.each<[string, Record<string, boolean> | null]>([
    ["기능 이름이 없는 서버", {}],
    ["기능이 꺼진 서버", { listFilters: false }],
    ["기능 묶음이 없는 이전 서버", null],
  ])("%s에서는 기존 목록만 보이고 주소의 상세 조건도 쓰지 않는다", async (_name, features) => {
    setMockWorkFeatures(features);
    visitTestUrl("/customers?dealType=MONTHLY&budgetMin=100&manager=2");
    const { queryClient } = renderOffice(<CustomerListRoute />, { role: "OWNER" });
    expect(await screen.findByRole("link", { name: "박법인" })).not.toBeNull();
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(screen.queryByRole("button", { name: /상세 조건/ })).toBeNull();
    expect((await notice()).textContent).toContain("상세 조건 전체");
    expect(window.location.search).toBe("");
    expect(paths).toContain("/api/customers/slice");
    expect(paths).not.toContain("/api/customers/filter");
  });

  it("검색어와 역할만으로 찾을 때는 기존 목록 조회를 쓴다", async () => {
    const user = userEvent.setup();
    const { queryClient } = renderOffice(<CustomerListRoute />, { role: "OWNER" });
    await screen.findByRole("button", { name: "상세 조건 열기" });
    await user.selectOptions(screen.getByLabelText("역할"), "OWNER");
    await user.type(screen.getByRole("searchbox"), "박법{Enter}");
    expect(await screen.findByRole("link", { name: "박법인" })).not.toBeNull();
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(paths).not.toContain("/api/customers/filter");
  });

  it("예산을 원 단위로 보내고, 전체 건수 없이 담당자를 보인다", async () => {
    const user = userEvent.setup();
    renderOffice(<CustomerListRoute />, { role: "OWNER" });
    const panel = await openPanel(user);
    expect(within(panel).getByLabelText(/최소 보증금/)).toHaveProperty("disabled", true);
    await user.selectOptions(within(panel).getByLabelText("희망 거래유형"), "MONTHLY");
    expect(within(panel).getByText("보증금 기준이며 월세액은 비교하지 않습니다.")).not.toBeNull();
    await user.type(within(panel).getByLabelText("희망 지역"), "성북");
    await user.type(within(panel).getByLabelText(/최소 보증금/), "2000");
    await user.type(within(panel).getByLabelText(/최대 보증금/), "1000");
    await user.click(within(panel).getByRole("button", { name: "조건 적용" }));
    expect(within(panel).getByRole("alert").textContent).toContain("최대 예산을");
    expect(filters).toHaveLength(0);

    await user.clear(within(panel).getByLabelText(/최대 보증금/));
    await user.type(within(panel).getByLabelText(/최대 보증금/), "5000");
    await user.click(within(panel).getByRole("button", { name: "조건 적용" }));
    await waitFor(() =>
      expect(filters.at(-1)).toEqual({
        criteria: {
          dealType: "MONTHLY",
          region: "성북",
          budgetMin: 20_000_000,
          budgetMax: 50_000_000,
        },
        cursor: null,
        size: 25,
      }),
    );
    expect(await screen.findByRole("columnheader", { name: "담당자" })).not.toBeNull();
    expect(await screen.findByRole("link", { name: "김수요" })).not.toBeNull();
    expect(screen.queryByText(/^총 /)).toBeNull();
    expect(screen.getByLabelText("정렬")).toHaveProperty("disabled", true);
    expect(testUrlSearchText()).not.toContain("성북");

    await user.click(screen.getByRole("button", { name: "상세 조건 지우기" }));
    expect(await screen.findByRole("button", { name: "상세 조건 닫기" })).not.toBeNull();
    expect(screen.queryByRole("columnheader", { name: "담당자" })).toBeNull();
  });

  it("따로 찾은 두 고객을 병합할 수 있게 검색어와 조건을 바꿔도 선택을 유지하고 하나씩 뺄 수 있다", async () => {
    const user = userEvent.setup();
    renderOffice(<CustomerListRoute />, { role: "OWNER" });
    await user.click(await screen.findByRole("checkbox", { name: "박법인 선택" }));
    expect(screen.queryByText("지금 목록에 없는 병합 선택")).toBeNull();

    // 상세 조건으로 목록을 바꾸면 고른 고객은 이름과 연락처로 남는다.
    await applyMonthly(user);
    await user.click(await screen.findByRole("checkbox", { name: "김수요 선택" }));
    const hidden = await screen.findByRole("list", { name: "지금 목록에 없는 병합 선택" });
    expect(within(hidden).getAllByRole("listitem")).toHaveLength(1);
    expect(hidden.textContent).toContain("박법인 02-123-4567");
    expect(screen.getByRole("link", { name: "선택한 두 고객 병합" }).getAttribute("href")).toBe(
      "/customers/merge?primary=303&merged=301",
    );

    // 검색어와 보관 여부를 바꿔도 둘 다 남는다.
    await user.type(screen.getByRole("searchbox"), "없는이름{Enter}");
    await user.click(screen.getByRole("switch", { name: "보관 고객 보기" }));
    await waitFor(() =>
      expect(
        within(screen.getByRole("list", { name: "지금 목록에 없는 병합 선택" })).getAllByRole(
          "listitem",
        ),
      ).toHaveLength(2),
    );

    await user.click(screen.getByRole("button", { name: "박법인 02-123-4567 병합 선택에서 빼기" }));
    expect(
      within(screen.getByRole("list", { name: "지금 목록에 없는 병합 선택" })).getAllByRole(
        "listitem",
      ),
    ).toHaveLength(1);
    expect(screen.queryByRole("link", { name: "선택한 두 고객 병합" })).toBeNull();
    expect(document.activeElement?.textContent).toContain("두 명을 선택해 병합할 수 있습니다");
    await user.click(screen.getByRole("button", { name: /^김수요 .*병합 선택에서 빼기$/ }));
    expect(screen.queryByText("지금 목록에 없는 병합 선택")).toBeNull();
  });

  it("상세 조건으로 좁힌 목록에서는 담당자를 직접 고른 고객에게만 바꾼다", async () => {
    setMockBulkJobsEnabled(true);
    const user = userEvent.setup();
    renderOffice(<CustomerListRoute />, { role: "OWNER" });
    await applyMonthly(user);
    await user.click(await screen.findByRole("checkbox", { name: "김수요 선택" }));
    const button = screen.getByRole("button", { name: "담당자 변경" });
    await waitFor(() => expect(button.getAttribute("aria-disabled")).toBeNull());
    await user.click(button);
    const dialog = await screen.findByRole("dialog");
    // 서버 작업은 상세 조건을 모르므로 조건에 맞는 전체를 고르면 보이는 것보다 많은 고객이 바뀐다.
    expect(within(dialog).getByRole("radio", { name: "지금 조건에 맞는 전체" })).toHaveProperty(
      "disabled",
      true,
    );
    expect(within(dialog).getByRole("radio", { name: /^직접 고른 1명/ })).toHaveProperty(
      "checked",
      true,
    );
    expect(within(dialog).getByText(/전체를 한 번에 바꿀 수 없습니다/)).not.toBeNull();
  });

  it("일부만 찾은 응답은 없다고 단정하지 않고 더 찾기로 이어서 찾는다", async () => {
    server.use(
      http.post("/api/customers/filter", async ({ request }) => {
        const { cursor } = (await request.json()) as CustomerFilterParams;
        return HttpResponse.json(
          cursor === "more"
            ? { items: [customer(9, "늦게찾은고객")], nextCursor: null, hasNext: false }
            : { items: [], nextCursor: "more", hasNext: true, partial: true, emptyReason: null },
        );
      }),
    );
    const user = userEvent.setup();
    renderOffice(<CustomerListRoute />, { role: "AGENT" });
    await applyMonthly(user);
    expect(await screen.findByText(/일부만 찾아봤습니다/)).not.toBeNull();
    expect(screen.getByText(/지금까지 찾아본 고객 중에는/)).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "더 찾기" }));
    expect(await screen.findByRole("link", { name: "늦게찾은고객" })).not.toBeNull();
    expect(screen.queryByText(/일부만 찾아봤습니다/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "이전" }));
    expect(await screen.findByText(/일부만 찾아봤습니다/)).not.toBeNull();
  });

  it("뒤로 가면 상세 조건과 보던 쪽을 되살리고, 기능을 확인하기 전에 조건 없는 목록을 부르지 않는다", async () => {
    server.use(
      http.post("/api/customers/filter", async ({ request }) => {
        const { cursor } = (await request.json()) as CustomerFilterParams;
        return HttpResponse.json(
          cursor === "second"
            ? { items: [customer(2, "둘째쪽고객")], nextCursor: null, hasNext: false }
            : { items: [customer(1, "첫쪽고객")], nextCursor: "second", hasNext: true },
        );
      }),
    );
    const user = userEvent.setup();
    renderOffice(<CustomerListRoute />, { role: "AGENT" });
    await applyMonthly(user);
    await screen.findByRole("link", { name: "첫쪽고객" });
    await user.click(screen.getByRole("button", { name: "다음" }));
    await screen.findByRole("link", { name: "둘째쪽고객" });
    expect(window.location.search).toContain("dealType=MONTHLY");
    expect(window.location.search).not.toContain("second");

    cleanup();
    paths = [];
    renderOffice(<CustomerListRoute />, { role: "AGENT" });
    expect(await screen.findByRole("link", { name: "둘째쪽고객" })).not.toBeNull();
    expect(screen.getByRole("button", { name: "상세 조건 1개 적용 중" })).not.toBeNull();
    expect(paths).not.toContain("/api/customers/slice");
    await user.click(screen.getByRole("button", { name: "이전" }));
    expect(await screen.findByRole("link", { name: "첫쪽고객" })).not.toBeNull();
  });

  it.each([
    ["dealType=JEONSE&budgetMin=50000&budgetMax=10000", "예산 범위", { dealType: "JEONSE" }],
    ["dealType=JEONSE&budgetMin=-1", "최소 예산", { dealType: "JEONSE" }],
    ["manager=2&budgetMax=10000", "예산(거래유형 없음)", { managingMembershipId: 2 }],
    ["manager=2&dealType=RENT", "희망 거래유형", { managingMembershipId: 2 }],
  ])("주소의 잘못된 조건 %s는 빼고 알린다", async (search, label, criteria) => {
    visitTestUrl(`/customers?${search}`);
    const { queryClient } = renderOffice(<CustomerListRoute />, { role: "OWNER" });
    expect((await notice()).textContent).toContain(label);
    await waitFor(() => expect(filters).toHaveLength(1));
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(filters.map((item) => item.criteria)).toEqual([criteria]);
    const left = new URLSearchParams(window.location.search);
    expect([left.has("budgetMin"), left.has("budgetMax")]).toEqual([false, false]);
    expect(paths).not.toContain("/api/customers/slice");
  });

  it("쓸 수 있는 조건이 하나도 없으면 상세 조건 조회를 보내지 않고 기본 목록을 보인다", async () => {
    visitTestUrl("/customers?budgetMin=50000&budgetMax=10000");
    const { queryClient } = renderOffice(<CustomerListRoute />, { role: "OWNER" });
    expect((await notice()).textContent).toContain("예산");
    expect(await screen.findByRole("link", { name: "박법인" })).not.toBeNull();
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(filters).toHaveLength(0);
    expect(window.location.search).toBe("");
  });

  it("상세 조건 조회가 403이면 조건을 지우고 기본 목록으로 돌아갈 수 있다", async () => {
    server.use(http.post("/api/customers/filter", () => mockErrors.forbidden()));
    const user = userEvent.setup();
    renderOffice(<CustomerListRoute />, { role: "AGENT" });
    await applyMonthly(user);
    expect(
      await screen.findByRole("heading", { name: "상세 조건으로 찾을 수 없습니다" }),
    ).not.toBeNull();
    expect(screen.getByRole("searchbox")).not.toBeNull();
    expect(screen.getByRole("button", { name: "상세 조건 지우기" })).not.toBeNull();
    expect(screen.queryByRole("table")).toBeNull();

    await user.click(screen.getByRole("button", { name: "조건 지우고 기본 목록 보기" }));
    expect(await screen.findByRole("link", { name: "박법인" })).not.toBeNull();
    expect(window.location.search).toBe("");
    const panel = await openPanel(user);
    expect(within(panel).getByLabelText("희망 거래유형")).toHaveProperty("value", "");
    expect(filters).toHaveLength(1);
  });

  it("기본 목록도 403이면 권한 안내만 보인다", async () => {
    server.use(
      http.post("/api/customers/filter", () => mockErrors.forbidden()),
      http.post("/api/customers/slice", () => mockErrors.forbidden()),
    );
    visitTestUrl("/customers?dealType=MONTHLY");
    const user = userEvent.setup();
    renderOffice(<CustomerListRoute />, { role: "AGENT" });
    await user.click(await screen.findByRole("button", { name: "조건 지우고 기본 목록 보기" }));
    expect(await screen.findByRole("heading", { name: "접근 권한이 없습니다" })).not.toBeNull();
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.queryByRole("button", { name: /상세 조건|조건 지우고/ })).toBeNull();
  });

  it("역할을 모르는 동안에는 되살린 상세 조건을 주소에 두고 어떤 목록도 부르지 않는다", async () => {
    visitTestUrl("/customers?dealType=MONTHLY");
    const user = userEvent.setup();
    renderOffice(
      <OfficeAccessSwitch
        before={{ role: null, officeId: 12 }}
        after={{ role: "AGENT", officeId: 12 }}
      >
        <CustomerListRoute />
      </OfficeAccessSwitch>,
    );
    await delay(100);
    expect(paths.filter((path) => path.startsWith("/api/customers"))).toEqual([]);
    expect(window.location.search).toBe("?dealType=MONTHLY");
    await user.click(screen.getByRole("button", { name: "접근 상태 바꾸기" }));
    await waitFor(() =>
      expect(filters.map((item) => item.criteria)).toEqual([{ dealType: "MONTHLY" }]),
    );
    expect(paths).not.toContain("/api/customers/slice");
  });

  it.each(["계정", "사무소"])(
    "%s가 바뀌면 검색어·이어 보던 위치·병합 대상의 이름과 전화번호를 남기지 않는다",
    async (changed) => {
      const user = userEvent.setup();
      const { queryClient } = renderOffice(
        <OfficeAccessSwitch
          before={{ role: "OWNER", officeId: 12 }}
          after={{ role: "OWNER", officeId: 13 }}
        >
          <CustomerListRoute />
        </OfficeAccessSwitch>,
      );
      await user.click(await screen.findByRole("checkbox", { name: "박법인 선택" }));
      server.use(
        http.post("/api/customers/filter", async ({ request }) => {
          const { cursor } = (await request.json()) as CustomerFilterParams;
          return HttpResponse.json(
            cursor
              ? { items: [customer(2, "둘째쪽고객")], nextCursor: null, hasNext: false }
              : { items: [customer(1, "첫쪽고객")], nextCursor: "second", hasNext: true },
          );
        }),
      );
      await applyMonthly(user);
      await user.type(screen.getByRole("searchbox"), "쪽고객{Enter}");
      await waitFor(() => expect(filters.at(-1)?.criteria.keyword).toBe("쪽고객"));
      await screen.findByRole("link", { name: "첫쪽고객" });
      await user.click(screen.getByRole("button", { name: "다음" }));
      await screen.findByRole("link", { name: "둘째쪽고객" });
      expect(
        screen.getByRole("list", { name: "지금 목록에 없는 병합 선택" }).textContent,
      ).toContain("박법인 02-123-4567");

      // 바뀐 계정이나 사무소의 서버는 다른 고객을 돌려준다.
      const bodies: unknown[] = [];
      server.use(
        http.post("/api/customers/slice", async ({ request }) => {
          bodies.push(await request.json());
          const { corporation, ...item } = customer(9, "새사무소고객");
          return HttpResponse.json({
            items: [{ ...item, isCorporation: corporation, officeId: 13 }],
            page: 0,
            size: 25,
            hasNext: false,
            hasPrevious: false,
            nextCursor: null,
            prevCursor: null,
          });
        }),
      );
      filters = [];
      queryClient.clear();
      if (changed === "계정") {
        act(() => {
          forgetConfirmedSessionPrincipalInTab("member");
          confirmSessionPrincipalInTab("member", { userId: 8, officeId: 12 });
        });
      } else await user.click(screen.getByRole("button", { name: "접근 상태 바꾸기" }));

      expect(await screen.findByRole("link", { name: "새사무소고객" })).not.toBeNull();
      expect(screen.getByRole("searchbox")).toHaveProperty("value", "");
      expect(document.body.textContent).not.toMatch(/박법인|02-123-4567|쪽고객/);
      expect(filters).toHaveLength(0);
      expect(bodies).toEqual([{ criteria: {}, size: 25, page: 0 }]);
      expect(window.location.search).toBe("");
    },
  );

  it("이어 보던 위치를 서버가 거절하면 알리고 첫 쪽부터 다시 읽는다", async () => {
    server.use(
      http.post("/api/customers/filter", async ({ request }) => {
        const { cursor } = (await request.json()) as CustomerFilterParams;
        return cursor
          ? mockErrors.validation([{ field: "cursor", message: "이동 위치를 확인해 주세요." }])
          : HttpResponse.json({ items: [customer(1, "첫쪽고객")], nextCursor: "x", hasNext: true });
      }),
    );
    const user = userEvent.setup();
    renderOffice(<CustomerListRoute />, { role: "AGENT" });
    await applyMonthly(user);
    await screen.findByRole("link", { name: "첫쪽고객" });
    await user.click(screen.getByRole("button", { name: "다음" }));
    expect(await screen.findByText("목록이 바뀌어 처음 쪽으로 돌아갑니다.")).not.toBeNull();
    expect(await screen.findByRole("link", { name: "첫쪽고객" })).not.toBeNull();
    await waitFor(() => expect(filters.map((item) => item.cursor)).toEqual([null, "x", null]));
    await user.click(screen.getByRole("button", { name: "닫기" }));
    expect(screen.queryByText("목록이 바뀌어 처음 쪽으로 돌아갑니다.")).toBeNull();
    expect(filters).toHaveLength(3);
  });
});
