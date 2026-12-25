// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/shared/api/api-error";
import {
  ENTITY_SEARCH_DEBOUNCE_MS,
  ENTITY_SEARCH_LIMIT,
  ENTITY_SEARCH_MIN_LENGTH,
  useEntitySearch,
} from "./use-entity-search";
import type { EntitySearchPage } from "./use-entity-search";

type Call = {
  keyword: string;
  signal: AbortSignal;
  resolve: (page: EntitySearchPage<string>) => void;
  reject: (error: unknown) => void;
};

/** 각 호출을 직접 풀어 줄 수 있는 가짜 검색. 응답 순서와 취소를 시험에서 정한다. */
function fakeSearch() {
  const calls: Call[] = [];
  const search = vi.fn(
    (keyword: string, signal: AbortSignal) =>
      new Promise<EntitySearchPage<string>>((resolve, reject) => {
        calls.push({ keyword, signal, resolve, reject });
      }),
  );
  return { calls, search };
}

function setup(initial = "", enabled = true) {
  const fake = fakeSearch();
  const view = renderHook(
    ({ query, on }: { query: string; on: boolean }) =>
      useEntitySearch<string>({ query, search: fake.search, enabled: on }),
    { initialProps: { query: initial, on: enabled } },
  );
  const type = (query: string) => view.rerender({ query, on: enabled });
  return { ...fake, ...view, type };
}

const settleDebounce = () => act(() => vi.advanceTimersByTimeAsync(ENTITY_SEARCH_DEBOUNCE_MS + 10));
const page = (items: string[], hasMore = false): EntitySearchPage<string> => ({ items, hasMore });

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("useEntitySearch", () => {
  it("디바운스는 250ms 이상이고 검색어 최소 길이는 2자, 후보 한도는 10~25건이다", () => {
    expect(ENTITY_SEARCH_DEBOUNCE_MS).toBeGreaterThanOrEqual(250);
    expect(ENTITY_SEARCH_MIN_LENGTH).toBe(2);
    expect(ENTITY_SEARCH_LIMIT).toBeGreaterThanOrEqual(10);
    expect(ENTITY_SEARCH_LIMIT).toBeLessThanOrEqual(25);
    // 서버(고객·매물 slice, 계약 검색)는 size로 25, 50, 100만 받고 그 밖은 400으로 거절한다.
    expect([25, 50, 100]).toContain(ENTITY_SEARCH_LIMIT);
  });

  it("비어 있거나 한 글자이면 묻지 않고 두 글자 이상 입력이 멈춘 뒤에만 한 번 묻는다", async () => {
    const { result, calls, search, type } = setup();
    expect(result.current.status).toBe("idle");
    type("김");
    expect(result.current.status).toBe("short");
    await settleDebounce();
    expect(search).not.toHaveBeenCalled();
    type("김민");
    expect(result.current.status).toBe("waiting");
    expect(result.current.items).toEqual([]);
    await act(() => vi.advanceTimersByTimeAsync(ENTITY_SEARCH_DEBOUNCE_MS - 50));
    expect(search).not.toHaveBeenCalled();
    type("김민수");
    await act(() => vi.advanceTimersByTimeAsync(ENTITY_SEARCH_DEBOUNCE_MS - 50));
    expect(search).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(calls.map((call) => call.keyword)).toEqual(["김민수"]);
    expect(result.current.status).toBe("loading");
    await act(async () => calls[0]?.resolve(page(["김민수"])));
    expect(result.current.status).toBe("success");
    expect(result.current.items).toEqual(["김민수"]);
  });

  it("앞뒤 공백은 같은 검색어로 보고 다시 묻지 않는다", async () => {
    const { calls, type, result } = setup();
    type("김민수");
    await settleDebounce();
    await act(async () => calls[0]?.resolve(page(["김민수"])));
    type(" 김민수 ");
    await settleDebounce();
    expect(calls).toHaveLength(1);
    expect(result.current.items).toEqual(["김민수"]);
  });

  it("입력이 바뀌면 이전 요청을 취소하고 늦게 도착한 이전 응답이 결과를 덮지 못한다", async () => {
    const { result, calls, type } = setup();
    type("상가");
    await settleDebounce();
    expect(calls).toHaveLength(1);
    type("국민");
    // 입력이 바뀌는 순간부터 이전 입력의 요청은 의미가 없다(디바운스 대기 중에도 후보는 비어 있다).
    expect(result.current.items).toEqual([]);
    await settleDebounce();
    expect(calls.map((call) => call.keyword)).toEqual(["상가", "국민"]);
    expect(calls[0]?.signal.aborted).toBe(true);
    await act(async () => calls[1]?.resolve(page(["국민대 앞 아파트"])));
    await act(async () => calls[0]?.resolve(page(["정릉 상가"])));
    expect(result.current.status).toBe("success");
    expect(result.current.items).toEqual(["국민대 앞 아파트"]);
  });

  it("검색어를 바꿨다가 되돌려도 마지막 입력 뒤 디바운스를 다시 기다린다", async () => {
    const { result, calls, type } = setup();
    type("국민");
    await settleDebounce();
    expect(calls).toHaveLength(1);
    await act(async () => calls[0]?.resolve(page(["국민대 앞 아파트"])));
    expect(result.current.items).toEqual(["국민대 앞 아파트"]);
    // 요청이 오가는 동안 국민대로 바꿨다가 디바운스가 끝나기 전에 국민으로 되돌린다.
    type("국민대");
    await act(() => vi.advanceTimersByTimeAsync(ENTITY_SEARCH_DEBOUNCE_MS - 100));
    type("국민");
    expect(result.current.status).toBe("waiting");
    expect(result.current.items).toEqual([]);
    await act(() => vi.advanceTimersByTimeAsync(ENTITY_SEARCH_DEBOUNCE_MS - 100));
    expect(result.current.status).toBe("waiting");
    expect(calls).toHaveLength(1);
    await act(() => vi.advanceTimersByTimeAsync(200));
    expect(result.current.status).not.toBe("waiting");
  });

  it("검색 요청이 진행 중일 때 바꿨다가 되돌려도 디바운스 전에는 다시 묻지 않는다", async () => {
    const { result, calls, type } = setup();
    type("국민");
    await settleDebounce();
    expect(calls).toHaveLength(1);
    type("국민대");
    type("국민");
    expect(result.current.status).toBe("waiting");
    expect(calls[0]?.signal.aborted).toBe(true);
    await act(() => vi.advanceTimersByTimeAsync(ENTITY_SEARCH_DEBOUNCE_MS - 100));
    expect(calls).toHaveLength(1);
    await act(() => vi.advanceTimersByTimeAsync(200));
    expect(calls).toHaveLength(2);
    expect(calls[1]?.keyword).toBe("국민");
  });

  it("입력이 멈추길 기다리는 동안과 새 결과를 기다리는 동안에는 이전 후보를 내보내지 않는다", async () => {
    const { result, calls, type } = setup();
    type("국민");
    await settleDebounce();
    await act(async () => calls[0]?.resolve(page(["국민대 앞 아파트"])));
    expect(result.current.items).toEqual(["국민대 앞 아파트"]);
    type("상가");
    expect(result.current.status).toBe("waiting");
    expect(result.current.items).toEqual([]);
    await settleDebounce();
    expect(result.current.status).toBe("loading");
    expect(result.current.items).toEqual([]);
    type("국");
    expect(result.current.status).toBe("short");
    expect(result.current.items).toEqual([]);
  });

  it("검색어를 지우면 받아 둔 후보를 버리고, 같은 검색어를 다시 입력하면 새로 묻는다", async () => {
    const { result, calls, type } = setup();
    type("김민");
    await settleDebounce();
    await act(async () => calls[0]?.resolve(page(["김민수"])));
    type("");
    expect(result.current.items).toEqual([]);
    expect(result.current.status).toBe("idle");
    await settleDebounce();
    type("김민");
    await settleDebounce();
    expect(calls.map((call) => call.keyword)).toEqual(["김민", "김민"]);
    expect(result.current.status).toBe("loading");
  });

  it("결과가 없으면 성공(0건)으로 알리고 후보가 더 있으면 hasMore를 알린다", async () => {
    const { result, calls, type } = setup();
    type("없는이름");
    await settleDebounce();
    await act(async () => calls[0]?.resolve(page([])));
    expect(result.current.status).toBe("success");
    expect(result.current.items).toEqual([]);
    expect(result.current.hasMore).toBe(false);
    type("김민");
    await settleDebounce();
    await act(async () => calls[1]?.resolve(page(["김민수", "김민지"], true)));
    expect(result.current.items).toHaveLength(2);
    expect(result.current.hasMore).toBe(true);
  });

  it("오류는 결과 없음과 구분하고 다시 시도하면 같은 검색어로 다시 묻는다", async () => {
    const { result, calls, type } = setup();
    type("김민");
    await settleDebounce();
    await act(async () =>
      calls[0]?.reject(new ApiError(500, { code: "INTERNAL_ERROR", message: "서버 오류" })),
    );
    expect(result.current.status).toBe("error");
    expect(result.current.items).toEqual([]);
    expect(result.current.rateLimitError).toBeNull();
    act(() => result.current.retry());
    expect(result.current.status).toBe("loading");
    await settleDebounce();
    expect(calls.map((call) => call.keyword)).toEqual(["김민", "김민"]);
    await act(async () => calls[1]?.resolve(page(["김민수"])));
    expect(result.current.status).toBe("success");
    expect(result.current.items).toEqual(["김민수"]);
  });

  it("429는 알려 준 시간 동안 새로 묻지 않고, 대기가 끝나면 지금 입력으로 다시 묻는다", async () => {
    const { result, calls, type } = setup();
    type("김민");
    await settleDebounce();
    await act(async () =>
      calls[0]?.reject(
        new ApiError(429, { code: "RATE_LIMITED", message: "많음", retryAfterSeconds: 5 }),
      ),
    );
    expect(result.current.status).toBe("rate-limited");
    expect(result.current.rateLimitError?.retryAfterSeconds).toBe(5);
    expect(result.current.waitSeconds).toBeGreaterThan(0);
    // 대기 중에 입력을 바꿔도 서버에 묻지 않는다.
    type("김민수");
    await settleDebounce();
    expect(calls).toHaveLength(1);
    expect(result.current.status).toBe("rate-limited");
    await act(() => vi.advanceTimersByTimeAsync(5_500));
    expect(result.current.waitSeconds).toBe(0);
    expect(calls.map((call) => call.keyword)).toEqual(["김민", "김민수"]);
  });

  it("429 뒤 대기가 끝나도 같은 검색어를 저절로 다시 묻지 않고 다시 검색을 눌러야 묻는다", async () => {
    const { result, calls, type } = setup();
    type("김민");
    await settleDebounce();
    await act(async () =>
      calls[0]?.reject(
        new ApiError(429, { code: "RATE_LIMITED", message: "많음", retryAfterSeconds: 3 }),
      ),
    );
    await act(() => vi.advanceTimersByTimeAsync(3_500));
    expect(calls).toHaveLength(1);
    expect(result.current.status).toBe("rate-limited");
    act(() => result.current.retry());
    await settleDebounce();
    expect(calls.map((call) => call.keyword)).toEqual(["김민", "김민"]);
  });

  it("검색을 쓸 수 없는 조건이면 입력해도 묻지 않는다", async () => {
    const { result, search, type } = setup("", false);
    type("김민수");
    await settleDebounce();
    expect(search).not.toHaveBeenCalled();
    expect(result.current.status).toBe("idle");
  });

  it("화면을 닫으면 진행 중인 요청을 취소한다", async () => {
    const { calls, type, unmount } = setup();
    type("김민");
    await settleDebounce();
    expect(calls[0]?.signal.aborted).toBe(false);
    unmount();
    expect(calls[0]?.signal.aborted).toBe(true);
  });
});
