// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OfficeAccess } from "@/shared/session/office-access-context";
import { OfficeAccessProvider } from "@/shared/session/office-access-context";
import {
  confirmSessionPrincipalInTab,
  forgetConfirmedSessionPrincipalInTab,
  forgetSessionPrincipal,
  rememberSessionPrincipal,
  resetConfirmedSessionPrincipalsForTest,
} from "@/shared/session/session-principal";
import {
  testUrlSearchText,
  trackHistoryReplace,
  visitTestUrl,
} from "@/shared/testing/navigation-search";
import { accessContext } from "@/shared/testing/office-render";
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
  confirmSessionPrincipalInTab("member", { userId: 7, officeId: 12 });
});
afterEach(() => {
  cleanup();
  stopTracking();
  forgetSessionPrincipal("member");
  resetConfirmedSessionPrincipalsForTest();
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

  describe("주소를 남긴 계정과 사무소", () => {
    /** 로그아웃한 뒤 다른 화면에서 다시 로그인한 것처럼, 확인한 주체를 지우고 새로 확인한다. */
    function signIn(userId: number) {
      forgetConfirmedSessionPrincipalInTab("member");
      confirmSessionPrincipalInTab("member", { userId, officeId: 12 });
    }
    const inOffice = (officeId: number) => {
      const access: OfficeAccess = {
        context: accessContext({ accessCondition: "ACTIVE", officeId, role: "AGENT" }),
        role: "AGENT",
        isReadOnly: false,
      };
      return (
        <OfficeAccessProvider value={access}>
          <Route />
        </OfficeAccessProvider>
      );
    };
    async function leaveListWithState() {
      signIn(7);
      const view = render(inOffice(12));
      await click("검색");
      await click("조건");
      await click("쪽");
      expect(state()).toEqual({ keyword: "김고객", stage: "DRAFT", archived: true, page: 3 });
      return view;
    }

    it("다른 계정으로 로그인해 같은 방문 기록으로 돌아오면 모두 처음 상태로 열고 주소도 비운다", async () => {
      await leaveListWithState();
      cleanup();
      signIn(8);
      render(inOffice(12));
      expect(state()).toEqual(DEFAULTS);
      expect(window.location.search).toBe("");
    });

    it("같은 계정이 사무소를 옮긴 뒤 돌아오면 모두 처음 상태로 연다", async () => {
      await leaveListWithState();
      cleanup();
      signIn(7);
      render(inOffice(13));
      expect(state()).toEqual(DEFAULTS);
      expect(window.location.search).toBe("");
    });

    it("계정 확인이 끝나지 않은 채 사무소가 바뀌면 열려 있던 목록도 처음 상태로 돌린다", async () => {
      resetConfirmedSessionPrincipalsForTest();
      const view = render(inOffice(12));
      await click("검색");
      await click("조건");
      view.rerender(inOffice(13));
      expect(state()).toEqual(DEFAULTS);
      expect(window.location.search).toBe("");
      cleanup();
      render(inOffice(13));
      expect(state()).toEqual(DEFAULTS);
    });

    it("같은 계정과 사무소로 돌아오면 조건과 쪽을 되살리고, 로그아웃 때 지운 검색어만 비운다", async () => {
      await leaveListWithState();
      cleanup();
      signIn(8);
      signIn(7);
      render(inOffice(12));
      expect(state()).toEqual({ keyword: "", stage: "DRAFT", archived: true, page: 3 });
    });

    it("새로 연 화면에서는 이 브라우저가 기억한 계정으로 먼저 가리고, 확인되면 다시 본다", async () => {
      await leaveListWithState();
      const address = window.location.href;
      cleanup();
      forgetConfirmedSessionPrincipalInTab("member");
      rememberSessionPrincipal("member", { userId: 7, officeId: 12 });
      render(inOffice(12));
      expect(state()).toMatchObject({ stage: "DRAFT", page: 3 });
      await click("검색");
      act(() => confirmSessionPrincipalInTab("member", { userId: 7, officeId: 12 }));
      expect(state()).toMatchObject({ keyword: "김고객", stage: "DRAFT", page: 3 });
      expect(window.location.href).toContain(address.split("&v=")[0]);
      act(() => confirmSessionPrincipalInTab("member", { userId: 8, officeId: 12 }));
      expect(state()).toEqual(DEFAULTS);
      expect(window.location.search).toBe("");
    });

    it.each([
      ["같은 사무소의 다른 계정", 8],
      ["누구인지 뒤늦게 확인된 같은 계정", 7],
    ])("계정을 확인하기 전에 떠난 기록은 %s으로 돌아와도 처음 상태로 연다", async (_, userId) => {
      resetConfirmedSessionPrincipalsForTest();
      render(inOffice(12));
      await click("조건");
      await click("쪽");
      expect(state()).toMatchObject({ stage: "DRAFT", page: 3 });
      cleanup();
      signIn(userId);
      render(inOffice(12));
      expect(state()).toEqual(DEFAULTS);
      expect(window.location.search).toBe("");
    });

    it("화면이 떠 있는 동안 계정이 확인되면 하던 상태를 그 계정의 기록으로 남긴다", async () => {
      resetConfirmedSessionPrincipalsForTest();
      render(inOffice(12));
      await click("검색");
      await click("조건");
      act(() => confirmSessionPrincipalInTab("member", { userId: 7, officeId: 12 }));
      const saved = state();
      expect(saved).toMatchObject({ keyword: "김고객", stage: "DRAFT" });
      cleanup();
      render(inOffice(12));
      expect(state()).toEqual(saved);
      cleanup();
      signIn(8);
      render(inOffice(12));
      expect(state()).toEqual(DEFAULTS);
    });

    it("돌아온 계정을 전혀 알 수 없으면 다른 사람이 남긴 기록을 되살리지 않는다", async () => {
      await leaveListWithState();
      cleanup();
      forgetConfirmedSessionPrincipalInTab("member");
      render(inOffice(12));
      expect(state()).toEqual(DEFAULTS);
      expect(window.location.search).toBe("");
    });

    it("누가 남겼는지 표시가 없는 주소는 공유받은 주소로 보고 조건을 그대로 연다", () => {
      signIn(8);
      visitTestUrl("/list?stage=DRAFT&page=3");
      render(inOffice(12));
      expect(state()).toMatchObject({ stage: "DRAFT", page: 3 });
      expect(window.location.search).toBe("?stage=DRAFT&page=3");
    });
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
