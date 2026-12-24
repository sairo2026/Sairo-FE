import { describe, expect, it } from "vitest";
import { aggregateParts, buildCompositionReport, groupOf } from "./chunk-composition.mjs";

async function* linesOf(records) {
  for (const record of records) yield typeof record === "string" ? record : JSON.stringify(record);
}

const part = (
  filename,
  source_path,
  size,
  compressed_size = Math.floor(size / 3),
  route = "/a",
) => ({
  type: "part",
  route,
  filename,
  source_path,
  size,
  compressed_size,
});

describe("청크 구성 보고", () => {
  it("소스 경로를 패키지·폴더 묶음으로 나눈다", () => {
    expect(groupOf("[project]/node_modules/zod/v4/core/schemas.js")).toBe("zod");
    expect(groupOf("[project]/node_modules/@tanstack/react-query/build/x.js")).toBe(
      "@tanstack/react-query",
    );
    expect(groupOf("[project]/node_modules/.pnpm/a/node_modules/react-dom/x.js")).toBe("react-dom");
    expect(groupOf("[project]/src/shared/contracts/office.ts")).toBe("src/shared/contracts");
    expect(groupOf("[project]/src/features/office/components/a.tsx")).toBe("src/features/office");
    expect(groupOf("[turbopack]/browser/runtime.js")).toBe("(turbopack 런타임)");
  });

  it("part 기록만 읽고 같은 파일·같은 조각은 경로가 달라도 한 번만 센다", async () => {
    const chunks = await aggregateParts(
      linesOf([
        '{"type":"module","ident":"x","path":"y","dependencies":{}}',
        part("static/chunks/a.js", "[project]/node_modules/zod/a.js", 3000, 900, "/signup"),
        part("static/chunks/a.js", "[project]/node_modules/zod/a.js", 3000, 900, "/login"),
        part("static/chunks/a.js", "[project]/src/shared/contracts/x.ts", 1000),
        "깨진 줄",
        '{"type":"part","filename":"static/chunks/a.js"',
      ]),
    );
    const chunk = chunks.get("static/chunks/a.js");
    expect(chunk.size).toBe(4000);
    expect(chunk.groups.get("zod").size).toBe(3000);
    expect(chunk.groups.get("src/shared/contracts").size).toBe(1000);
  });

  it("큰 청크 순서와 묶음 비중을 표로 만들고 CSS 등은 뺀다", async () => {
    const chunks = await aggregateParts(
      linesOf([
        part("static/chunks/big.js", "[project]/node_modules/react-dom/a.js", 7000),
        part("static/chunks/big.js", "[project]/node_modules/zod/a.js", 3000),
        part("static/chunks/small.js", "[project]/src/shared/ui/a.tsx", 500),
        part("static/chunks/style.css", "[project]/src/app/a.css", 99999),
      ]),
    );
    const report = buildCompositionReport(chunks, { topChunks: 2, topGroups: 1 });
    expect(report).toContain("**big.js** — 10.0 KB");
    expect(report.indexOf("big.js")).toBeLessThan(report.indexOf("small.js"));
    expect(report).toContain("| react-dom | 7.0 KB | 70% |");
    expect(report).toContain("| 그 밖 1개 | | |");
    expect(report).not.toContain("style.css");
  });

  it("브라우저([client-fs]) 파일이 있으면 서버 산출물은 뺀다", async () => {
    const chunks = await aggregateParts(
      linesOf([
        part("[client-fs]/_next/static/chunks/client.js", "[project]/node_modules/zod/a.js", 4000),
        part(
          "[output]/.next/server/chunks/ssr/server.js",
          "[project]/node_modules/next/a.js",
          9000,
        ),
      ]),
    );
    const report = buildCompositionReport(chunks);
    expect(report).toContain("**client.js**");
    expect(report).not.toContain("server.js");
    expect(report).toContain("브라우저가 받는 청크");
    expect(report).toContain("분석된 파일 이름 앞부분: [client-fs]/_next 1개, [output]/.next 1개");
  });

  it("브라우저 파일 이름이 하나도 없으면 전부 세고 그렇다고 알린다", async () => {
    const chunks = await aggregateParts(
      linesOf([part("other/a.js", "[project]/node_modules/zod/a.js", 4000)]),
    );
    const report = buildCompositionReport(chunks);
    expect(report).toContain("서버 쪽 산출물도 함께 셉니다");
    expect(report).toContain("**a.js**");
  });

  it("청크 정보가 없으면 안내만 남긴다", () => {
    expect(buildCompositionReport(new Map())).toContain("JS 청크 정보가 없습니다");
  });
});
