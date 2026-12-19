import { describe, expect, it } from "vitest";
import { ApiError } from "@/shared/api/api-error";
import { initialSliceNav } from "./slice-navigation";
import { isCursorRejected, sliceChangePage, slicePaging, sliceTotalCount } from "./slice-paging";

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
    nav,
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
