// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetConfirmedSessionPrincipalInTab } from "@/shared/session/session-principal";
import {
  testUrlSearchText,
  trackHistoryReplace,
  visitTestUrl,
} from "@/shared/testing/navigation-search";
import { useListReturnState } from "./use-list-return-state";

vi.mock("next/navigation", async () => ({
  useSearchParams: (await import("@/shared/testing/navigation-search")).useTestSearchParams,
}));

const DEFAULTS = { keyword: "", stage: "", archived: false, page: 1 };
type State = typeof DEFAULTS;
const PRIVATE_KEYS = ["keyword"] as const;

function List({ restored, save }: { restored: State; save: (state: State) => void }) {
  const [state, setState] = useState(restored);
  useEffect(() => save(state), [state, save]);
  const change = (part: Partial<State>) => () => setState((current) => ({ ...current, ...part }));
  return (
    <>
      <output>{JSON.stringify(state)}</output>
      <button onClick={change({ keyword: "김고객" })}>검색</button>
      <button onClick={change({ stage: "DRAFT", archived: true })}>조건</button>
      <button onClick={change({ page: 3 })}>쪽</button>
      <button onClick={change(DEFAULTS)}>초기화</button>
    </>
  );
}

function Route() {
  const { key, restored, save } = useListReturnState({
    path: "/list",
    defaults: DEFAULTS,
    privateKeys: PRIVATE_KEYS,
  });
  return <List key={key} restored={restored} save={save} />;
}

const state = () => JSON.parse(screen.getByRole("status").textContent ?? "") as State;
const click = (name: string) => userEvent.click(screen.getByRole("button", { name }));

let stopTracking: () => void;
beforeEach(() => {
  visitTestUrl("/list?tab=keep");
  stopTracking = trackHistoryReplace();
});
afterEach(() => {
  cleanup();
  stopTracking();
});

describe("useListReturnState", () => {
  it("조건과 쪽은 주소에 남기고 검색어는 주소에 남기지 않은 채 되살린다", async () => {
    render(<Route />);
    expect(window.location.search).toBe("?tab=keep");
    await click("검색");
    await click("조건");
    await click("쪽");
    const params = new URLSearchParams(window.location.search);
    expect(params.get("stage")).toBe("DRAFT");
    expect(params.get("archived")).toBe("1");
    expect(params.get("page")).toBe("3");
    expect(params.get("tab")).toBe("keep");
    expect(testUrlSearchText()).not.toContain("김고객");
    const saved = state();
    cleanup();
    render(<Route />);
    expect(state()).toEqual(saved);
    expect(state().keyword).toBe("김고객");
    await click("초기화");
    expect(window.location.search).toBe("?tab=keep");
  });

  it("직접 쓴 주소로는 다시 그리지 않고, 메뉴로 조건 없는 주소에 오면 처음 상태로 돌아간다", async () => {
    render(<Route />);
    await click("조건");
    await click("쪽");
    expect(state()).toMatchObject({ stage: "DRAFT", page: 3 });
    const before = window.location.href;
    act(() => visitTestUrl("/list"));
    expect(state()).toEqual(DEFAULTS);
    expect(window.location.search).toBe("");
    act(() => visitTestUrl(before));
    expect(state()).toMatchObject({ stage: "DRAFT", page: 3 });
  });

  it("로그아웃하거나 계정이 바뀌면 화면과 메모리의 검색어를 지운다", async () => {
    render(<Route />);
    await click("검색");
    await click("조건");
    act(() => forgetConfirmedSessionPrincipalInTab("member"));
    expect(state()).toMatchObject({ keyword: "", stage: "DRAFT" });
    cleanup();
    render(<Route />);
    expect(state().keyword).toBe("");
  });

  it("다른 화면으로 옮겨 간 뒤에는 그 화면의 주소를 바꾸지 않는다", async () => {
    render(<Route />);
    window.history.pushState(null, "", "/other?x=1");
    await click("조건");
    expect(window.location.pathname + window.location.search).toBe("/other?x=1");
  });

  it("주소의 쪽 번호가 올바르지 않으면 기본값을 쓴다", () => {
    visitTestUrl("/list?page=-1&archived=yes&v=unknown");
    render(<Route />);
    expect(state()).toEqual(DEFAULTS);
  });
});
