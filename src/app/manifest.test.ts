import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import manifest from "./manifest";

describe("웹 앱 manifest", () => {
  const icons = manifest().icons ?? [];

  it("설치형 앱 아이콘으로 쓸 PNG(192·512)와 마스크형 512가 있다", () => {
    const png = icons.filter((icon) => icon.type === "image/png");
    expect(png.some((icon) => icon.sizes === "192x192" && icon.purpose === "any")).toBe(true);
    expect(png.some((icon) => icon.sizes === "512x512" && icon.purpose === "any")).toBe(true);
    expect(png.some((icon) => icon.sizes === "512x512" && icon.purpose === "maskable")).toBe(true);
  });

  it("manifest가 가리키는 아이콘 파일이 모두 public에 있다", () => {
    for (const icon of icons) {
      expect(existsSync(path.join(process.cwd(), "public", icon.src)), icon.src).toBe(true);
    }
  });

  it("시작 주소와 범위는 업무 홈과 사이트 전체다", () => {
    const value = manifest();
    expect(value.start_url).toBe("/home");
    expect(value.scope).toBe("/");
    expect(value.display).toBe("standalone");
  });
});
