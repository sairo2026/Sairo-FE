import { describe, expect, it } from "vitest";
import {
  OFFSET_DEPTH_LIMIT,
  SLICE_RESET_NOTICE,
  SliceNavigationController,
} from "./slice-navigation";

function make(size = 25) {
  return new SliceNavigationController("k", size);
}

describe("SliceNavigationController 이동", () => {
  it("처음에는 1쪽이고 쪽 번호(offset)로 이동한다", () => {
    const nav = make();
    expect(nav.getSnapshot().position).toEqual({ kind: "page", page: 0 });
    nav.next();
    expect(nav.getSnapshot().position).toEqual({ kind: "page", page: 1 });
    expect(nav.getSnapshot().label).toEqual({ kind: "number", n: 2 });
    nav.previous();
    expect(nav.getSnapshot().position).toEqual({ kind: "page", page: 0 });
  });

  it("1만 건보다 깊은 쪽 번호로는 이동하지 않는다", () => {
    const nav = make(25);
    expect(nav.goToPage(400)).toBe(true); // 시작 위치 9,975
    expect(nav.goToPage(401)).toBe(false); // 시작 위치 10,000
    expect(nav.getSnapshot().label).toEqual({ kind: "number", n: 400 });
    expect(OFFSET_DEPTH_LIMIT).toBe(10_000);
  });

  it("얕은 마지막 쪽 다음은 서버가 준 cursor로 이어 가고 쪽 번호가 늘어난다", () => {
    const nav = make(25);
    nav.goToPage(400);
    nav.next("cursor-after-400");
    expect(nav.getSnapshot().position).toEqual({ kind: "cursor", cursor: "cursor-after-400" });
    expect(nav.getSnapshot().label).toEqual({ kind: "number", n: 401 });
  });

  it("cursor가 없으면 깊은 쪽으로 이동하지 않는다", () => {
    const nav = make(25);
    nav.goToPage(400);
    const before = nav.getSnapshot();
    nav.next(undefined);
    nav.next(null);
    expect(nav.getSnapshot()).toBe(before);
  });

  it("깊은 쪽에서 이전으로 돌아오면 얕아지는 지점부터 쪽 번호로 이동한다", () => {
    const nav = make(25);
    nav.goToPage(400);
    nav.next("c401");
    nav.previous("p400");
    // 400쪽의 시작 위치(9,975)는 쪽 번호로 갈 수 있는 깊이라 cursor 대신 쪽 번호를 쓴다.
    expect(nav.getSnapshot().position).toEqual({ kind: "page", page: 399 });
    expect(nav.getSnapshot().label).toEqual({ kind: "number", n: 400 });
    nav.previous("p399");
    expect(nav.getSnapshot().position).toEqual({ kind: "page", page: 398 });
  });

  it("끝으로 이동했다가 이전으로 올라온 쪽이 1만 건보다 깊으면 cursor로 이동한다", () => {
    const nav = make(25);
    nav.goToPage(400);
    nav.next("c401");
    nav.next("c402");
    nav.previous("p401");
    expect(nav.getSnapshot().position).toEqual({ kind: "cursor", cursor: "p401" });
    expect(nav.getSnapshot().label).toEqual({ kind: "number", n: 401 });
  });

  it("끝으로 이동하면 끝 표시가 되고 이전은 prevCursor로, 다음은 앞쪽으로 되돌아간다", () => {
    const nav = make();
    nav.last();
    expect(nav.getSnapshot().position).toEqual({ kind: "last" });
    expect(nav.getSnapshot().label).toEqual({ kind: "end", back: 0 });
    nav.previous("p1");
    expect(nav.getSnapshot().label).toEqual({ kind: "end", back: 1 });
    nav.previous("p2");
    expect(nav.getSnapshot().label).toEqual({ kind: "end", back: 2 });
    nav.next("n1");
    expect(nav.getSnapshot().position).toEqual({ kind: "cursor", cursor: "n1" });
    expect(nav.getSnapshot().label).toEqual({ kind: "end", back: 1 });
  });

  it("끝에서 cursor가 없으면 더 뒤로 이동하지 않고, 있으면 끝 표시를 유지한 채 이어서 이동한다", () => {
    const nav = make();
    nav.last();
    const before = nav.getSnapshot();
    nav.next(undefined);
    expect(nav.getSnapshot()).toBe(before);
    nav.next("n");
    expect(nav.getSnapshot().position).toEqual({ kind: "cursor", cursor: "n" });
    expect(nav.getSnapshot().label).toEqual({ kind: "end", back: 0 });
  });

  it("끝에서 prevCursor가 없으면 이전으로 이동하지 않는다", () => {
    const nav = make();
    nav.last();
    const before = nav.getSnapshot();
    nav.previous(null);
    expect(nav.getSnapshot()).toBe(before);
  });
});

describe("SliceNavigationController 쪽 크기별 쪽 번호 한도", () => {
  it.each([
    [25, 400, 401],
    [50, 200, 201],
    [100, 100, 101],
  ])(
    "쪽 크기 %i건은 %i쪽까지 쪽 번호로, %i쪽부터는 cursor로만 이동한다",
    (size, reachable, deep) => {
      const nav = make(size);
      expect((reachable - 1) * size).toBeLessThan(OFFSET_DEPTH_LIMIT);
      expect((deep - 1) * size).toBeGreaterThanOrEqual(OFFSET_DEPTH_LIMIT);
      expect(nav.goToPage(reachable)).toBe(true);
      expect(nav.getSnapshot().position).toEqual({ kind: "page", page: reachable - 1 });
      expect(nav.goToPage(deep)).toBe(false);
      nav.next("c");
      expect(nav.getSnapshot().position).toEqual({ kind: "cursor", cursor: "c" });
      expect(nav.getSnapshot().label).toEqual({ kind: "number", n: deep });
    },
  );

  it("연속으로 다음을 눌러도 같은 응답의 cursor를 한 번만 쓴다", () => {
    const nav = make(25);
    nav.goToPage(400);
    nav.next("c401");
    nav.next(undefined);
    expect(nav.getSnapshot().position).toEqual({ kind: "cursor", cursor: "c401" });
  });
});

describe("SliceNavigationController 조건 변경", () => {
  it("조건이나 쪽 크기가 바뀌면 cursor를 버리고 처음 쪽으로 돌아간다", () => {
    const nav = make();
    nav.last();
    nav.previous("p1");
    nav.configure("filtered", 25);
    expect(nav.getSnapshot().key).toBe("filtered");
    expect(nav.getSnapshot().position).toEqual({ kind: "page", page: 0 });
    expect(nav.getSnapshot().label).toEqual({ kind: "number", n: 1 });
    nav.goToPage(3);
    nav.configure("filtered", 50);
    expect(nav.getSnapshot().position).toEqual({ kind: "page", page: 0 });
  });

  it("조건이 바뀌어도 cursor 계약을 확인한 사실은 유지한다", () => {
    const nav = make();
    nav.observe({ version: nav.getSnapshot().version, itemCount: 1, contract: true });
    expect(nav.getSnapshot().supportsCursor).toBe(true);
    nav.configure("filtered", 25);
    expect(nav.getSnapshot().supportsCursor).toBe(true);
    nav.last();
    nav.first();
    expect(nav.getSnapshot().supportsCursor).toBe(true);
  });

  it("계약 필드가 없는 응답이 오면 이미 확인했던 cursor 지원을 내린다(서버 되돌림)", () => {
    const nav = make();
    nav.observe({ version: nav.getSnapshot().version, itemCount: 1, contract: true });
    expect(nav.getSnapshot().supportsCursor).toBe(true);
    nav.observe({ version: nav.getSnapshot().version, itemCount: 1, contract: false });
    expect(nav.getSnapshot().supportsCursor).toBe(false);
    nav.observe({ version: nav.getSnapshot().version, itemCount: 1, contract: true });
    expect(nav.getSnapshot().supportsCursor).toBe(true);
  });

  it("끝·cursor 위치에서 계약 필드가 없는 응답이 오면 처음 쪽으로 돌아가고 안내한다(서버 되돌림)", () => {
    for (const move of [
      (nav: SliceNavigationController) => nav.last(),
      (nav: SliceNavigationController) => {
        nav.goToPage(400);
        nav.next("c401");
      },
    ]) {
      const nav = make(25);
      move(nav);
      nav.observe({ version: nav.getSnapshot().version, itemCount: 25, contract: false });
      expect(nav.getSnapshot().position).toEqual({ kind: "page", page: 0 });
      expect(nav.getSnapshot().notice).toBe(SLICE_RESET_NOTICE);
      expect(nav.getSnapshot().supportsCursor).toBe(false);
    }
  });

  it("정상 응답을 이미 확인한 끝·cursor 위치를 다시 조회해 구 서버 응답이 와도 처음 쪽으로 돌아간다", () => {
    const nav = make(25);
    nav.last();
    const version = nav.getSnapshot().version;
    nav.observe({ version, itemCount: 25, hasPrevious: true, contract: true });
    expect(nav.getSnapshot().position).toEqual({ kind: "last" });
    // 창 포커스 복귀 같은 재조회가 같은 이동에 대해 구 서버 응답을 받는다.
    nav.observe({ version, itemCount: 25, contract: false });
    expect(nav.getSnapshot().position).toEqual({ kind: "page", page: 0 });
    expect(nav.getSnapshot().notice).toBe(SLICE_RESET_NOTICE);
    expect(nav.getSnapshot().supportsCursor).toBe(false);
    // 복귀한 처음 쪽에서 같은 응답이 반복돼도 다시 돌아가지 않는다.
    const afterReset = nav.getSnapshot();
    nav.observe({ version: afterReset.version, itemCount: 25, contract: false });
    expect(nav.getSnapshot()).toBe(afterReset);
  });

  it("쪽 번호 위치에서 계약 필드가 없는 응답이 와도 돌아가지 않는다", () => {
    const nav = make(25);
    nav.goToPage(3);
    nav.observe({ version: nav.getSnapshot().version, itemCount: 25, contract: false });
    expect(nav.getSnapshot().position).toEqual({ kind: "page", page: 2 });
    expect(nav.getSnapshot().notice).toBeUndefined();
  });

  it("오류 응답처럼 계약 여부를 알 수 없는 관찰은 cursor 지원 여부를 바꾸지 않는다", () => {
    const nav = make();
    nav.observe({ version: nav.getSnapshot().version, itemCount: 1, contract: true });
    nav.observe({ version: nav.getSnapshot().version, itemCount: 1 });
    expect(nav.getSnapshot().supportsCursor).toBe(true);
  });

  it("계약 필드가 없는 응답만 받았으면 cursor를 지원하는 것으로 보지 않는다", () => {
    const nav = make();
    nav.observe({ version: nav.getSnapshot().version, itemCount: 1, contract: false });
    expect(nav.getSnapshot().supportsCursor).toBe(false);
  });

  it("같은 조건으로 configure해도 이동 상태를 유지한다", () => {
    const nav = make();
    nav.goToPage(3);
    const before = nav.getSnapshot();
    nav.configure("k", 25);
    expect(nav.getSnapshot()).toBe(before);
  });
});

describe("SliceNavigationController 빈 쪽·cursor 오류 복귀", () => {
  function observeNow(nav: SliceNavigationController, rest: object) {
    nav.observe({ version: nav.getSnapshot().version, itemCount: 0, ...rest });
  }

  it("cursor로 이동한 쪽이 비면 처음 쪽으로 돌아가고 안내한다", () => {
    const nav = make();
    nav.last();
    nav.previous("p1");
    observeNow(nav, { hasPrevious: true });
    const snapshot = nav.getSnapshot();
    expect(snapshot.position).toEqual({ kind: "page", page: 0 });
    expect(snapshot.notice).toBe(SLICE_RESET_NOTICE);
  });

  it("쪽 번호 이동(page>0)이 비어도 처음 쪽으로 돌아간다", () => {
    const nav = make();
    nav.goToPage(3);
    observeNow(nav, {});
    expect(nav.getSnapshot().position).toEqual({ kind: "page", page: 0 });
    expect(nav.getSnapshot().notice).toBe(SLICE_RESET_NOTICE);
  });

  it("끝으로 이동했는데 앞에 행이 남은 채 비면 돌아가지만, 전체가 비어 있으면 일반 빈 목록이다", () => {
    const nav = make();
    nav.last();
    observeNow(nav, { hasPrevious: false });
    expect(nav.getSnapshot().position).toEqual({ kind: "last" });
    expect(nav.getSnapshot().notice).toBeUndefined();
  });

  it("처음 쪽이 비어 있으면 일반 빈 목록으로 두고 반복해서 돌아가지 않는다", () => {
    const nav = make();
    observeNow(nav, {});
    expect(nav.getSnapshot().notice).toBeUndefined();
    expect(nav.getSnapshot().position).toEqual({ kind: "page", page: 0 });
  });

  it("복귀한 처음 쪽이 다시 비어도 다시 돌아가지 않는다", () => {
    const nav = make();
    nav.goToPage(2);
    observeNow(nav, {});
    const afterReset = nav.getSnapshot();
    expect(afterReset.notice).toBe(SLICE_RESET_NOTICE);
    observeNow(nav, {});
    expect(nav.getSnapshot()).toBe(afterReset);
  });

  it("같은 이동에 대한 응답은 한 번만 처리한다", () => {
    const nav = make();
    nav.goToPage(2);
    const version = nav.getSnapshot().version;
    nav.observe({ version, itemCount: 0 });
    const afterReset = nav.getSnapshot();
    nav.observe({ version, itemCount: 0 });
    expect(nav.getSnapshot()).toBe(afterReset);
  });

  it("이미 지난 이동의 응답은 무시한다", () => {
    const nav = make();
    nav.goToPage(2);
    const stale = nav.getSnapshot().version;
    nav.goToPage(3);
    const before = nav.getSnapshot();
    nav.observe({ version: stale, itemCount: 0 });
    expect(nav.getSnapshot()).toBe(before);
  });

  it("cursor가 거절되면 처음 쪽으로 돌아간다", () => {
    const nav = make();
    nav.last();
    nav.previous("bad");
    nav.observe({ version: nav.getSnapshot().version, itemCount: 1, cursorRejected: true });
    expect(nav.getSnapshot().position).toEqual({ kind: "page", page: 0 });
    expect(nav.getSnapshot().notice).toBe(SLICE_RESET_NOTICE);
  });

  it("cursor를 보내지 않은 요청의 거절은 처음으로 돌아가는 근거가 아니다", () => {
    const nav = make();
    nav.last();
    nav.observe({ version: nav.getSnapshot().version, itemCount: 1, cursorRejected: true });
    expect(nav.getSnapshot().position).toEqual({ kind: "last" });
  });

  it("안내는 닫을 수 있고 다른 이동을 하면 사라진다", () => {
    const nav = make();
    nav.goToPage(2);
    observeNow(nav, {});
    nav.dismissNotice();
    expect(nav.getSnapshot().notice).toBeUndefined();
    nav.goToPage(2);
    observeNow(nav, {});
    nav.next();
    expect(nav.getSnapshot().notice).toBeUndefined();
  });
});
