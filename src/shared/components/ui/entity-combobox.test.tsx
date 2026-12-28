// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/shared/api/api-error";
import { ENTITY_SEARCH_DEBOUNCE_MS } from "@/shared/hooks/use-entity-search";
import type { EntitySearchPage } from "@/shared/hooks/use-entity-search";
import { EntityCombobox } from "./entity-combobox";

type Item = { id: number; name: string };

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function renderWith(
  search: (keyword: string, signal: AbortSignal, page: number) => Promise<EntitySearchPage<Item>>,
) {
  return render(
    <EntityCombobox<Item>
      label="관련 고객"
      noun="고객"
      value={null}
      onSelect={() => undefined}
      onClear={() => undefined}
      search={search}
      toChoice={(item) => ({ id: String(item.id), label: item.name })}
    />,
  );
}

describe("EntityCombobox 한글 조합 입력", () => {
  it("한글 두 글자가 300ms 유지되면 조합 중에도 조회하고 같은 값으로 중복 조회하지 않는다", async () => {
    const keywords: string[] = [];
    renderWith((keyword) => {
      keywords.push(keyword);
      return Promise.resolve({ items: [], hasMore: false });
    });
    const field = screen.getByRole("combobox");
    fireEvent.compositionStart(field);
    fireEvent.change(field, { target: { value: "김수" } });
    await act(() => vi.advanceTimersByTimeAsync(ENTITY_SEARCH_DEBOUNCE_MS - 1));
    expect(keywords).toEqual([]);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(keywords).toEqual(["김수"]);
    fireEvent.compositionEnd(field);
    await act(() => vi.advanceTimersByTimeAsync(ENTITY_SEARCH_DEBOUNCE_MS));
    expect(keywords).toEqual(["김수"]);
    fireEvent.change(field, { target: { value: "김수요" } });
    fireEvent.compositionEnd(field);
    await act(() => vi.advanceTimersByTimeAsync(ENTITY_SEARCH_DEBOUNCE_MS + 10));
    expect(keywords).toEqual(["김수", "김수요"]);
  });
});

describe("EntityCombobox 429 대기", () => {
  it("알려 준 대기 시간이 모두 지나기 전에는 다시 검색 버튼이 풀리지 않는다", async () => {
    const waits = 30;
    let calls = 0;
    renderWith(() => {
      calls += 1;
      return Promise.reject(
        new ApiError(429, { code: "RATE_LIMITED", message: "많음", retryAfterSeconds: waits }),
      );
    });
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "김민" } });
    await act(() => vi.advanceTimersByTimeAsync(ENTITY_SEARCH_DEBOUNCE_MS + 10));
    const button = screen.getByRole("button", { name: /다시 검색/ });
    expect(calls).toBe(1);
    expect(button.getAttribute("aria-disabled")).toBe("true");
    // 대기의 절반이 지나도 버튼은 잠겨 있고 검색도 다시 나가지 않는다(남은 초를 또 한 번 더해 일찍 풀리던 결함).
    await act(() => vi.advanceTimersByTimeAsync((waits / 2 + 1) * 1000));
    expect(screen.getByRole("button", { name: /다시 검색/ }).getAttribute("aria-disabled")).toBe(
      "true",
    );
    await act(() => vi.advanceTimersByTimeAsync((waits / 2 - 2) * 1000));
    expect(screen.getByRole("button", { name: /다시 검색/ }).getAttribute("aria-disabled")).toBe(
      "true",
    );
    // 대기가 끝나면 풀린다.
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(
      screen.getByRole("button", { name: /다시 검색/ }).getAttribute("aria-disabled"),
    ).toBeNull();
  });

  it("대기 시간은 문구 영역에 넣지 않고 버튼은 알림 영역 밖에 둔다", async () => {
    renderWith(() =>
      Promise.reject(
        new ApiError(429, { code: "RATE_LIMITED", message: "많음", retryAfterSeconds: 30 }),
      ),
    );
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "김민" } });
    await act(() => vi.advanceTimersByTimeAsync(ENTITY_SEARCH_DEBOUNCE_MS + 10));
    const button = screen.getByRole("button", { name: /다시 검색/ });
    const statuses = screen.getAllByRole("status");
    const copy = statuses.find((node) => node.textContent?.includes("요청이 너무 많습니다"));
    expect(copy).toBeDefined();
    expect(copy?.textContent).not.toMatch(/\d+초/);
    expect(copy?.contains(button)).toBe(false);
  });
});

describe("동명 후보 쪽 이동", () => {
  it("다음 쪽과 이전 쪽을 조회하고 검색어가 바뀌면 첫 쪽으로 돌아간다", async () => {
    const calls: [string, number][] = [];
    renderWith(async (keyword, _signal, page) => {
      calls.push([keyword, page]);
      return { items: [{ id: page + 1, name: keyword + (page + 1) }], hasMore: page === 0 };
    });
    const input = screen.getByRole("combobox");
    const type = async (value: string) => {
      fireEvent.change(input, { target: { value } });
      await act(() => vi.advanceTimersByTimeAsync(ENTITY_SEARCH_DEBOUNCE_MS + 5));
    };
    const move = async (name: string) => {
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name }));
      });
      expect(document.activeElement).toBe(input);
    };
    await type("김민");
    await move("다음 후보");
    expect(screen.getByRole("option").textContent).toContain("김민2");
    await move("이전 후보");
    await move("다음 후보");
    await type("이민");
    expect(calls).toEqual([
      ["김민", 0],
      ["김민", 1],
      ["김민", 0],
      ["김민", 1],
      ["이민", 0],
    ]);
  });
});
