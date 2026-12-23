import { readdir, readFile, writeFile, appendFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

/**
 * 운영 빌드 산출물(.next)의 브라우저 JS 크기를 표로 남긴다. 의존성 없이 동작하며 실패해도 CI를 깨지 않는다.
 * - 전체: .next/static/chunks 아래 모든 .js의 원본·gzip -9 합계
 * - 경로별 첫 로드: 빌드가 남기는 매니페스트에서 찾은 초기 JS 청크의 원본·gzip 합계(매니페스트 형식이 바뀌면 '산출 정보 없음')
 * 사용: node scripts/bundle-report.mjs [.next 경로]  (GITHUB_STEP_SUMMARY가 있으면 거기에도 쓴다)
 */

export const REPORT_ROUTES = ["/signup", "/login", "/home", "/customers", "/import"];

export async function collectJs(dir, found = []) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) await collectJs(full, found);
    else if (entry.name.endsWith(".js")) found.push(full);
  }
  return found;
}

export function sizeOf(buffer) {
  return { raw: buffer.length, gzip: gzipSync(buffer, { level: 9 }).length };
}

async function readJson(file) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return null;
  }
}

/** 매니페스트 문자열에서 `static/chunks/…js` 경로를 모두 뽑는다. */
export function chunkPathsIn(text) {
  const found = new Set();
  for (const match of text.matchAll(/static\/chunks\/[^"'\\\s]+?\.js/g)) found.add(match[0]);
  return [...found];
}

/** 한 경로(page)의 초기 JS 청크 목록. 찾지 못하면 null. */
export async function routeChunks(nextDir, route) {
  const chunks = new Set();
  let hasRouteInfo = false;
  const appManifest = await readJson(path.join(nextDir, "app-build-manifest.json"));
  const appFiles = appManifest?.pages?.[`${route}/page`];
  if (Array.isArray(appFiles)) {
    hasRouteInfo = true;
    for (const file of appFiles) if (file.endsWith(".js")) chunks.add(file);
  }
  try {
    const text = await readFile(
      path.join(nextDir, "server", "app", route, "page_client-reference-manifest.js"),
      "utf8",
    );
    const entryIndex = text.indexOf('"entryJSFiles"');
    if (entryIndex >= 0) {
      hasRouteInfo = true;
      for (const file of chunkPathsIn(text.slice(entryIndex))) chunks.add(file);
    }
  } catch {
    // 이 경로의 클라이언트 참조 매니페스트가 없다.
  }
  if (!hasRouteInfo) return null;
  const build = await readJson(path.join(nextDir, "build-manifest.json"));
  // polyfillFiles는 noModule로만 내려가 모듈을 지원하는 브라우저는 받지 않으므로 첫 로드 합계에서 뺀다.
  // Next는 첫 로드에 rootMainFilesTree[pagePath]를 우선 쓰고 없을 때만 rootMainFiles를 쓴다(pagePath는 `/signup/page` 형태).
  const tree = build?.rootMainFilesTree;
  const normalized = route === "/" ? "" : route.replace(/\/$/, "");
  const treeFiles =
    tree && typeof tree === "object" ? (tree[`${normalized}/page`] ?? tree[normalized]) : undefined;
  const bootstrap = Array.isArray(treeFiles) ? treeFiles : (build?.rootMainFiles ?? []);
  for (const file of bootstrap)
    if (typeof file === "string" && file.endsWith(".js")) chunks.add(file);
  return [...chunks];
}

export async function measureFiles(nextDir, relativeFiles) {
  let raw = 0;
  let gzip = 0;
  let missing = 0;
  for (const rel of relativeFiles) {
    try {
      const size = sizeOf(await readFile(path.join(nextDir, rel)));
      raw += size.raw;
      gzip += size.gzip;
    } catch {
      missing += 1;
    }
  }
  return { raw, gzip, count: relativeFiles.length, missing };
}

const kb = (bytes) => `${(bytes / 1000).toFixed(1)} KB`;

export async function buildReport(nextDir, routes = REPORT_ROUTES) {
  const all = await collectJs(path.join(nextDir, "static", "chunks"));
  if (all.length === 0)
    return "## 번들 크기\n\n브라우저 번들 파일이 없습니다(빌드 전이거나 경로가 다릅니다).\n";
  let raw = 0;
  let gzip = 0;
  const largest = [];
  for (const file of all) {
    const size = sizeOf(await readFile(file));
    raw += size.raw;
    gzip += size.gzip;
    largest.push({ name: path.basename(file), ...size });
  }
  largest.sort((a, b) => b.raw - a.raw);
  const lines = [
    "## 번들 크기 (운영 빌드, 십진 KB)",
    "",
    "| 구분 | 파일 수 | 원본 | gzip -9 |",
    "| --- | ---: | ---: | ---: |",
    `| 전체 JS 청크 | ${all.length} | ${kb(raw)} | ${kb(gzip)} |`,
  ];
  for (const route of routes) {
    const chunks = await routeChunks(nextDir, route);
    if (chunks === null) {
      lines.push(`| ${route} 첫 로드 | - | 산출 정보 없음 | 산출 정보 없음 |`);
      continue;
    }
    const size = await measureFiles(nextDir, chunks);
    const note = size.missing > 0 ? ` (파일 ${size.missing}개 못 찾음)` : "";
    lines.push(`| ${route} 첫 로드 | ${size.count} | ${kb(size.raw)}${note} | ${kb(size.gzip)} |`);
  }
  lines.push("", "### 가장 큰 청크 10개", "", "| 파일 | 원본 | gzip -9 |", "| --- | ---: | ---: |");
  for (const item of largest.slice(0, 10)) {
    lines.push(`| ${item.name} | ${kb(item.raw)} | ${kb(item.gzip)} |`);
  }
  return `${lines.join("\n")}\n`;
}

async function main() {
  try {
    const nextDir = path.resolve(process.argv[2] ?? ".next");
    const report = await buildReport(nextDir);
    process.stdout.write(report);
    if (process.env.GITHUB_STEP_SUMMARY)
      await appendFile(process.env.GITHUB_STEP_SUMMARY, `${report}\n`);
    if (process.env.BUNDLE_REPORT_FILE)
      await writeFile(process.env.BUNDLE_REPORT_FILE, report, "utf8");
  } catch (error) {
    // 측정 실패가 CI를 깨뜨리면 안 된다.
    console.log(
      `번들 크기 보고를 만들지 못했습니다: ${error instanceof Error ? error.message : "알 수 없는 오류"}`,
    );
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
