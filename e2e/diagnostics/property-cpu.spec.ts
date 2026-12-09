import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { TraceMap, originalPositionFor } from "@jridgewell/trace-mapping";
import { devices, expect, test } from "@playwright/test";
import { useMockOfficeRole } from "../support/app";

type Frame = { url: string; lineNumber: number; columnNumber: number };
type CpuNode = { id: number; callFrame: Frame };
type CpuProfile = { nodes: CpuNode[]; samples?: number[]; timeDeltas?: number[] };
type DiagWindow = Window & {
  __sairoDiag?: { clickAt: number; longTasks: Array<{ start: number; duration: number }> };
};

test.use({ ...devices["Pixel 7"] });

function localMap(url: string): TraceMap | null {
  try {
    const pathname = new URL(url).pathname;
    const marker = "/_next/static/";
    if (!pathname.startsWith(marker)) return null;
    const root = resolve(process.cwd(), ".next", "static");
    const script = resolve(root, pathname.slice(marker.length));
    if (!script.startsWith(root + "/") || !existsSync(script)) return null;
    const text = readFileSync(script, "utf8");
    const matches = [...text.matchAll(/[#@]\s*sourceMappingURL=([^\s*]+)/g)];
    const reference = matches.at(-1)?.[1];
    if (!reference || !reference.endsWith(".map")) return null;
    const mapPath = resolve(dirname(script), reference);
    if (!mapPath.startsWith(root + "/") || !existsSync(mapPath)) return null;
    return new TraceMap(readFileSync(mapPath, "utf8"));
  } catch {
    return null;
  }
}

function bucket(source: string | null): string {
  if (!source) return "unmapped";
  if (source.includes("office-access-gate")) return "office-access-gate";
  if (source.includes("property-list-screen")) return "property-list-screen";
  if (source.includes("data-table")) return "data-table";
  if (source.includes("react-dom")) return "react-dom";
  if (source.includes("next/dist")) return "next-runtime";
  return "other-mapped";
}

test("격리 Pixel 첫 매물 클릭의 스크립트·DOM·청크 비용을 함수 원본 모듈로 집계한다", async ({
  page,
}) => {
  await useMockOfficeRole(page, "OWNER");
  const propertyResponses: Array<{ bytes: number; rows: number; total: number }> = [];
  page.on("response", async (response) => {
    if (new URL(response.url()).pathname !== "/api/properties" || response.status() !== 200) return;
    try {
      const body = await response.body();
      const data = JSON.parse(body.toString()) as { items: unknown[]; totalElements: number };
      propertyResponses.push({
        bytes: body.byteLength,
        rows: data.items.length,
        total: data.totalElements,
      });
    } catch {
      // 네트워크 수치는 진단 보조값이다.
    }
  });
  await page.addInitScript(() => {
    const win = window as DiagWindow;
    win.__sairoDiag = { clickAt: 0, longTasks: [] };
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        win.__sairoDiag?.longTasks.push({ start: entry.startTime, duration: entry.duration });
      }
    }).observe({ type: "longtask", buffered: true });
  });
  await page.goto("/home", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("navigation", { name: "주요 메뉴" })).toBeVisible();

  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await cdp.send("Profiler.enable");
  await cdp.send("Profiler.setSamplingInterval", { interval: 2000 });
  await cdp.send("Profiler.start");
  await page.evaluate(() => {
    (window as DiagWindow).__sairoDiag!.clickAt = performance.now();
  });
  await page
    .getByRole("navigation", { name: "주요 메뉴" })
    .getByRole("link", { name: "매물 관리" })
    .click();
  await expect(page).toHaveURL(/\/properties$/);
  await expect(page.getByRole("table", { name: "매물 목록" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  const profile = (await cdp.send("Profiler.stop")).profile as CpuProfile;
  const timing = await page.evaluate(() => {
    const diag = (window as DiagWindow).__sairoDiag!;
    const resources = performance.getEntriesByType("resource") as PerformanceResourceTiming[];
    return {
      clickToSettledMs: performance.now() - diag.clickAt,
      longTasks: diag.longTasks.filter((item) => item.start >= diag.clickAt),
      chunks: resources
        .filter(
          (item) => item.name.includes("/_next/static/chunks/") && item.startTime >= diag.clickAt,
        )
        .map((item) => ({ bytes: item.transferSize, durationMs: item.duration })),
    };
  });

  const nodes = new Map(profile.nodes.map((node) => [node.id, node.callFrame]));
  const maps = new Map<string, TraceMap | null>();
  const selfMs: Record<string, number> = {};
  let mapsRead = 0;
  for (const [index, nodeId] of (profile.samples ?? []).entries()) {
    const frame = nodes.get(nodeId);
    if (!frame) continue;
    if (!maps.has(frame.url)) {
      const map = localMap(frame.url);
      maps.set(frame.url, map);
      if (map) mapsRead += 1;
    }
    const map = maps.get(frame.url);
    const source = map
      ? originalPositionFor(map, { line: frame.lineNumber + 1, column: frame.columnNumber }).source
      : null;
    const label = bucket(source);
    selfMs[label] = (selfMs[label] ?? 0) + (profile.timeDeltas?.[index] ?? 2000) / 1000;
  }
  const summary = {
    feSha: process.env.GITHUB_SHA ?? "local",
    scope: "FE mock only; not official BE 20만/100 session p95",
    samples: profile.samples?.length ?? 0,
    mapsRead,
    selfMs,
    propertyResponses,
    ...timing,
  };
  console.log(`FE_CPU_DIAG ${JSON.stringify(summary)}`);
  expect(mapsRead).toBeGreaterThan(0);
  expect(profile.samples?.length ?? 0).toBeGreaterThan(0);
});
