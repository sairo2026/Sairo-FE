import { expect, test, type Page } from "@playwright/test";
import { settle, useMockOfficeRole } from "../support/app";
import { fixMockClock } from "../support/scenario";

// 진단 전용. 병합하지 않는다. 새 기능 값이 켜진 서버처럼 합성 값을 붙여 화면을 찍는다.
const FEATURES =
  "homeOverview,homeRecontact,taskImportance,contactDates,contactDetails,listFilters,matchExclusion,recommendationReasons,customerTimeline,calendarRange,coverPhoto,propertyBuildingName,exportSummary";

async function prepare(page: Page) {
  await fixMockClock(page);
  await useMockOfficeRole(page, "OWNER");
  await page.addInitScript((features) => {
    window.localStorage.setItem("sairo-mock-work-features", features);
    const original = window.fetch.bind(window);
    const levels = ["HIGH", "NORMAL", "LOW"];
    type Row = Record<string, unknown>;
    const mark = (rows: Row[]) =>
      rows.map((row, index) => ({ ...row, importance: levels[index % 3] }));
    window.fetch = async (input, init) => {
      const response = await original(input, init);
      const path = new URL(
        input instanceof Request ? input.url : String(input),
        window.location.origin,
      ).pathname;
      const wanted =
        ["/api/home/overview", "/api/tasks", "/api/tasks/slice", "/api/customers/slice"].includes(
          path,
        ) || path === "/api/customers/301";
      if (!response.ok || !wanted) return response;
      const body = (await response.clone().json()) as Row;
      let next: Row = body;
      if (path === "/api/home/overview") {
        const sample = mark([
          { kind: "TASK", id: 9001, title: "김수요 상담 이어서 연락", subtitle: "김수요" },
          {
            kind: "TASK",
            id: 9002,
            title: "입주 희망일이 바뀌었는지 다시 확인하고 후보 매물 안내",
            subtitle: "아주 긴 이름을 가진 합성 고객 상호 주식회사",
          },
        ]).map((row) => ({
          ...row,
          date: body.date,
          status: "TODO",
          reason: "DUE_TODAY",
          assigneeName: "이중개",
        }));
        next = {
          ...body,
          priority: mark(body.priority as Row[]),
          recontact: { items: sample, hasMore: true },
        };
      } else if (path.startsWith("/api/tasks")) {
        if (Array.isArray(body.items)) next = { ...body, items: mark(body.items as Row[]) };
      } else if (path === "/api/customers/slice") {
        next = {
          ...body,
          items: (body.items as Row[]).map((row, index) => ({
            ...row,
            lastContactAt: index === 1 ? null : "2026-11-01T10:00:00+09:00",
            nextContactOn: ["2026-11-02", "2026-12-24", null][index % 3],
          })),
        };
      } else {
        next = { ...body, lastContactAt: "2026-11-01T10:00:00+09:00", nextContactOn: "2026-11-02" };
      }
      return new Response(JSON.stringify(next), {
        status: response.status,
        headers: response.headers,
      });
    };
  }, FEATURES);
}

const SHOTS: { name: string; path: string; act?: (page: Page) => Promise<void> }[] = [
  { name: "홈", path: "/home" },
  {
    name: "업무-목록-상세조건",
    path: "/tasks",
    act: async (page) => {
      await page.getByRole("button", { name: "상세 조건 열기" }).click();
    },
  },
  {
    name: "업무-만들기",
    path: "/tasks",
    act: async (page) => {
      await page
        .getByRole("button", { name: /업무 (만들기|추가|생성)/ })
        .first()
        .click();
      await expect(page.getByRole("dialog")).toBeVisible();
    },
  },
  { name: "업무-전체-순서빠짐", path: "/tasks?status=DONE&sort=importance%2Cdesc" },
  { name: "고객-목록", path: "/customers" },
  { name: "고객-상세", path: "/customers/301" },
];

for (const width of [1440, 360]) {
  test.describe(`${width}px`, () => {
    test.use({ viewport: { width, height: width === 360 ? 780 : 1000 } });
    for (const shot of SHOTS) {
      test(shot.name, async ({ page }) => {
        await prepare(page);
        await page.goto(shot.path);
        await settle(page);
        if (shot.act) await shot.act(page);
        await page.waitForTimeout(400);
        await page.screenshot({
          path: `visual-captures/${width}-${shot.name}.png`,
          fullPage: true,
        });
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(overflow).toBeLessThanOrEqual(1);
      });
    }
  });
}
