import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildReport, chunkPathsIn, routeChunks } from "./bundle-report.mjs";

const created = [];

async function nextDir(files) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "bundle-report-"));
  created.push(dir);
  for (const [name, text] of Object.entries(files)) {
    const full = path.join(dir, name);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, text, "utf8");
  }
  return dir;
}

afterEach(async () => {
  for (const dir of created.splice(0)) await rm(dir, { recursive: true, force: true });
});

describe("번들 크기 보고", () => {
  it("매니페스트 문자열에서 청크 경로를 뽑는다", () => {
    expect(
      chunkPathsIn('"entryJSFiles":{"a":["static/chunks/a.js","static/chunks/b-1.js"]}'),
    ).toEqual(["static/chunks/a.js", "static/chunks/b-1.js"]);
  });

  it("noModule 폴리필은 경로별 첫 로드 합계에 넣지 않는다", async () => {
    const dir = await nextDir({
      "static/chunks/main.js": "a".repeat(2000),
      "static/chunks/signup.js": "b".repeat(3000),
      "static/chunks/polyfills.js": "c".repeat(9000),
      "build-manifest.json": JSON.stringify({
        rootMainFiles: ["static/chunks/main.js"],
        polyfillFiles: ["static/chunks/polyfills.js"],
      }),
      "server/app/signup/page_client-reference-manifest.js":
        'globalThis.x={"entryJSFiles":{"p":["static/chunks/signup.js"]}}',
    });
    const files = await routeChunks(dir, "/signup");
    expect(files).toEqual(
      expect.arrayContaining(["static/chunks/main.js", "static/chunks/signup.js"]),
    );
    expect(files).not.toContain("static/chunks/polyfills.js");
  });

  it("경로별 부트스트랩 목록(rootMainFilesTree)이 있으면 공통 목록보다 우선한다", async () => {
    const dir = await nextDir({
      "static/chunks/main.js": "a".repeat(2000),
      "static/chunks/main-signup.js": "d".repeat(4000),
      "static/chunks/signup.js": "b".repeat(3000),
      "build-manifest.json": JSON.stringify({
        rootMainFiles: ["static/chunks/main.js"],
        rootMainFilesTree: { "/signup/page": ["static/chunks/main-signup.js"] },
      }),
      "server/app/signup/page_client-reference-manifest.js":
        'globalThis.x={"entryJSFiles":{"p":["static/chunks/signup.js"]}}',
    });
    const files = await routeChunks(dir, "/signup");
    expect(files).toContain("static/chunks/main-signup.js");
    expect(files).not.toContain("static/chunks/main.js");
  });

  it("전체 합계와 경로별 첫 로드를 표로 만든다", async () => {
    const dir = await nextDir({
      "static/chunks/main.js": "a".repeat(2000),
      "static/chunks/signup.js": "b".repeat(3000),
      "build-manifest.json": JSON.stringify({ rootMainFiles: ["static/chunks/main.js"] }),
      "server/app/signup/page_client-reference-manifest.js":
        'globalThis.x={"entryJSFiles":{"p":["static/chunks/signup.js"]}}',
    });
    const report = await buildReport(dir, ["/signup", "/nope"]);
    expect(report).toContain("| 전체 JS 청크 | 2 | 5.0 KB |");
    expect(report).toContain("| /signup 첫 로드 | 2 | 5.0 KB |");
    expect(report).toContain("| /nope 첫 로드 | - | 산출 정보 없음 |");
  });

  it("경로 정보가 없으면 null을 돌려준다", async () => {
    const dir = await nextDir({ "static/chunks/a.js": "x" });
    expect(await routeChunks(dir, "/signup")).toBeNull();
  });

  it("빌드 산출물이 없으면 안내만 낸다", async () => {
    const dir = await nextDir({});
    expect(await buildReport(dir)).toContain("번들 파일이 없습니다");
  });
});
