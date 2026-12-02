import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const OPS_DIR = __dirname;

function pageFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return pageFiles(path);
    return entry.name === "page.tsx" ? [path] : [];
  });
}

describe("운영 화면 페이지 제목", () => {
  it("운영 화면 제목은 모두 '… | 사이로 운영' 형식이다", () => {
    const files = pageFiles(OPS_DIR);
    expect(files.length).toBeGreaterThan(40);
    const titles = files.map((file) => ({
      file: file.slice(OPS_DIR.length),
      title: /title:\s*"([^"]+)"/.exec(readFileSync(file, "utf8"))?.[1],
    }));
    const wrong = titles.filter((item) => !item.title?.endsWith(" | 사이로 운영"));
    expect(wrong).toEqual([]);
  });
});
