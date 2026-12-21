import { describe, expect, it } from "vitest";
import { ApiError } from "@/shared/api/api-error";
import { initialSliceNav } from "./slice-navigation";
import {
  hasCursorContract,
  isCursorRejected,
  sliceApproximate,
  sliceChangePage,
  slicePaging,
  sliceTotalCount,
} from "./slice-paging";

function invalid(field: string) {
  return new ApiError(400, {
    code: "INVALID_REQUEST",
    message: "입력값을 확인해 주세요.",
    fieldErrors: [{ field, message: "x" }],
  });
}

describe("isCursorRejected", () => {
  it("400 INVALID_REQUEST이고 첫 오류 필드가 cursor일 때만 참이다", () => {
    expect(isCursorRejected(invalid("cursor"))).toBe(true);
    expect(isCursorRejected(invalid("edge"))).toBe(false);
    expect(isCursorRejected(invalid("size"))).toBe(false);
    expect(isCursorRejected(new ApiError(400, { code: "INVALID_REQUEST", message: "오류" }))).toBe(
      false,
    );
    expect(
      isCursorRejected(
        new ApiError(500, {
          code: "INTERNAL_ERROR",
          message: "오류",
          fieldErrors: [{ field: "cursor", message: "x" }],
        }),
      ),
    ).toBe(false);
    expect(isCursorRejected(new Error("cursor"))).toBe(false);
  });
});

describe("slicePaging", () => {
  const noop = () => undefined;
  const slice = (nav: ReturnType<typeof initialSliceNav>) => ({
    nav: { ...nav, supportsCursor: nav.supportsCursor || nav.key !== "legacy" },
    first: noop,
    last: noop,
  });

  it("총 건수를 모르면 끝으로 이동할 수 있고 첫 쪽에서는 처음 단추가 없다", () => {
    const paging = slicePaging(
      slice(initialSliceNav("k", 25)),
      { hasPrevious: false },
      undefined,
      25,
    );
    expect(paging.onLast).toBeDefined();
    expect(paging.onFirst).toBeUndefined();
    expect(paging.hasPrevious).toBe(false);
  });

  it("cursor 계약 필드를 받기 전(구 서버)에는 끝으로 단추를 두지 않는다", () => {
    const legacy = initialSliceNav("legacy", 25);
    const paging = slicePaging(
      { nav: legacy, first: noop, last: noop },
      { hasPrevious: undefined },
      undefined,
      25,
    );
    expect(paging.onLast).toBeUndefined();
  });

  it("끝·cursor 위치에서는 응답이 없어도 처음 단추로 돌아갈 수 있다", () => {
    const atEnd = {
      ...initialSliceNav("k", 25),
      position: { kind: "last" } as const,
      label: { kind: "end", back: 0 } as const,
    };
    expect(slicePaging(slice(atEnd), undefined, undefined, 25).onFirst).toBeDefined();
    const deep = {
      ...initialSliceNav("k", 25),
      position: { kind: "cursor", cursor: "c" } as const,
      label: { kind: "number", n: 401 } as const,
    };
    expect(slicePaging(slice(deep), undefined, undefined, 25).onFirst).toBeDefined();
  });

  it("총 건수를 모르고 쪽 번호로 2쪽 이후에 있으면 처음 단추가 나오고, 총 건수를 알면 번호 단추가 대신한다", () => {
    const shallow = {
      ...initialSliceNav("k", 25),
      position: { kind: "page", page: 3 } as const,
      label: { kind: "number", n: 4 } as const,
    };
    expect(slicePaging(slice(shallow), { hasPrevious: true }, undefined, 25).onFirst).toBeDefined();
    expect(slicePaging(slice(shallow), { hasPrevious: true }, 426, 25).onFirst).toBeUndefined();
    expect(
      slicePaging(slice(initialSliceNav("k", 25)), { hasPrevious: false }, undefined, 25).onFirst,
    ).toBeUndefined();
  });

  it("총 건수가 작아 마지막 쪽 번호로 갈 수 있으면 끝으로 단추를 두지 않는다", () => {
    const paging = slicePaging(slice(initialSliceNav("k", 25)), undefined, 426, 25);
    expect(paging.onLast).toBeUndefined();
  });

  it("총 건수가 1만 건을 넘어 마지막 쪽 번호로 갈 수 없으면 끝으로 단추와 접근 가능한 번호 제한을 둔다", () => {
    const paging = slicePaging(slice(initialSliceNav("k", 25)), undefined, 12_345, 25);
    expect(paging.onLast).toBeDefined();
    expect(paging.reachable?.(400)).toBe(true);
    expect(paging.reachable?.(401)).toBe(false);
  });

  it("끝으로 이동한 뒤에는 끝 표시를 하고 총 건수를 보여주지 않는다", () => {
    const nav = { ...initialSliceNav("k", 25), label: { kind: "end", back: 2 } as const };
    expect(slicePaging(slice(nav), { hasPrevious: true }, 500, 25).currentLabel).toBe(
      "끝에서 2쪽 앞",
    );
    expect(sliceTotalCount(nav, 500)).toBeUndefined();
    expect(sliceTotalCount(initialSliceNav("k", 25), 500)).toBe(500);
  });
});

describe("sliceChangePage", () => {
  it("바로 앞·뒤 쪽은 응답의 cursor를 쓰고 그 밖은 쪽 번호로 이동한다", () => {
    const calls: string[] = [];
    const mover = {
      nav: { ...initialSliceNav("k", 25), label: { kind: "number", n: 5 } as const },
      next: (c?: string | null) => calls.push(`next:${c}`),
      previous: (c?: string | null) => calls.push(`prev:${c}`),
      goToPage: (n: number) => (calls.push(`go:${n}`), true),
    };
    const data = { nextCursor: "N", prevCursor: "P" };
    sliceChangePage(mover, data, 6);
    sliceChangePage(mover, data, 4);
    sliceChangePage(mover, data, 1);
    expect(calls).toEqual(["next:N", "prev:P", "go:1"]);
  });
});

describe("sliceChangePage 끝 표시 쪽", () => {
  it("현재 쪽(끝) 단추를 눌러도 이동하지 않고, 앞뒤 단추는 cursor로 이동한다", () => {
    const calls: string[] = [];
    const mover = {
      nav: { ...initialSliceNav("k", 25), label: { kind: "end", back: 1 } as const },
      next: (c?: string | null) => calls.push(`next:${c}`),
      previous: (c?: string | null) => calls.push(`prev:${c}`),
      goToPage: (n: number) => (calls.push(`go:${n}`), true),
    };
    const data = { nextCursor: "N", prevCursor: "P" };
    sliceChangePage(mover, data, 1); // 현재 쪽 단추
    sliceChangePage(mover, data, 2); // 다음
    sliceChangePage(mover, data, 0); // 이전
    expect(calls).toEqual(["next:N", "prev:P"]);
  });
});

describe("hasCursorContract", () => {
  it("cursor 계약 필드가 하나라도 있으면 참이고 모두 없으면 거짓이다", () => {
    expect(hasCursorContract({})).toBe(false);
    expect(hasCursorContract({ hasPrevious: false })).toBe(true);
    expect(hasCursorContract({ nextCursor: null })).toBe(true);
    expect(hasCursorContract({ prevCursor: "p" })).toBe(true);
  });
});

describe("sliceApproximate", () => {
  it("cursor로 이동해 번호가 있는 쪽만 대략의 위치이고, 끝 표시·쪽 번호 이동은 아니다", () => {
    const base = initialSliceNav("k", 25);
    expect(sliceApproximate(base)).toBe(false);
    expect(
      sliceApproximate({
        ...base,
        position: { kind: "cursor", cursor: "c" },
        label: { kind: "number", n: 401 },
      }),
    ).toBe(true);
    expect(
      sliceApproximate({
        ...base,
        position: { kind: "cursor", cursor: "c" },
        label: { kind: "end", back: 1 },
      }),
    ).toBe(false);
    expect(
      sliceApproximate({ ...base, position: { kind: "last" }, label: { kind: "end", back: 0 } }),
    ).toBe(false);
  });
});
