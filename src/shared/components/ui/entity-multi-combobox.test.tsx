// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENTITY_SEARCH_DEBOUNCE_MS } from "@/shared/hooks/use-entity-search";
import type { EntitySearchPage } from "@/shared/hooks/use-entity-search";
import { EntityMultiCombobox, MORE_RESULTS_NOTICE } from "./entity-multi-combobox";
import type { MultiChosenItem } from "./entity-multi-combobox";

type Item = { id: number; name: string; locked?: boolean };

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

type Search = (
  keyword: string,
  signal: AbortSignal,
  page?: number,
) => Promise<EntitySearchPage<Item>>;

function Harness({
  search,
  initial = [],
  max = 3,
  onToggle,
}: {
  search: Search;
  initial?: Item[];
  max?: number;
  onToggle?: (item: Item) => void;
}) {
  const [chosen, setChosen] = useState<Item[]>(initial);
  const isFull = chosen.length >= max;
  const items: MultiChosenItem[] = chosen.map((item) => ({
    id: String(item.id),
    label: item.name,
  }));
  function toggle(item: Item) {
    onToggle?.(item);
    setChosen((current) =>
      current.some((entry) => entry.id === item.id)
        ? current.filter((entry) => entry.id !== item.id)
        : [...current, item],
    );
  }
  return (
    <EntityMultiCombobox<Item>
      label="매물 검색"
      noun="매물"
      selected={items}
      selectedListLabel="선택한 매물"
      removeLabel={(item) => `${item.label} 선택 해제`}
      search={search}
      toOption={(item) => {
        const checked = chosen.some((entry) => entry.id === item.id);
        return {
          id: String(item.id),
          label: item.name,
          selected: checked || item.locked,
          disabled: item.locked || (!checked && isFull),
          description: item.locked ? "이미 담김" : undefined,
        };
      }}
      onToggle={toggle}
      onRemove={(id) => toggle({ id: Number(id), name: "" })}
      listNotice={isFull ? `최대 ${max}개까지 고를 수 있습니다.` : undefined}
    />
  );
}

const input = () => screen.getByRole("combobox", { name: "매물 검색" });

async function type(value: string) {
  fireEvent.change(input(), { target: { value } });
}

async function settle(ms = ENTITY_SEARCH_DEBOUNCE_MS + 10) {
  await act(() => vi.advanceTimersByTimeAsync(ms));
}

function okSearch(names: string[], hasMore = false): Search {
  return () =>
    Promise.resolve({
      items: names.map((name, index) => ({ id: index + 1, name })),
      hasMore,
    });
}

describe("EntityMultiCombobox 검색", () => {
  it("입력이 멈춘 뒤 두 글자부터 한 번만 묻고 빠르게 바뀐 입력의 요청은 취소한다", async () => {
    const calls: { keyword: string; signal: AbortSignal }[] = [];
    render(
      <Harness
        search={(keyword, signal) => {
          calls.push({ keyword, signal });
          return new Promise(() => undefined);
        }}
      />,
    );
    await type("국");
    await settle();
    expect(calls).toHaveLength(0);
    await type("국민");
    await act(() => vi.advanceTimersByTimeAsync(100));
    await type("국민대");
    await settle(ENTITY_SEARCH_DEBOUNCE_MS - 100);
    // 300ms가 아직 지나지 않았으므로 묻지 않았다.
    expect(calls).toHaveLength(0);
    await settle(150);
    expect(calls.map((call) => call.keyword)).toEqual(["국민대"]);
    expect(calls[0]?.signal.aborted).toBe(false);
    await type("국민대학");
    expect(calls[0]?.signal.aborted).toBe(true);
  });

  it("늦게 도착한 이전 검색의 응답은 지금 입력의 결과를 덮지 않는다", async () => {
    const pending: { keyword: string; resolve: (page: EntitySearchPage<Item>) => void }[] = [];
    render(
      <Harness
        search={(keyword) =>
          new Promise((resolve) => {
            pending.push({ keyword, resolve });
          })
        }
      />,
    );
    await type("가나");
    await settle();
    await type("다라");
    await settle();
    expect(pending.map((call) => call.keyword)).toEqual(["가나", "다라"]);
    await act(async () =>
      pending[1]?.resolve({ items: [{ id: 2, name: "다라 매물" }], hasMore: false }),
    );
    expect(screen.getByRole("option", { name: /다라 매물/ })).toBeTruthy();
    await act(async () =>
      pending[0]?.resolve({ items: [{ id: 1, name: "가나 매물" }], hasMore: false }),
    );
    expect(screen.queryByRole("option", { name: /가나 매물/ })).toBeNull();
    expect(screen.getByRole("option", { name: /다라 매물/ })).toBeTruthy();
  });

  it("조합 중 낱자는 기다리고 두 음절은 조회한다. 조합 종료만으로 중복 요청하지 않는다", async () => {
    const calls: { keyword: string; signal: AbortSignal }[] = [];
    render(
      <Harness
        search={(keyword, signal) => {
          calls.push({ keyword, signal });
          return Promise.resolve({ items: [{ id: 1, name: keyword }], hasMore: false });
        }}
      />,
    );
    fireEvent.compositionStart(input());
    await type("국ㅁ");
    await settle(ENTITY_SEARCH_DEBOUNCE_MS * 3);
    expect(calls).toHaveLength(0);
    // 마지막 음절이 완성된 채 조합 중이면 포커스를 옮기지 않아도 조회한다.
    await type("국민");
    await settle(ENTITY_SEARCH_DEBOUNCE_MS * 2);
    expect(calls).toHaveLength(1);
    fireEvent.compositionEnd(input());
    await settle();
    expect(calls.map((call) => call.keyword)).toEqual(["국민"]);
    expect(screen.getByRole("option", { name: /국민/ })).toBeTruthy();
  });

  it("이미 나간 요청은 조합이 시작되면 취소하고 그 응답은 쓰지 않는다", async () => {
    let resolveFirst: ((page: EntitySearchPage<Item>) => void) | undefined;
    const calls: { keyword: string; signal: AbortSignal }[] = [];
    render(
      <Harness
        search={(keyword, signal) => {
          calls.push({ keyword, signal });
          if (calls.length === 1) {
            return new Promise((resolve) => {
              resolveFirst = resolve;
            });
          }
          return Promise.resolve({ items: [{ id: 2, name: "국민대 아파트" }], hasMore: false });
        }}
      />,
    );
    await type("국민");
    await settle();
    expect(calls).toHaveLength(1);
    fireEvent.compositionStart(input());
    await type("국민대");
    expect(calls[0]?.signal.aborted).toBe(true);
    // 취소된 요청의 늦은 응답이 도착해도 목록에 나오지 않는다.
    await act(async () =>
      resolveFirst?.({ items: [{ id: 1, name: "늦은 응답" }], hasMore: false }),
    );
    await settle(ENTITY_SEARCH_DEBOUNCE_MS * 2);
    expect(screen.queryByRole("option", { name: /늦은 응답/ })).toBeNull();
    expect(calls).toHaveLength(2);
    fireEvent.compositionEnd(input());
    await settle();
    expect(calls.map((call) => call.keyword)).toEqual(["국민", "국민대"]);
    expect(screen.getByRole("option", { name: /국민대 아파트/ })).toBeTruthy();
    expect(screen.queryByRole("option", { name: /늦은 응답/ })).toBeNull();
  });

  it("조합 중 입력칸을 벗어나 조합 끝 신호가 없어도 다시 입력하면 묻는다", async () => {
    const calls: string[] = [];
    render(
      <Harness
        search={(keyword) => {
          calls.push(keyword);
          return Promise.resolve({ items: [], hasMore: false });
        }}
      />,
    );
    fireEvent.compositionStart(input());
    await type("국민");
    fireEvent.blur(input());
    await settle();
    expect(calls).toEqual(["국민"]);
  });

  it("한글 조합 중에 누른 Enter는 후보를 고르지 않고 조합이 끝난 Enter만 고른다", async () => {
    const onToggle = vi.fn();
    render(<Harness search={okSearch(["국민대 매물", "정릉 매물"])} onToggle={onToggle} />);
    await type("매물");
    await settle();
    fireEvent.keyDown(input(), { key: "ArrowDown" });
    fireEvent.keyDown(input(), { key: "Enter", isComposing: true });
    expect(onToggle).not.toHaveBeenCalled();
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(onToggle.mock.calls[0]?.[0]).toMatchObject({ id: 1 });
  });

  it("하나를 골라도 목록과 입력어가 남아 이어서 고를 수 있고 접근성 속성이 맞는다", async () => {
    render(<Harness search={okSearch(["국민대 매물", "정릉 매물", "길음 매물"])} />);
    await type("매물");
    await settle();
    const listbox = screen.getByRole("listbox", { name: "매물 후보" });
    expect(listbox.getAttribute("aria-multiselectable")).toBe("true");
    expect(input().getAttribute("aria-expanded")).toBe("true");
    const options = within(listbox).getAllByRole("option");
    expect(options.map((option) => option.getAttribute("aria-selected"))).toEqual([
      "false",
      "false",
      "false",
    ]);
    fireEvent.click(options[0] as HTMLElement);
    expect(screen.getByRole("listbox", { name: "매물 후보" })).toBeTruthy();
    expect((input() as HTMLInputElement).value).toBe("매물");
    expect(screen.getAllByRole("option")[0]?.getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(input(), { key: "ArrowDown" });
    fireEvent.keyDown(input(), { key: "ArrowDown" });
    fireEvent.keyDown(input(), { key: "Enter" });
    const chosen = screen.getByRole("list", { name: "선택한 매물" });
    expect(within(chosen).getAllByRole("listitem")).toHaveLength(2);
    const announced = screen.getAllByRole("status").map((node) => node.textContent);
    expect(announced.join("|")).toContain("을(를) 선택했습니다.");
  });

  it("고른 항목은 새 검색이나 검색 실패 중에도 남고 하나씩 해제할 수 있다", async () => {
    let fail = false;
    render(
      <Harness
        initial={[{ id: 9, name: "미리 고른 매물" }]}
        search={() =>
          fail
            ? Promise.reject(new Error("Failed to fetch"))
            : okSearch(["가나 매물"])("", new AbortController().signal)
        }
      />,
    );
    const chosen = () => screen.getByRole("list", { name: "선택한 매물" });
    expect(within(chosen()).getByText("미리 고른 매물")).toBeTruthy();
    await type("가나");
    await settle();
    expect(within(chosen()).getByText("미리 고른 매물")).toBeTruthy();
    fail = true;
    await type("다라");
    await settle();
    expect(within(chosen()).getByText("미리 고른 매물")).toBeTruthy();
    const remove = screen.getByRole("button", { name: "미리 고른 매물 선택 해제" });
    expect(remove.className).toContain("min-h-11");
    fireEvent.click(remove);
    expect(screen.queryByRole("list", { name: "선택한 매물" })).toBeNull();
    // 해제 뒤 초점은 사라진 버튼이 아니라 검색 입력으로 돌아온다.
    expect(document.activeElement).toBe(input());
  });

  it("이미 담김과 한도 도달 항목은 선택되지 않고 비활성으로 읽힌다", async () => {
    const onToggle = vi.fn();
    render(
      <Harness
        max={1}
        initial={[{ id: 1, name: "담은 매물" }]}
        onToggle={onToggle}
        search={() =>
          Promise.resolve({
            items: [
              { id: 1, name: "담은 매물" },
              { id: 2, name: "다른 매물" },
              { id: 3, name: "잠긴 매물", locked: true },
            ],
            hasMore: false,
          })
        }
      />,
    );
    await type("매물");
    await settle();
    const [taken, other, locked] = screen.getAllByRole("option");
    expect(taken?.getAttribute("aria-selected")).toBe("true");
    expect(taken?.getAttribute("aria-disabled")).toBeNull();
    expect(other?.getAttribute("aria-disabled")).toBe("true");
    expect(locked?.getAttribute("aria-disabled")).toBe("true");
    expect(locked?.getAttribute("aria-selected")).toBe("true");
    expect(locked?.textContent).toContain("이미 담김");
    fireEvent.click(other as HTMLElement);
    fireEvent.click(locked as HTMLElement);
    expect(onToggle).not.toHaveBeenCalled();
    expect(screen.getByText("최대 1개까지 고를 수 있습니다.")).toBeTruthy();
    // 이미 담은 것은 한도에 도달했어도 다시 눌러 뺄 수 있다.
    fireEvent.click(taken as HTMLElement);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it("후보가 더 있으면 더 입력하도록 안내하고 스크린리더에도 이상으로 알린다", async () => {
    render(<Harness search={okSearch(["가 매물", "나 매물"], true)} />);
    await type("매물");
    await settle();
    expect(screen.getByText(MORE_RESULTS_NOTICE)).toBeTruthy();
    expect(MORE_RESULTS_NOTICE).toBe("더 많은 결과가 있습니다. 검색어를 더 입력해 주세요.");
    expect(screen.getAllByRole("status")[0]?.textContent).toContain("후보 2건 이상");
  });

  it("실패하면 개발용 문구 없이 사용자 문구와 다시 시도를 보이고 다시 시도하면 결과를 보인다", async () => {
    let fail = true;
    const search = vi.fn<Search>(() =>
      fail
        ? Promise.reject(new Error("Failed to fetch"))
        : okSearch(["가나 매물"])("", new AbortController().signal),
    );
    render(<Harness search={search} />);
    await type("가나");
    await settle();
    expect(document.body.textContent).not.toContain("Failed to fetch");
    const retry = screen.getByRole("button", { name: "다시 시도" });
    expect(screen.queryByRole("option")).toBeNull();
    fail = false;
    await act(async () => fireEvent.click(retry));
    await settle(0);
    expect(search).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("option", { name: /가나 매물/ })).toBeTruthy();
    expect(document.activeElement).toBe(input());
  });

  it("일부 출처만 찾았으면 받은 후보를 보이면서 안내하고 다시 시도할 수 있다", async () => {
    const search = vi.fn<Search>(() =>
      Promise.resolve({
        items: [{ id: 1, name: "가나 매물" }],
        hasMore: false,
        notice: "한 곳을 불러오지 못했습니다.",
      }),
    );
    render(<Harness search={search} />);
    await type("가나");
    await settle();
    expect(screen.getByRole("option", { name: /가나 매물/ })).toBeTruthy();
    expect(screen.getByText("한 곳을 불러오지 못했습니다.")).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "다시 시도" })));
    await settle(0);
    expect(search).toHaveBeenCalledTimes(2);
  });

  it("조합 중이거나 목록 안의 다시 시도 버튼에서 누른 Esc는 목록만 닫고 바깥으로 전달하지 않는다", async () => {
    const outside = vi.fn();
    document.addEventListener("keydown", outside);
    try {
      render(
        <Harness
          search={() =>
            Promise.resolve({
              items: [{ id: 1, name: "가나 매물" }],
              hasMore: false,
              notice: "한 곳을 불러오지 못했습니다.",
            })
          }
        />,
      );
      await type("가나");
      await settle();
      // 조합 중 Esc: 바깥 문서 리스너(모달 닫기)에 닿지 않고 목록만 닫힌다. 조합이 끝나도 닫힌 채로 있다.
      fireEvent.compositionStart(input());
      const composingEsc = fireEvent.keyDown(input(), { key: "Escape", isComposing: true });
      expect(outside).not.toHaveBeenCalled();
      // 입력기의 기본 동작(조합 취소)을 막지 않는다.
      expect(composingEsc).toBe(true);
      expect(screen.queryByRole("listbox")).toBeNull();
      fireEvent.compositionEnd(input());
      await settle();
      expect(screen.queryByRole("listbox")).toBeNull();
      // 다시 입력하면 목록이 열린다.
      await type("가나다");
      await settle();
      expect(screen.getByRole("listbox")).toBeTruthy();
      // 목록 안의 다시 시도 버튼에서 누른 Esc: 목록만 닫히고 초점은 입력칸으로 돌아온다.
      const retry = screen.getByRole("button", { name: "다시 시도" });
      retry.focus();
      fireEvent.keyDown(retry, { key: "Escape" });
      expect(outside).not.toHaveBeenCalled();
      expect(screen.queryByRole("listbox")).toBeNull();
      expect(document.activeElement).toBe(input());
      // 목록이 이미 닫힌 뒤의 Esc는 바깥(모달)으로 전달된다.
      fireEvent.keyDown(input(), { key: "Escape" });
      expect(outside).toHaveBeenCalledTimes(1);
    } finally {
      document.removeEventListener("keydown", outside);
    }
  });

  it("일부 출처만 찾았고 후보가 없으면 결과 없음과 함께 안내를 보인다", async () => {
    render(
      <Harness
        search={() =>
          Promise.resolve({ items: [], hasMore: false, notice: "한 곳을 불러오지 못했습니다." })
        }
      />,
    );
    await type("가나");
    await settle();
    expect(
      screen.getByText(/일치하는 매물 후보가 없습니다\..*한 곳을 불러오지 못했습니다\./),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "다시 시도" })).toBeTruthy();
  });

  it("후보 한 줄은 터치하기 충분한 높이를 갖는다", async () => {
    render(<Harness search={okSearch(["가나 매물"])} />);
    await type("가나");
    await settle();
    expect((screen.getAllByRole("option")[0] as HTMLElement).className).toContain("min-h-11");
  });
});

it("두 번째 쪽에서 일부 실패 후 다시 찾아 고른 매물을 첫 쪽으로 돌아가도 유지한다", async () => {
  let attempts = 0;
  render(
    <Harness
      search={async (_term, _signal, page) => {
        if (!page) return { items: [{ id: 1, name: "가나 1" }], hasMore: true };
        attempts++;
        return {
          items: [{ id: 26, name: "가나 26" }],
          hasMore: false,
          notice: attempts === 1 ? "허용받은 매물만 보입니다." : undefined,
        };
      }}
    />,
  );
  await type("가나");
  await act(() => vi.advanceTimersByTimeAsync(ENTITY_SEARCH_DEBOUNCE_MS + 10));
  const press = async (name: string) => {
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name }));
    });
  };
  await press("다음 후보");
  await press("다시 시도");
  expect(attempts).toBe(2);
  fireEvent.click(screen.getByRole("option"));
  await press("이전 후보");
  expect(screen.getByRole("option").textContent).toContain("가나 1");
  expect(screen.getByRole("list", { name: "선택한 매물" }).textContent).toContain("가나 26");
});
