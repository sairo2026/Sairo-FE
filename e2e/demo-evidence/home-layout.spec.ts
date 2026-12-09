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

test("시연은 모의 카드만 등록하고 서버로 API 요청을 전달하지 않는다", async ({ page, request }) => {
  const pgRequests: string[] = [];
  page.on("request", (entry) => {
    const url = new URL(entry.url());
    if (url.hostname.endsWith(".tosspayments.com")) pgRequests.push(url.origin);
  });
  const unhandled = await request.get("/api/demo-private-network-check");
  expect(unhandled.status()).toBe(404);
  await page.goto("/billing/card");
  await expect(page.locator("[data-demo-badge]")).toBeVisible();
  await expect(page.getByText(/시연용 카드가 등록됩니다/)).toBeVisible();
  await page.getByRole("checkbox", { name: "위 안내를 확인했습니다." }).press("Space");
  await page.getByRole("button", { name: "카드 등록", exact: true }).click();
  await expect(page.getByText(/결제수단이 등록됐습니다/)).toBeVisible();
  expect(pgRequests).toEqual([]);
});

test("시연 요금과 도입 문의는 모의 데이터로 끝까지 동작한다", async ({ page }) => {
  await page.goto("/pricing");
  const pricing = page.getByRole("list", { name: "정액 요금제" });
  for (const amount of ["39,000원", "59,000원", "79,000원"]) {
    await expect(pricing).toContainText(amount);
  }
  const promotion = page.getByRole("region", { name: "출시 프로모션 안내" });
  await expect(promotion).toContainText("19,500원");
  await expect(promotion).toContainText("3개월");
  await page.getByLabel(/회사 또는 사무소 이름/).fill("시연 사무소");
  await page.getByLabel(/담당자 이름/).fill("시연 담당자");
  await page.getByLabel(/담당자 이메일/).fill("demo-inquiry@example.invalid");
  await page.getByLabel(/연락처/).fill("01012345678");
  await page.getByLabel(/사무소 또는 지점 수/).fill("2");
  await page.getByLabel(/예상 사용자 수/).fill("15");
  await page
    .getByLabel("문의 내용", { exact: true })
    .fill("시연에서 도입으로 이어지는지 확인합니다.");
  await page.getByRole("checkbox", { name: /개인정보 처리 안내를 확인했습니다/ }).press("Space");
  await page.getByRole("button", { name: "도입 문의 접수" }).click();
  await expect(page.getByText(/도입 문의를 접수했습니다. 접수 번호는/)).toBeVisible();
  await page.goto("/billing/plans");
  await page.getByRole("button", { name: "개인 견적 보기" }).click();
  await expect(page.getByText("39,000원 (부가세 포함)", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "견적 수락 기록" })).toHaveCount(0);
});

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
