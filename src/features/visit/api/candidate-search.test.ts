// @vitest-environment jsdom
import { HttpResponse, http } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { mockErrors } from "@/mocks/error-responses";
import { mockPropertyListItems, resetMockPropertyState } from "@/mocks/handlers/property";
import { server, startMockServer } from "@/mocks/server";
import { ENTITY_SEARCH_LIMIT } from "@/shared/hooks/use-entity-search";
import {
  PARTIAL_GRANT_FAILED_NOTICE,
  PARTIAL_OWN_FAILED_NOTICE,
  searchVisitCandidates,
} from "./candidate-search";

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  server.resetHandlers();
  resetMockPropertyState();
});

afterAll(() => stopServer());

function ownItem(propertyId: number, name: string) {
  const base = mockPropertyListItems()[0];
  if (!base) throw new Error("mock property missing");
  return { ...base, propertyId, name, address: `서울 ${name}길` };
}

function grantItem(grantId: number, propertyId: number, name: string) {
  return {
    grantId,
    approvalId: 7000 + grantId,
    propertyId,
    ownerOfficeId: 77,
    ownerOfficeName: "행복공인중개사",
    scope: "OFFICE" as const,
    propertyName: name,
    propertyAddress: `부산 ${name}길`,
    categoryName: "오피스텔",
    dealTypes: [],
    approvalValidUntil: "2026-12-31T18:00:00+09:00",
    conditionRegistered: true,
  };
}

type Seen = { sliceBody?: Record<string, unknown>; sliceSearch?: string; grantSearch?: string };

function mockServers(
  own: { items: ReturnType<typeof ownItem>[]; hasNext: boolean } | "fail",
  grants: { items: ReturnType<typeof grantItem>[]; total: number } | "fail",
) {
  const seen: Seen = {};
  server.use(
    http.post("/api/properties/slice", async ({ request }) => {
      seen.sliceBody = (await request.json()) as Record<string, unknown>;
      seen.sliceSearch = new URL(request.url).search;
      if (own === "fail") return mockErrors.server();
      return HttpResponse.json({ items: own.items, page: 0, size: 25, hasNext: own.hasNext });
    }),
    http.get("/api/apply-grants/received", ({ request }) => {
      seen.grantSearch = new URL(request.url).search;
      if (grants === "fail") return mockErrors.server();
      return HttpResponse.json({
        items: grants.items,
        page: 0,
        size: 25,
        totalElements: grants.total,
      });
    }),
  );
  return seen;
}

describe("방문 후보 매물 합친 검색", () => {
  it("자사 매물은 본문으로만 활성 등록 조건과 한도 크기로 묻고 허용받은 매물은 기존 쿼리 계약으로 묻는다", async () => {
    const seen = mockServers({ items: [], hasNext: false }, { items: [], total: 0 });
    await searchVisitCandidates("국민대", new AbortController().signal);
    expect(seen.sliceBody).toMatchObject({
      criteria: { keyword: "국민대", registrationStage: "ACTIVE" },
      size: ENTITY_SEARCH_LIMIT,
    });
    // 고객·매물 키워드는 주소창에 싣지 않는다.
    expect(seen.sliceSearch).toBe("");
    const grantQuery = new URLSearchParams(seen.grantSearch);
    expect(grantQuery.get("keyword")).toBe("국민대");
    expect(grantQuery.get("page")).toBe("0");
    expect(grantQuery.get("size")).toBe(String(ENTITY_SEARCH_LIMIT));
  });

  it("두 출처를 한 목록으로 합치고 출처를 남기며 같은 매물은 우리 사무소 쪽만 남긴다", async () => {
    mockServers(
      { items: [ownItem(1, "가나"), ownItem(2, "다라")], hasNext: false },
      {
        items: [grantItem(31, 2, "다라"), grantItem(32, 9, "마바"), grantItem(33, 9, "마바")],
        total: 3,
      },
    );
    const page = await searchVisitCandidates("매물", new AbortController().signal);
    expect(page.items.map((item) => [item.propertyId, item.source, item.officeName])).toEqual([
      [1, "own", undefined],
      [2, "own", undefined],
      [9, "grant", "행복공인중개사"],
    ]);
    expect(page.hasMore).toBe(false);
    expect(page.notice).toBeUndefined();
  });

  it("어느 쪽이든 더 있으면 더 있다고 알린다", async () => {
    mockServers({ items: [ownItem(1, "가나")], hasNext: true }, { items: [], total: 0 });
    expect((await searchVisitCandidates("가나", new AbortController().signal)).hasMore).toBe(true);
    server.resetHandlers();
    mockServers({ items: [], hasNext: false }, { items: [grantItem(31, 9, "마바")], total: 26 });
    expect((await searchVisitCandidates("마바", new AbortController().signal)).hasMore).toBe(true);
  });

  it("합친 목록은 한쪽 상한(25건)을 넘을 수 있고, 어느 출처든 다음 쪽이 있으면 건수와 관계없이 더 있다고 알린다", async () => {
    const own = Array.from({ length: 25 }, (_, i) => ownItem(100 + i, `자사 ${i}`));
    const grants = Array.from({ length: 25 }, (_, i) => grantItem(300 + i, 500 + i, `허용 ${i}`));
    const run = async (ownHasNext: boolean, grantTotal: number) => {
      server.resetHandlers();
      mockServers({ items: own, hasNext: ownHasNext }, { items: grants, total: grantTotal });
      return searchVisitCandidates("매물", new AbortController().signal);
    };
    // 두 출처 모두 가득 차 있고 자사에 다음 쪽이 있다.
    const both = await run(true, 60);
    expect(both.items).toHaveLength(50);
    expect(both.hasMore).toBe(true);
    // 자사는 끝났고 허용받은 쪽에만 다음 쪽이 있다.
    const grantOnlyMore = await run(false, 26);
    expect(grantOnlyMore.items).toHaveLength(50);
    expect(grantOnlyMore.hasMore).toBe(true);
    // 자사에만 다음 쪽이 있다.
    const ownOnlyMore = await run(true, 25);
    expect(ownOnlyMore.hasMore).toBe(true);
    // 둘 다 끝났으면 50건을 모두 보이고 더 있다고 하지 않는다(완전한 결과).
    const complete = await run(false, 25);
    expect(complete.items).toHaveLength(50);
    expect(complete.hasMore).toBe(false);
  });

  it("한쪽만 실패하면 받은 쪽을 돌려주면서 일부만 찾았다고 알린다", async () => {
    mockServers("fail", { items: [grantItem(31, 9, "마바")], total: 1 });
    const grantOnly = await searchVisitCandidates("마바", new AbortController().signal);
    expect(grantOnly.items.map((item) => item.propertyId)).toEqual([9]);
    expect(grantOnly.notice).toBe(PARTIAL_OWN_FAILED_NOTICE);
    server.resetHandlers();
    mockServers({ items: [ownItem(1, "가나")], hasNext: false }, "fail");
    const ownOnly = await searchVisitCandidates("가나", new AbortController().signal);
    expect(ownOnly.items.map((item) => item.propertyId)).toEqual([1]);
    expect(ownOnly.notice).toBe(PARTIAL_GRANT_FAILED_NOTICE);
  });

  it("둘 다 실패하면 오류로 돌려 다시 시도할 수 있게 한다", async () => {
    mockServers("fail", "fail");
    await expect(searchVisitCandidates("가나", new AbortController().signal)).rejects.toBeDefined();
  });

  it("취소하면 두 요청이 모두 취소된다", async () => {
    const signals: AbortSignal[] = [];
    server.use(
      http.post("/api/properties/slice", async ({ request }) => {
        signals.push(request.signal);
        await new Promise((resolve) => setTimeout(resolve, 200));
        return HttpResponse.json({ items: [], page: 0, size: 25, hasNext: false });
      }),
      http.get("/api/apply-grants/received", async ({ request }) => {
        signals.push(request.signal);
        await new Promise((resolve) => setTimeout(resolve, 200));
        return HttpResponse.json({ items: [], page: 0, size: 25, totalElements: 0 });
      }),
    );
    const controller = new AbortController();
    const pending = searchVisitCandidates("가나", controller.signal);
    await new Promise((resolve) => setTimeout(resolve, 50));
    controller.abort();
    await expect(pending).rejects.toBeDefined();
    expect(signals).toHaveLength(2);
  });
});

it("허용받은 매물만 26번째 후보가 있으면 양쪽에 두 번째 쪽을 요청하고 끝을 알린다", async () => {
  const seen = mockServers(
    { items: [], hasNext: false },
    { items: [grantItem(52, 26, "가나")], total: 26 },
  );
  const page = await searchVisitCandidates("가나", new AbortController().signal, 1);
  expect(seen.sliceBody?.page).toBe(1);
  expect(new URLSearchParams(seen.grantSearch).get("page")).toBe("1");
  expect(page.items.map((item) => item.propertyId)).toEqual([26]);
  expect(page.hasMore).toBe(false);
});
