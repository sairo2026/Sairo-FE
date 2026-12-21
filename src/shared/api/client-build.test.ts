import { describe, expect, it } from "vitest";
import { readClientBuild } from "./client-build";

describe("readClientBuild", () => {
  it.each([
    ["0123abcd", "0123abcd"],
    ["ABCDEF12", "dev"],
    ["0123abc", "dev"],
    ["0123abcde", "dev"],
    ["", "dev"],
    [undefined, "dev"],
  ])("%s는 %s로 읽는다", (raw, expected) => {
    expect(readClientBuild(raw)).toBe(expected);
  });
});
