import { mkdir, writeFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { settle } from "../support/app";

const OUT = "home-evidence";
const VIEWPORTS = [
  { width: 2560, height: 1440 },
  { width: 1920, height: 1080 },
  { width: 1440, height: 900 },
  { width: 1366, height: 768 },
  { width: 1280, height: 800 },
  { width: 1200, height: 800 },
  { width: 1024, height: 768 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
  { width: 320, height: 720 },
];

test("시연 데이터 홈: 뷰포트별 배치 측정과 캡처", async ({ page }) => {
  test.setTimeout(240_000);
  await mkdir(OUT, { recursive: true });
  await page.goto("/home");
  await settle(page);
  await expect(page.locator("[data-demo-badge]")).toBeVisible();
  const rows: unknown[] = [];
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize(viewport);
    await page.waitForTimeout(400);
    const m = await page.evaluate(() => {
      const box = (selector: string) => {
        const e = document.querySelector(selector);
        if (!e) return null;
        const r = e.getBoundingClientRect();
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width };
      };
      const status = document.querySelector('[aria-labelledby="home-status"]');
      const links = status ? [...status.querySelectorAll("a")] : [];
      const tiles = links.map((a) => a.getBoundingClientRect());
      const statusRect = status?.getBoundingClientRect();
      return {
        tasks: box('[aria-labelledby="home-tasks"]'),
        status: box('[aria-labelledby="home-status"]'),
        calendar: box('[aria-labelledby="home-calendar"]'),
        tileCount: links.length,
        tileColumns: status
          ? getComputedStyle(status.querySelector("ul") as Element).gridTemplateColumns.split(" ")
              .length
          : 0,
        textClipped: links.filter((a) => a.scrollWidth > a.clientWidth + 1).length,
        outsideCard: statusRect
          ? tiles.filter((t) => t.right > statusRect.right + 0.5 || t.left < statusRect.left - 0.5)
              .length
          : -1,
        overlap: (() => {
          const rects = [
            box('[aria-labelledby="home-tasks"]'),
            box('[aria-labelledby="home-status"]'),
            box('[aria-labelledby="home-calendar"]'),
          ];
          let n = 0;
          for (let i = 0; i < rects.length; i++)
            for (let j = i + 1; j < rects.length; j++) {
              const a = rects[i];
              const b = rects[j];
              if (
                a &&
                b &&
                a.left < b.right - 0.5 &&
                b.left < a.right - 0.5 &&
                a.top < b.bottom - 0.5 &&
                b.top < a.bottom - 0.5
              )
                n++;
            }
          return n;
        })(),
        overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });
    rows.push({ viewport, ...m });
    await page.screenshot({
      path: `${OUT}/home-${viewport.width}x${viewport.height}.png`,
      fullPage: true,
    });
    expect(m.tileCount).toBe(9);
    expect(m.textClipped).toBe(0);
    expect(m.outsideCard).toBe(0);
    expect(m.overlap).toBe(0);
    expect(m.overflowX).toBeLessThanOrEqual(1);
    const status = m.status;
    const calendar = m.calendar;
    const tasks = m.tasks;
    if (!status || !calendar || !tasks) throw new Error("홈 영역을 찾지 못했습니다.");
    expect(Math.abs(status.width - calendar.width)).toBeLessThanOrEqual(1);
    expect(Math.abs(status.left - calendar.left)).toBeLessThanOrEqual(1);
    expect(status.bottom).toBeLessThanOrEqual(calendar.top + 1);
    if (viewport.width >= 1200) {
      expect(tasks.right).toBeLessThanOrEqual(status.left);
      expect(tasks.width).toBeGreaterThan(status.width);
    } else {
      expect(tasks.bottom).toBeLessThanOrEqual(status.top + 1);
    }
  }
  await writeFile(`${OUT}/geometry.json`, JSON.stringify(rows, null, 2));
});
