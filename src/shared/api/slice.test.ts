import { describe, expect, it } from "vitest";
import { buildSliceBody, SliceMoveFieldsSchema } from "./slice";

describe("buildSliceBody", () => {
  const criteria = { sort: "createdAt,desc" };

  it("위치가 없으면 page만 보낸다", () => {
    expect(buildSliceBody(criteria, 50, { page: 0 })).toEqual({ criteria, size: 50, page: 0 });
  });

  it("cursor는 criteria 밖 최상위에 두고 page·edge를 함께 보내지 않는다", () => {
    const body = buildSliceBody(criteria, 50, { page: 3, cursor: "tok" });
    expect(body).toEqual({ criteria, size: 50, cursor: "tok" });
    expect("page" in body).toBe(false);
    expect("edge" in body).toBe(false);
    expect("cursor" in (body.criteria as object)).toBe(false);
  });

  it("edge는 최상위에 두고 page·cursor를 함께 보내지 않는다", () => {
    const body = buildSliceBody(criteria, 25, { page: 2, edge: "LAST" });
    expect(body).toEqual({ criteria, size: 25, edge: "LAST" });
    expect("page" in body).toBe(false);
    expect("cursor" in body).toBe(false);
  });
});

describe("SliceMoveFieldsSchema", () => {
  it("구 서버 응답(필드 없음)도 오류 없이 읽는다", () => {
    expect(SliceMoveFieldsSchema.parse({})).toEqual({});
  });

  it("null 은 그대로 두고 값 있는 cursor와 hasPrevious를 읽는다", () => {
    expect(
      SliceMoveFieldsSchema.parse({ nextCursor: null, prevCursor: "p", hasPrevious: true }),
    ).toEqual({ nextCursor: null, prevCursor: "p", hasPrevious: true });
  });

  it("형식이 틀린 값(빈 문자열, 숫자, 문자열 boolean)은 값 없음으로 읽고 오류로 만들지 않는다", () => {
    const parsed = SliceMoveFieldsSchema.parse({
      nextCursor: "",
      prevCursor: 7,
      hasPrevious: "true",
    });
    expect(parsed.nextCursor).toBeUndefined();
    expect(parsed.prevCursor).toBeUndefined();
    expect(parsed.hasPrevious).toBeUndefined();
  });
});
